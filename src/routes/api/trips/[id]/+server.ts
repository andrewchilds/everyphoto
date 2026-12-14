import { error, json } from '@sveltejs/kit';
import { renameTrip } from '#lib/server/trips.ts';
import type { RequestHandler } from './$types';

// { name } renames the trip; an empty name gives it back the one it was given.
export const POST: RequestHandler = async ({ params, request }) => {
	const { name } = (await request.json()) as { name?: unknown };
	let found: boolean;
	try {
		found = renameTrip(Number(params.id), typeof name === 'string' ? name : '');
	} catch (e) {
		error(400, (e as Error).message);
	}
	if (!found) error(404, 'Trip not found');
	return json({ ok: true });
};
