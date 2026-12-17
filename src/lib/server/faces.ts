// Face identity: ArcFace embeddings (ONNX, local) + incremental centroid clustering.
// Each cluster is a tag of type 'person'. Unnamed clusters are "Unnamed N" until renamed.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { db, tagId } from './db';

const MODEL_PATH = process.env.EVERYPHOTO_FACE_MODEL ?? join(process.cwd(), 'models', 'w600k_r50.onnx');
const DIM = 512;
const SIZE = 112;

/** Cosine similarity to a person's centroid needed to join that person. */
const MATCH_THRESHOLD = 0.45;
/** Faces below this capture quality never start a new person on their own. */
const NEW_PERSON_MIN_QUALITY = 0.3;

type Ort = typeof import('onnxruntime-node');
type Session = import('onnxruntime-node').InferenceSession;

let ort: Ort | null = null;
let session: Promise<Session | null> | null = null;

export function faceModelAvailable(): boolean {
	return existsSync(MODEL_PATH);
}

function getSession(): Promise<Session | null> {
	return (session ??= (async () => {
		if (!faceModelAvailable()) return null;
		ort = createRequire(import.meta.url)('onnxruntime-node') as Ort;
		return ort.InferenceSession.create(MODEL_PATH, {
			intraOpNumThreads: 2,
			interOpNumThreads: 1
		});
	})());
}

/** rgb: 112*112*3 bytes, row-major. Returns an L2-normalized embedding, or null without a model. */
export async function embed(rgb: Buffer): Promise<Float32Array | null> {
	const s = await getSession();
	if (!s || !ort) return null;
	const plane = SIZE * SIZE;
	const input = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		input[i] = (rgb[i * 3] - 127.5) / 127.5;
		input[plane + i] = (rgb[i * 3 + 1] - 127.5) / 127.5;
		input[2 * plane + i] = (rgb[i * 3 + 2] - 127.5) / 127.5;
	}
	const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
	const vec = Float32Array.from(out[s.outputNames[0]].data as Float32Array);
	let norm = 0;
	for (const v of vec) norm += v * v;
	norm = Math.sqrt(norm) || 1;
	for (let i = 0; i < DIM; i++) vec[i] /= norm;
	return vec;
}

export function toBlob(vec: Float32Array): Buffer {
	return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

function fromBlob(blob: Buffer): Float32Array {
	return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
}

// --- clustering -----------------------------------------------------------------

type Centroid = { sum: Float32Array; n: number };
let centroids: Map<number, Centroid> | null = null;

/** Drop the in-memory centroids; call after any merge or manual reassignment. */
export function invalidateCentroids() {
	centroids = null;
}

function loadCentroids(): Map<number, Centroid> {
	if (centroids) return centroids;
	centroids = new Map();
	const rows = db
		.prepare('SELECT tag_id, embedding FROM faces WHERE tag_id IS NOT NULL AND embedding IS NOT NULL')
		.iterate() as IterableIterator<{ tag_id: number; embedding: Buffer }>;
	for (const row of rows) addToCentroid(centroids, row.tag_id, fromBlob(row.embedding));
	return centroids;
}

function addToCentroid(map: Map<number, Centroid>, tag: number, vec: Float32Array) {
	let c = map.get(tag);
	if (!c) map.set(tag, (c = { sum: new Float32Array(DIM), n: 0 }));
	for (let i = 0; i < DIM; i++) c.sum[i] += vec[i];
	c.n++;
}

function nextUnnamed(): string {
	const n = Number(getCounter()) + 1;
	db.prepare(
		"INSERT INTO settings(key, value) VALUES('person_counter', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
	).run(String(n));
	return `Unnamed ${n}`;
}

function getCounter(): string {
	const row = db.prepare("SELECT value FROM settings WHERE key = 'person_counter'").get() as
		| { value: string }
		| undefined;
	return row?.value ?? '0';
}

/**
 * Pick the person tag for a new face: the nearest centroid if it is close enough, otherwise a
 * new unnamed person (or null when the face is too poor to seed one).
 * `exclude` holds people already used in the same photo; one person can't appear twice.
 */
export function assignPerson(vec: Float32Array, quality: number, exclude: Set<number>): number | null {
	const map = loadCentroids();
	let best = -1;
	let bestSim = -1;
	for (const [tag, c] of map) {
		if (exclude.has(tag)) continue;
		let dot = 0;
		let norm = 0;
		for (let i = 0; i < DIM; i++) {
			dot += vec[i] * c.sum[i];
			norm += c.sum[i] * c.sum[i];
		}
		const sim = dot / (Math.sqrt(norm) || 1);
		if (sim > bestSim) {
			bestSim = sim;
			best = tag;
		}
	}
	let tag: number;
	if (best >= 0 && bestSim >= MATCH_THRESHOLD) tag = best;
	else if (quality >= NEW_PERSON_MIN_QUALITY) tag = tagId('person', nextUnnamed(), 1);
	else return null;
	addToCentroid(map, tag, vec);
	return tag;
}

// --- user edits -----------------------------------------------------------------

/** Rebuild the person rows of photo_tags for the given photos from their faces. */
function syncPersonTags(photoIds: number[]) {
	const del = db.prepare(
		"DELETE FROM photo_tags WHERE photo_id = ? AND tag_id IN (SELECT id FROM tags WHERE type = 'person')"
	);
	const ins = db.prepare(
		'INSERT OR IGNORE INTO photo_tags(photo_id, tag_id) SELECT DISTINCT photo_id, tag_id FROM faces WHERE photo_id = ? AND tag_id IS NOT NULL'
	);
	for (const id of photoIds) {
		del.run(id);
		ins.run(id);
	}
}

function dropEmptyPeople() {
	db.prepare(
		"DELETE FROM tags WHERE type = 'person' AND id NOT IN (SELECT DISTINCT tag_id FROM faces WHERE tag_id IS NOT NULL)"
	).run();
}

/** Rename a person. If the name already belongs to someone else, merge into them. Returns the surviving tag id. */
export const renamePerson = db.transaction((id: number, rawName: string): number => {
	const name = rawName.trim();
	if (!name) throw new Error('Name is required');
	const existing = db
		.prepare("SELECT id FROM tags WHERE type = 'person' AND name = ? COLLATE NOCASE AND id != ?")
		.get(name, id) as { id: number } | undefined;
	if (!existing) {
		db.prepare("UPDATE tags SET name = ?, auto = 0 WHERE id = ? AND type = 'person'").run(name, id);
		return id;
	}
	const photos = (
		db.prepare('SELECT DISTINCT photo_id FROM faces WHERE tag_id = ?').all(id) as { photo_id: number }[]
	).map((r) => r.photo_id);
	db.prepare('UPDATE faces SET tag_id = ? WHERE tag_id = ?').run(existing.id, id);
	syncPersonTags(photos);
	db.prepare('DELETE FROM tags WHERE id = ?').run(id);
	invalidateCentroids();
	return existing.id;
});

/** Move one face to the named person (created if needed), or detach it with an empty name. */
export function reassignFace(faceId: number, rawName: string) {
	if (!db.prepare('SELECT 1 FROM faces WHERE id = ?').get(faceId)) throw new Error('Face not found');
	reassignFaces([faceId], rawName);
}

/**
 * Move faces to the named person (created if needed), or detach them with an empty name.
 * Ids that no longer exist are skipped. Returns the person's tag id, or null when detaching.
 */
export const reassignFaces = db.transaction((faceIds: number[], rawName: string): number | null => {
	const name = rawName.trim();
	let tag: number | null = null;
	if (name) {
		const existing = db
			.prepare("SELECT id FROM tags WHERE type = 'person' AND name = ? COLLATE NOCASE")
			.get(name) as { id: number } | undefined;
		tag = existing?.id ?? tagId('person', name, 0);
	}
	const find = db.prepare('SELECT photo_id FROM faces WHERE id = ?');
	const move = db.prepare('UPDATE faces SET tag_id = ?, manual = 1 WHERE id = ?');
	const photos = new Set<number>();
	for (const id of faceIds) {
		const face = find.get(id) as { photo_id: number } | undefined;
		if (!face) continue;
		move.run(tag, id);
		photos.add(face.photo_id);
	}
	syncPersonTags([...photos]);
	dropEmptyPeople();
	invalidateCentroids();
	return tag;
});
