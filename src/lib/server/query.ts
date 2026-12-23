import { db, FILE } from './db';
import { STARRED } from '../collections';
import { dropboxConnected, inDropbox } from './dropbox';
import { placeAt } from './places';
import { similarTo, type SimilarSet } from './similar';
import { tripAt, tripSpan } from './trips';
import { byDate, sortFor, type Sort } from '../timeline';
import { isVideo, VIDEO_EXTENSIONS } from '../video';

export type PhotoFilter = {
	tags: number[];
	not?: number[]; // without any of these tags
	from?: string; // inclusive, 'YYYY-MM-DD'
	to?: string; // inclusive, 'YYYY-MM-DD'
	q?: string; // full-text search over recognized text
	geo?: { lat: number; lon: number; km: number }; // within km of a point
	collection?: number; // in this collection
	trip?: number; // taken during this trip
	day?: string; // taken on this day of any year, 'MM-DD'
	similar?: SimilarSet; // looks like this photo
	sort?: Sort; // the order of the results; newest first without it
};

/** The filter in a query string. It waits for the photos that look like `similar` to be found. */
export async function parseFilter(params: URLSearchParams): Promise<PhotoFilter> {
	const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
	const collection = Number(params.get('collection'));
	const trip = Number(params.get('trip'));
	const like = Number(params.get('similar'));
	const similar = Number.isInteger(like) && like > 0 ? await similarTo(like) : undefined;
	const ids = (v: string | null) =>
		(v ?? '')
			.split(',')
			.map(Number)
			.filter((n) => Number.isInteger(n) && n > 0);
	return {
		tags: ids(params.get('tags')),
		not: ids(params.get('not')),
		from: date(params.get('from')),
		to: date(params.get('to')),
		q: params.get('q')?.trim() || undefined,
		geo: parseGeo(params.get('geo')),
		collection: Number.isInteger(collection) && collection > 0 ? collection : undefined,
		trip: Number.isInteger(trip) && trip > 0 ? trip : undefined,
		day: /^\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day')! : undefined,
		similar,
		sort: sortFor(params.get('sort'), similar != null)
	};
}

/** "lat,lon,km" */
function parseGeo(v: string | null): PhotoFilter['geo'] {
	if (!v) return undefined;
	const [lat, lon, km] = v.split(',').map(Number);
	if (![lat, lon, km].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || km <= 0) return undefined;
	return { lat, lon, km };
}

const DONE = "p.status = 'done'";

function where(filter: PhotoFilter): { sql: string; args: (string | number)[] } {
	const clauses = [DONE];
	const args: (string | number)[] = [];
	for (const tag of filter.tags) {
		clauses.push('EXISTS (SELECT 1 FROM photo_tags pt WHERE pt.photo_id = p.id AND pt.tag_id = ?)');
		args.push(tag);
	}
	for (const tag of filter.not ?? []) {
		clauses.push('NOT EXISTS (SELECT 1 FROM photo_tags pt WHERE pt.photo_id = p.id AND pt.tag_id = ?)');
		args.push(tag);
	}
	if (filter.collection) {
		clauses.push('EXISTS (SELECT 1 FROM collection_photos cp WHERE cp.photo_id = p.id AND cp.collection_id = ?)');
		args.push(filter.collection);
	}
	if (filter.trip) {
		const span = tripSpan(filter.trip);
		if (span) {
			clauses.push('p.taken_at BETWEEN ? AND ?');
			args.push(span.start_at, span.end_at);
		} else clauses.push('0');
	}
	if (filter.day) {
		clauses.push('substr(p.taken_at, 6, 5) = ?');
		args.push(filter.day);
	}
	if (filter.similar) {
		clauses.push('p.id IN (SELECT value FROM json_each(?))');
		args.push(filter.similar.ids);
	}
	if (filter.from) {
		clauses.push('p.taken_at >= ?');
		args.push(`${filter.from}T00:00:00`);
	}
	if (filter.to) {
		clauses.push('p.taken_at <= ?');
		args.push(`${filter.to}T23:59:59`);
	}
	if (filter.q) {
		// Quote each term so user input is never parsed as FTS syntax; prefix-match the last one.
		const terms = filter.q.split(/\s+/).map((t) => `"${t.replaceAll('"', '""')}"`);
		terms[terms.length - 1] += '*';
		clauses.push('p.id IN (SELECT rowid FROM photo_text WHERE photo_text MATCH ?)');
		args.push(terms.join(' '));
	}
	if (filter.geo) {
		const { lat, lon, km } = filter.geo;
		// Cheap bounding box first (uses the index), exact distance second.
		const dLat = km / 111.2;
		clauses.push('p.lat BETWEEN ? AND ?');
		args.push(lat - dLat, lat + dLat);
		const cos = Math.cos((Math.min(Math.abs(lat) + dLat, 89.9) * Math.PI) / 180);
		const dLon = km / (111.2 * cos);
		// Skip the longitude box when it would cross the antimeridian or wrap the globe.
		if (lon - dLon >= -180 && lon + dLon <= 180) {
			clauses.push('p.lon BETWEEN ? AND ?');
			args.push(lon - dLon, lon + dLon);
		}
		clauses.push('haversine_km(p.lat, p.lon, ?, ?) <= ?');
		args.push(lat, lon, km);
	}
	return { sql: clauses.join(' AND '), args };
}

/** The ORDER BY for the filter's sort. Every list of the matching photos uses it, so an index means the same photo in each. */
function order(filter: PhotoFilter): { sql: string; args: string[] } {
	switch (filter.sort) {
		case 'oldest':
			return { sql: 'p.taken_at, p.id', args: [] };
		case 'size':
			return { sql: 'p.size DESC, p.id DESC', args: [] };
		case 'closest':
			// The matches are listed closest first, after the photo itself.
			if (filter.similar) return { sql: '(SELECT key FROM json_each(?) WHERE value = p.id)', args: [filter.similar.ids] };
	}
	return { sql: 'p.taken_at DESC, p.id DESC', args: [] };
}

export type PhotoSummary = {
	id: number;
	taken_at: string;
	width: number | null;
	height: number | null;
	starred: number; // 1 when it is in the Starred collection
	video: number; // 1 when it is a video, shown as a still from it
	faces?: number[]; // face mode: ids of the filtered person's faces in this photo
};

/** SQL for whether photo `p` is a video, going by its extension as the scan does. LIKE ignores case. */
export const IS_VIDEO = `(${VIDEO_EXTENSIONS.map((ext) => `p.rel_path LIKE '%${ext}'`).join(' OR ')})`;

/** The person tag among `tags`, if there is exactly one. */
export function singlePerson(tags: number[]): number | null {
	if (!tags.length) return null;
	const rows = db
		.prepare(`SELECT id FROM tags WHERE type = 'person' AND id IN (${tags.map(() => '?').join(',')})`)
		.all(...tags) as { id: number }[];
	return rows.length === 1 ? rows[0].id : null;
}

/** Give each photo the ids of that person's faces in it, left to right. */
export function attachFaces(photos: PhotoSummary[], person: number) {
	const stmt = db.prepare('SELECT id FROM faces WHERE photo_id = ? AND tag_id = ? ORDER BY x').pluck();
	for (const p of photos) p.faces = stmt.all(p.id, person) as number[];
}

/** A window of the matching photos, in the filter's order. */
export function listPhotos(filter: PhotoFilter, offset: number, limit: number): PhotoSummary[] {
	const w = where(filter);
	const o = order(filter);
	return db
		.prepare(
			`SELECT p.id, p.taken_at, p.width, p.height,
			        EXISTS (SELECT 1 FROM collection_photos s WHERE s.photo_id = p.id AND s.collection_id = ?) starred,
			        ${IS_VIDEO} video
			 FROM photos p WHERE ${w.sql}
			 ORDER BY ${o.sql} LIMIT ? OFFSET ?`
		)
		.all(STARRED, ...w.args, ...o.args, limit, offset) as PhotoSummary[];
}

/** The ids of the matching photos in the same order, optionally only a window of them. */
export function listPhotoIds(filter: PhotoFilter, offset = 0, limit = -1): number[] {
	const w = where(filter);
	const o = order(filter);
	return db
		.prepare(`SELECT p.id FROM photos p WHERE ${w.sql} ORDER BY ${o.sql} LIMIT ? OFFSET ?`)
		.pluck()
		.all(...w.args, ...o.args, limit, offset) as number[];
}

export type TimelineMonth = { key: string; shapes: string };

/** Smallest and largest aspect ratio a tile is drawn at, and the steps between them in a shape code. */
const ASPECT = { min: 0.5, max: 2.5, steps: 90 };

/**
 * Every matching photo, in the filter's order, as one character per photo grouped by month
 * ('YYYY-MM'), or in one group, 'all', when the order isn't by date.
 * The character is '!' plus a code: the photo's clamped aspect ratio in ASPECT.steps steps, or
 * with `person` the number of that person's faces in it. It is enough to lay the whole grid out
 * before any photo rows are fetched; `shapeCode` in client.ts decodes it.
 */
export function listTimeline(filter: PhotoFilter, person: number | null): TimelineMonth[] {
	const w = where(filter);
	const o = order(filter);
	const month = byDate(filter.sort ?? 'newest') ? 'substr(p.taken_at, 1, 7)' : "'all'";
	const n = person == null ? '0' : '(SELECT COUNT(*) FROM faces f WHERE f.photo_id = p.id AND f.tag_id = ?)';
	const rows = db
		.prepare(
			`SELECT ${month}, p.width, p.height, ${n} FROM photos p WHERE ${w.sql}
			 ORDER BY ${o.sql}`
		)
		.raw()
		.iterate(...(person == null ? [] : [person]), ...w.args, ...o.args) as IterableIterator<[string, number | null, number | null, number]>;
	const months: { key: string; codes: number[] }[] = [];
	let last: (typeof months)[number] | undefined;
	for (const [key, width, height, faces] of rows) {
		if (last?.key !== key) months.push((last = { key, codes: [] }));
		let code: number;
		if (person != null) code = Math.min(faces, ASPECT.steps);
		else {
			const aspect = width && height ? Math.min(Math.max(width / height, ASPECT.min), ASPECT.max) : 1;
			code = Math.round(((aspect - ASPECT.min) / (ASPECT.max - ASPECT.min)) * ASPECT.steps);
		}
		last.codes.push(33 + code);
	}
	return months.map((m) => ({ key: m.key, shapes: Buffer.from(m.codes).toString('latin1') }));
}

export type TagRow = { id: number; type: string; name: string; auto: number; count: number };

/** Tags with photo counts. With a filter, counts are within the matching photos. */
export function listTags(filter?: PhotoFilter): TagRow[] {
	const w = where(filter ?? { tags: [] });
	// Nothing to match but the status: count along the index by tag, leaving out the few photos
	// that aren't done, which takes a quarter of the time of going through every photo's tags.
	if (w.sql === DONE) {
		return db
			.prepare(
				`SELECT t.id, t.type, t.name, t.auto, c.count
				 FROM (SELECT pt.tag_id, COUNT(*) count FROM photo_tags pt
				       WHERE pt.photo_id NOT IN (SELECT id FROM photos WHERE status != 'done')
				       GROUP BY pt.tag_id) c
				 JOIN tags t ON t.id = c.tag_id ORDER BY c.count DESC, t.name`
			)
			.all() as TagRow[];
	}
	return db
		.prepare(
			`SELECT t.id, t.type, t.name, t.auto, COUNT(*) count
			 FROM tags t JOIN photo_tags pt ON pt.tag_id = t.id JOIN photos p ON p.id = pt.photo_id
			 WHERE ${w.sql}
			 GROUP BY t.id ORDER BY count DESC, t.name`
		)
		.all(...w.args) as TagRow[];
}

/** Photo positions for the map, bucketed to ~1 km cells. Ignores the filter's own geo clause. */
export function listGeoPoints(filter: PhotoFilter): { lat: number; lon: number; count: number }[] {
	const w = where({ ...filter, geo: undefined });
	return db
		.prepare(
			`SELECT round(p.lat, 2) lat, round(p.lon, 2) lon, COUNT(*) count FROM photos p
			 WHERE ${w.sql} AND p.lat IS NOT NULL GROUP BY 1, 2`
		)
		.all(...w.args) as { lat: number; lon: number; count: number }[];
}

export type MapCluster = { lat: number; lon: number; count: number; km: number; photos: number[] };

/**
 * Photos inside a map viewport, grouped into grid cells of `cell` degrees of longitude
 * (latitude cells are shrunk to stay roughly square on screen). Each cluster carries its
 * newest few photo ids.
 */
export function listMapClusters(
	filter: PhotoFilter,
	box: { south: number; west: number; north: number; east: number },
	cell: number,
	perCluster: number
): MapCluster[] {
	const w = where({ ...filter, geo: undefined });
	const mid = (box.south + box.north) / 2;
	const cellLat = cell * Math.max(Math.cos((mid * Math.PI) / 180), 0.1);
	const rows = db
		.prepare(
			`WITH cells AS (
			   SELECT p.id, p.lat, p.lon, p.taken_at,
			          CAST((p.lat + 90) / ? AS INTEGER) gy, CAST((p.lon + 180) / ? AS INTEGER) gx
			   FROM photos p
			   WHERE ${w.sql} AND p.lat BETWEEN ? AND ? AND p.lon BETWEEN ? AND ?
			 ), ranked AS (
			   SELECT id, gy, gx,
			          row_number() OVER (PARTITION BY gy, gx ORDER BY taken_at DESC, id DESC) rn,
			          count(*) OVER (PARTITION BY gy, gx) n,
			          avg(lat) OVER (PARTITION BY gy, gx) clat,
			          avg(lon) OVER (PARTITION BY gy, gx) clon
			   FROM cells
			 )
			 SELECT id, gy, gx, n, clat, clon FROM ranked WHERE rn <= ? ORDER BY gy, gx, rn`
		)
		.all(cellLat, cell, ...w.args, box.south, box.north, box.west, box.east, perCluster) as {
		id: number; gy: number; gx: number; n: number; clat: number; clon: number;
	}[];
	const clusters = new Map<string, MapCluster>();
	// Radius that covers a whole cell from its center, for "photos around here" links.
	const km = Math.max((cellLat * 111.2 * Math.SQRT2) / 2, 0.05);
	for (const r of rows) {
		const key = `${r.gy}:${r.gx}`;
		let c = clusters.get(key);
		if (!c) clusters.set(key, (c = { lat: r.clat, lon: r.clon, count: r.n, km, photos: [] }));
		c.photos.push(r.id);
	}
	return [...clusters.values()];
}

export function listYears(): { year: string; count: number }[] {
	return db
		.prepare(
			"SELECT substr(taken_at, 1, 4) year, COUNT(*) count FROM photos WHERE status = 'done' GROUP BY year ORDER BY year DESC"
		)
		.all() as { year: string; count: number }[];
}

export function photoDetail(id: number) {
	const photo = db
		.prepare(`SELECT id, ${FILE} AS path, taken_at, taken_src, width, height, size, lat, lon, geo_src, online_only FROM photos WHERE id = ? AND status != 'removed'`)
		.get(id) as
		| { id: number; path: string; taken_at: string; taken_src: string; width: number; height: number; size: number; lat: number | null; lon: number | null; geo_src: string | null; online_only: number }
		| undefined;
	if (!photo) return null;
	const tags = db
		.prepare(
			`SELECT t.id, t.type, t.name, t.auto, pt.confidence FROM photo_tags pt JOIN tags t ON t.id = pt.tag_id
			 WHERE pt.photo_id = ? ORDER BY t.type, pt.confidence DESC`
		)
		.all(id);
	const faces = db
		.prepare(
			`SELECT f.id, f.x, f.y, f.w, f.h, f.quality, f.tag_id, t.name, t.auto
			 FROM faces f LEFT JOIN tags t ON t.id = f.tag_id WHERE f.photo_id = ? ORDER BY f.x`
		)
		.all(id);
	const text = (db.prepare('SELECT body FROM photo_text WHERE rowid = ?').get(id) as { body: string } | undefined)?.body;
	const collections = db
		.prepare(
			`SELECT c.id, c.name FROM collection_photos cp JOIN collections c ON c.id = cp.collection_id
			 WHERE cp.photo_id = ? ORDER BY c.name`
		)
		.all(id);
	// Online-only, and shown by fetching the original from Dropbox.
	const from_dropbox = !!photo.online_only && !isVideo(photo.path) && dropboxConnected() && inDropbox(photo.path);
	// A video can be played from its file, or from Dropbox when the file is online-only.
	const playable = isVideo(photo.path) && (!photo.online_only || (dropboxConnected() && inDropbox(photo.path)));
	// The town the position is in or nearest to, from the list that names trips.
	const at = photo.lat != null && photo.lon != null ? placeAt(photo.lat, photo.lon) : null;
	const place = at ? [at.city, at.region !== at.city ? at.region : null, at.country].filter(Boolean).join(', ') : null;
	return { ...photo, place, from_dropbox, playable, tags, faces, text: text ?? '', collections, trip: tripAt(photo.taken_at) };
}

export function listPeople() {
	const people = db
		.prepare(
			`SELECT t.id, t.name, t.auto, COUNT(DISTINCT f.photo_id) photos, COUNT(*) faces
			 FROM tags t JOIN faces f ON f.tag_id = t.id WHERE t.type = 'person'
			 GROUP BY t.id ORDER BY t.auto, photos DESC, t.name`
		)
		.all() as { id: number; name: string; auto: number; photos: number; faces: number; samples?: number[] }[];
	// The best face and three more: a card on the People page shows the first for someone with a
	// name and all four for someone without.
	const sample = db.prepare('SELECT id FROM faces WHERE tag_id = ? ORDER BY quality DESC LIMIT 4');
	for (const p of people) p.samples = (sample.all(p.id) as { id: number }[]).map((r) => r.id);
	return people;
}
