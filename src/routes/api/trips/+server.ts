import { json } from '@sveltejs/kit';
import { listTrips, tripHomes } from '#lib/server/trips.ts';
import type { RequestHandler } from './$types';

/** The most photo ids given for a trip: enough for the timeline to fill a long one. */
const MAX_COVERS = 60;

// ?covers= is how many photo ids to give for each trip; 0 for a list of names only. `hidden` is
// the trips the user has said are not trips, without covers.
export const GET: RequestHandler = ({ url }) => {
	const covers = Number(url.searchParams.get('covers') ?? 4);
	const trips = listTrips(Number.isInteger(covers) && covers >= 0 ? Math.min(covers, MAX_COVERS) : 4);
	return json({ trips, hidden: listTrips(0, true), homes: tripHomes() });
};
