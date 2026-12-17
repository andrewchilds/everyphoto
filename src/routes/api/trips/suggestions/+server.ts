import { error, json } from '@sveltejs/kit';
import { dismissTrip, makeTrip, suggestTrips, type StopPlace } from '#lib/server/suggest.ts';
import type { RequestHandler } from './$types';

// Trips that could be made from folders named after places.
export const GET: RequestHandler = () => json({ suggestions: suggestTrips() });

// { key, dismiss: true } stops a trip being suggested. { key, name, places } makes it: `places`
// lists the folders whose place the user changed, { dir, lat, lon }, or took away, { dir, lat: null }.
export const POST: RequestHandler = async ({ request }) => {
	const { key, dismiss, name, places } = (await request.json()) as { key?: unknown; dismiss?: unknown; name?: unknown; places?: unknown };
	if (typeof key !== 'string') error(400, 'key must be a string');
	if (dismiss === true) {
		dismissTrip(key);
		return json({ ok: true });
	}
	const list = Array.isArray(places) ? places : [];
	const valid = list.every(
		(p) => p && typeof p.dir === 'string' && (p.lat === null || (typeof p.lat === 'number' && typeof p.lon === 'number'))
	);
	if (!valid) error(400, 'places must be a list of { dir, lat, lon }');
	try {
		return json({ trip: makeTrip(key, typeof name === 'string' ? name : '', list as StopPlace[]) });
	} catch (e) {
		error(400, (e as Error).message);
	}
};
