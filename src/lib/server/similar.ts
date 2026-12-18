// Photos that look like one photo, or like the ones in a collection, by Vision feature print (photo_prints).

import { db } from './db';
import { worker } from './worker';
import { STARRED } from '../collections';
import type { PhotoSummary } from './query';

/** Members a candidate is compared with; a larger collection is thinned to this many. */
const MAX_SEEDS = 40;
/** Cosine similarity to a photo from which another counts as looking like it (the `similar` filter). */
const MIN_SCORE = 0.5;
/** The closest photos count whatever their score, up to this many, so a photo unlike any other still finds some. */
const AT_LEAST = 12;
/** No more than this many count, however many score well. */
const AT_MOST = 500;
/** How long a photo's matches are kept before they are worked out again, and for how many photos. */
const KEEP_MS = 60_000;
const KEPT = 8;
/** Candidates read between yields to the event loop. */
const PAGE = 2000;

export type SimilarPhoto = PhotoSummary & { score: number };
export type Similar = {
	photos: SimilarPhoto[];
	/** Photos in the collection, and how many of them have a feature print to compare with. */
	members: number;
	seeds: number;
	/** Analyzed photos still waiting for a feature print, which can't be found yet. */
	unscanned: number;
	/** The helper binary is too old to make feature prints. */
	helperOutdated: boolean;
};

function toVector(blob: Buffer): Float32Array {
	return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
}

function dot(a: Float32Array, b: Float32Array, bOffset = 0): number {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += a[i] * b[bOffset + i];
	return sum;
}

/**
 * Up to `n` of the vectors that are spread as widely as possible: each one added is the one
 * least like any already chosen. It keeps every kind of photo in a mixed collection represented.
 */
function spread(vectors: Float32Array[], n: number): Float32Array[] {
	if (vectors.length <= n) return vectors;
	const chosen = [vectors[0]];
	// Each vector's similarity to the chosen one it is most like.
	const nearest = vectors.map((v) => dot(v, vectors[0]));
	while (chosen.length < n) {
		let pick = 0;
		for (let i = 1; i < vectors.length; i++) if (nearest[i] < nearest[pick]) pick = i;
		chosen.push(vectors[pick]);
		for (let i = 0; i < vectors.length; i++) nearest[i] = Math.max(nearest[i], dot(vectors[i], vectors[pick]));
	}
	return chosen;
}

/**
 * Every photo with a print that `keep`, a condition on `pp.photo_id` with one argument, lets
 * through, with its similarity to the one of `seeds` (prints of one length) it is most like,
 * best first.
 */
async function rank(seeds: Float32Array[], keep: string, arg: number): Promise<{ id: number; score: number }[]> {
	const dim = seeds[0].length;
	const flat = new Float32Array(seeds.length * dim);
	seeds.forEach((v, i) => flat.set(v, i * dim));

	const page = db.prepare(
		`SELECT pp.photo_id id, pp.vec FROM photo_prints pp
		 JOIN photos p ON p.id = pp.photo_id AND p.status = 'done'
		 WHERE pp.photo_id > ? AND length(pp.vec) = ? AND ${keep}
		 ORDER BY pp.photo_id LIMIT ${PAGE}`
	);
	const scored: { id: number; score: number }[] = [];
	for (let after = 0; ; ) {
		const rows = page.all(after, dim * 4, arg) as { id: number; vec: Buffer }[];
		for (const row of rows) {
			const vec = toVector(row.vec);
			let best = -1;
			for (let s = 0; s < flat.length; s += dim) best = Math.max(best, dot(vec, flat, s));
			scored.push({ id: row.id, score: best });
		}
		if (rows.length < PAGE) break;
		after = rows[rows.length - 1].id;
		// A large library takes a second or more: let other requests through between pages.
		await new Promise((resolve) => setImmediate(resolve));
	}
	return scored.sort((a, b) => b.score - a.score || b.id - a.id);
}

/** The `limit` best of `rank`, as photos. */
async function nearest(seeds: Float32Array[], limit: number, keep: string, arg: number): Promise<SimilarPhoto[]> {
	const scored = await rank(seeds, keep, arg);
	const summary = db.prepare(
		`SELECT p.id, p.taken_at, p.width, p.height,
		        EXISTS (SELECT 1 FROM collection_photos s WHERE s.photo_id = p.id AND s.collection_id = ?) starred,
		        0 video -- videos have no feature print
		 FROM photos p WHERE p.id = ? AND p.status = 'done'`
	);
	const photos: SimilarPhoto[] = [];
	for (const { id, score } of scored.slice(0, limit)) {
		const photo = summary.get(STARRED, id) as PhotoSummary | undefined;
		if (photo) photos.push({ ...photo, score: Math.round(score * 1000) / 1000 });
	}
	return photos;
}

const unscanned = () =>
	(db.prepare("SELECT COUNT(*) n FROM photos WHERE status = 'done' AND print_scanned = 0").get() as { n: number }).n;

/** The photos that look like one photo: the `similar` filter of the Photos page. */
export type SimilarSet = {
	photo: number;
	/** The ids of the photos that match, the photo's own among them, as a JSON array for `json_each`. */
	ids: string;
	/** The photo has a feature print to compare with; a video never does. */
	comparable: boolean;
};

// A page of photos asks several times over for the same matches (the outline, the photos, the
// ids, the map), so they are kept for a while, as promises so that requests that come together wait for one search.
const kept = new Map<number, { at: number; set: Promise<SimilarSet> }>();

/**
 * The photos that look like photo `id`: those that score `MIN_SCORE` or more, at least the
 * closest `AT_LEAST` and at most `AT_MOST`, and the photo itself.
 */
export function similarTo(id: number): Promise<SimilarSet> {
	const known = kept.get(id);
	if (known && Date.now() - known.at < KEEP_MS) return known.set;
	const set = (async () => {
		const vec = db
			.prepare("SELECT pp.vec FROM photo_prints pp JOIN photos p ON p.id = pp.photo_id AND p.status = 'done' WHERE pp.photo_id = ?")
			.pluck()
			.get(id) as Buffer | undefined;
		if (!vec) return { photo: id, ids: '[]', comparable: false };
		const scored = await rank([toVector(vec)], 'pp.photo_id != ?', id);
		const matches = scored.filter((s, i) => i < AT_LEAST || s.score >= MIN_SCORE).slice(0, AT_MOST);
		return { photo: id, ids: JSON.stringify([id, ...matches.map((s) => s.id)]), comparable: true };
	})();
	kept.delete(id);
	kept.set(id, { at: Date.now(), set });
	if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
	set.catch(() => kept.delete(id));
	return set;
}

/** What may be keeping matches from being found: photos still without a print, or a helper too old to make one. */
export const similarStatus = () => ({ unscanned: unscanned(), helperOutdated: worker.helperOutdated });

/**
 * The `limit` photos outside a collection that look most like a photo in it, best first. A
 * photo's score is its cosine similarity to the member it is most like, so a collection of
 * several kinds of photo finds more of each kind.
 */
export async function similarToCollection(collection: number, limit: number): Promise<Similar> {
	const members = db
		.prepare(
			`SELECT pp.vec FROM collection_photos cp
			 JOIN photos p ON p.id = cp.photo_id AND p.status = 'done'
			 LEFT JOIN photo_prints pp ON pp.photo_id = p.id
			 WHERE cp.collection_id = ? ORDER BY p.id`
		)
		.pluck()
		.all(collection) as (Buffer | null)[];
	const prints = members.filter((vec) => vec != null).map(toVector);
	// Prints of another length come from another revision of the model and can't be compared.
	const dim = prints[0]?.length ?? 0;
	const comparable = prints.filter((v) => v.length === dim);
	const result: Similar = {
		photos: [],
		members: members.length,
		seeds: comparable.length,
		unscanned: unscanned(),
		helperOutdated: worker.helperOutdated
	};
	if (!comparable.length) return result;

	result.photos = await nearest(
		spread(comparable, MAX_SEEDS),
		limit,
		'NOT EXISTS (SELECT 1 FROM collection_photos cp WHERE cp.collection_id = ? AND cp.photo_id = pp.photo_id)',
		collection
	);
	return result;
}
