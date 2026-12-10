import { db, tagId } from './db';
import type { TagRow } from './query';

/**
 * Tag types the user can add to and remove from photos. People come from faces and colours from
 * the pixels, so neither is edited here. A new tag with no type given gets the first.
 */
const EDITABLE = ['theme', 'object', 'text'];
const IDS = 'SELECT value FROM json_each(?)';

/** The editable tags on the given photos, with how many of those photos have each. */
export function tagsOnPhotos(ids: number[]): TagRow[] {
	return db
		.prepare(
			`SELECT t.id, t.type, t.name, t.auto, COUNT(*) count FROM photo_tags pt JOIN tags t ON t.id = pt.tag_id
			 WHERE pt.photo_id IN (${IDS}) AND t.type IN (${IDS}) GROUP BY t.id ORDER BY count DESC, t.name`
		)
		.all(JSON.stringify(ids), JSON.stringify(EDITABLE)) as TagRow[];
}

/**
 * Add a tag to photos by name: "beach", or "object:beach" to say which type. An existing tag of
 * that name is used whatever its case; otherwise the tag is created. Returns its id.
 */
export const tagPhotos = db.transaction((ids: number[], raw: string): number => {
	const typed = raw.trim().match(/^([a-z]+):(.*)$/i);
	const type = typed?.[1].toLowerCase();
	if (type && !EDITABLE.includes(type)) throw new Error(`Tags of type "${type}" can't be added by hand`);
	const name = (typed ? typed[2] : raw).trim();
	if (!name) throw new Error('Tag name is required');
	const types = type ? [type] : EDITABLE;
	const existing = db
		.prepare(
			`SELECT t.id FROM tags t WHERE t.name = ? COLLATE NOCASE AND t.type IN (${IDS})
			 ORDER BY (SELECT COUNT(*) FROM photo_tags pt WHERE pt.tag_id = t.id) DESC LIMIT 1`
		)
		.pluck()
		.get(name, JSON.stringify(types)) as number | undefined;
	const tag = existing ?? tagId(types[0], name);
	db.prepare(
		`INSERT INTO photo_tags(photo_id, tag_id, confidence, manual)
		 SELECT p.id, ?, 1, 1 FROM photos p WHERE p.id IN (${IDS}) AND p.status = 'done'
		 ON CONFLICT DO UPDATE SET confidence = 1, manual = 1`
	).run(tag, JSON.stringify(ids));
	return tag;
});

/** Take an editable tag off photos. Returns how many had it. */
export function untagPhotos(ids: number[], tag: number): number {
	return db
		.prepare(
			`DELETE FROM photo_tags WHERE tag_id = ? AND photo_id IN (${IDS})
			 AND tag_id IN (SELECT id FROM tags WHERE type IN (${IDS}))`
		)
		.run(tag, JSON.stringify(ids), JSON.stringify(EDITABLE)).changes;
}
