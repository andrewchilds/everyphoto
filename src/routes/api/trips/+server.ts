import { json } from '@sveltejs/kit';
import { listTrips, tripHomes } from '#lib/server/trips.ts';
import type { RequestHandler } from './$types';

// ?covers= is how many photo ids to give for each trip; 0 for a list of names only.
export const GET: RequestHandler = ({ url }) => {
	const covers = Number(url.searchParams.get('covers') ?? 4);
	const trips = listTrips(Number.isInteger(covers) && covers >= 0 ? Math.min(covers, 8) : 4);
	return json({ trips, homes: tripHomes() });
};
