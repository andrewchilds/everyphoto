import { error, json } from '@sveltejs/kit';
import { hideTrip, renameTrip } from '#lib/server/trips.ts';
import type { RequestHandler } from './$types';

// { name } renames the trip; an empty name gives it back the one it was given.
// { hidden } takes it off the list of trips, or puts it back.
export const POST: RequestHandler = async ({ params, request }) => {
	const { name, hidden } = (await request.json()) as { name?: unknown; hidden?: unknown };
	let found: boolean;
	try {
		found = typeof hidden === 'boolean' ? hideTrip(Number(params.id), hidden) : renameTrip(Number(params.id), typeof name === 'string' ? name : '');
	} catch (e) {
		error(400, (e as Error).message);
	}
	if (!found) error(404, 'Trip not found');
	return json({ ok: true });
};
