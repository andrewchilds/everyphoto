import { error, json } from '@sveltejs/kit';
import { clearPositions, positionsOf, setPositions } from '#lib/server/positions.ts';
import type { RequestHandler } from './$types';

// Positions for a set of photos. { ids } counts the ones that have a position from the file
// (`gps`) or were given one (`given`); { ids, lat, lon } puts the rest at a position;
// { ids, clear: true } takes away the positions they were given.
export const POST: RequestHandler = async ({ request }) => {
	const { ids, lat, lon, clear } = (await request.json()) as { ids?: unknown; lat?: unknown; lon?: unknown; clear?: unknown };
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) error(400, 'ids must be a list of photo ids');
	if (clear === true) return json({ changed: clearPositions(ids as number[]) });
	if (lat === undefined && lon === undefined) return json(positionsOf(ids as number[]));
	if (typeof lat !== 'number' || typeof lon !== 'number') error(400, 'lat and lon must be numbers');
	try {
		return json({ changed: setPositions(ids as number[], lat, lon, 'manual') });
	} catch (e) {
		error(400, (e as Error).message);
	}
};
