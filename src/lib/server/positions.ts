// Positions given to photos that have none of their own: `lat` and `lon` with `geo_src` saying
// where they came from. A position read from a photo's file is never replaced.
import { db } from './db';

/** Photos that can be given a position: any that didn't get theirs from the file. */
const OPEN = "status != 'removed' AND (lat IS NULL OR geo_src IS NOT NULL)";

/** How many of these photos there are, and how many have a position from the file or a given one. */
export function positionsOf(ids: number[]): { total: number; gps: number; given: number } {
	return db
		.prepare(
			`SELECT COUNT(*) total, TOTAL(lat IS NOT NULL AND geo_src IS NULL) gps, TOTAL(geo_src IS NOT NULL) given
			 FROM photos WHERE status != 'removed' AND id IN (SELECT value FROM json_each(?))`
		)
		.get(JSON.stringify(ids)) as { total: number; gps: number; given: number };
}

/** Put these photos at a position, but for the ones with a position from the file. Returns how many it did. */
export function setPositions(ids: number[], lat: number, lon: number, src: 'manual' | 'folder'): number {
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) {
		throw new Error('Not a position');
	}
	return db
		.prepare(`UPDATE photos SET lat = ?, lon = ?, geo_src = ? WHERE ${OPEN} AND id IN (SELECT value FROM json_each(?))`)
		.run(lat, lon, src, JSON.stringify(ids)).changes;
}

/** Take away the positions these photos were given. Returns how many had one. */
export function clearPositions(ids: number[]): number {
	return db
		.prepare('UPDATE photos SET lat = NULL, lon = NULL, geo_src = NULL WHERE geo_src IS NOT NULL AND id IN (SELECT value FROM json_each(?))')
		.run(JSON.stringify(ids)).changes;
}
