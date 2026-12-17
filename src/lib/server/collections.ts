import { db } from './db';
import { STARRED, type Collection } from '../collections';

const IDS = 'SELECT value FROM json_each(?)';
// CROSS JOIN, which keeps the planner from starting at every done photo instead of the collection's.
const MEMBERS = "collection_photos cp CROSS JOIN photos p ON p.id = cp.photo_id AND p.status = 'done'";

/** Every collection, Starred first, with its photo count and the ids of its newest `covers` photos. */
export function listCollections(covers = 4): Collection[] {
	const rows = db
		.prepare(
			`SELECT c.id, c.name, (SELECT COUNT(*) FROM ${MEMBERS} WHERE cp.collection_id = c.id) count
			 FROM collections c ORDER BY c.id != ?, c.name`
		)
		.all(STARRED) as Collection[];
	const cover = db
		.prepare(`SELECT p.id FROM ${MEMBERS} WHERE cp.collection_id = ? ORDER BY p.taken_at DESC, p.id DESC LIMIT ?`)
		.pluck();
	for (const c of rows) c.covers = cover.all(c.id, covers) as number[];
	return rows;
}

/** The collections the given photos are in, with how many of those photos each holds. */
export function collectionsOnPhotos(ids: number[]): Collection[] {
	return db
		.prepare(
			`SELECT c.id, c.name, COUNT(*) count FROM ${MEMBERS} JOIN collections c ON c.id = cp.collection_id
			 WHERE cp.photo_id IN (${IDS}) GROUP BY c.id ORDER BY c.id != ?, c.name`
		)
		.all(JSON.stringify(ids), STARRED) as Collection[];
}

function cleanName(raw: string): string {
	const name = raw.trim();
	if (!name) throw new Error('Collection name is required');
	if (name.length > 100) throw new Error('Collection name is too long');
	return name;
}

const byName = (name: string) =>
	db.prepare('SELECT id FROM collections WHERE name = ?').pluck().get(name) as number | undefined;

/** The id of the collection with this name, whatever its case, creating it if there is none. */
export function collectionId(raw: string): number {
	const name = cleanName(raw);
	return byName(name) ?? Number(db.prepare('INSERT INTO collections(name) VALUES(?)').run(name).lastInsertRowid);
}

export function renameCollection(id: number, raw: string) {
	const name = cleanName(raw);
	if (id === STARRED) throw new Error("The Starred collection can't be renamed");
	const taken = byName(name);
	if (taken != null && taken !== id) throw new Error(`There is already a collection called "${name}"`);
	return db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(name, id).changes > 0;
}

/** Delete a collection. The photos in it are not touched. */
export function deleteCollection(id: number): boolean {
	if (id === STARRED) throw new Error("The Starred collection can't be deleted");
	return db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes > 0;
}

/** Put photos in a collection. Returns how many weren't already in it. */
export function addToCollection(ids: number[], collection: number): number {
	if (!db.prepare('SELECT 1 FROM collections WHERE id = ?').get(collection)) throw new Error('Collection not found');
	return db
		.prepare(
			`INSERT OR IGNORE INTO collection_photos(collection_id, photo_id)
			 SELECT ?, p.id FROM photos p WHERE p.id IN (${IDS}) AND p.status = 'done'`
		)
		.run(collection, JSON.stringify(ids)).changes;
}

/** Take photos out of a collection. Returns how many were in it. */
export function removeFromCollection(ids: number[], collection: number): number {
	return db
		.prepare(`DELETE FROM collection_photos WHERE collection_id = ? AND photo_id IN (${IDS})`)
		.run(collection, JSON.stringify(ids)).changes;
}
