import { json } from '@sveltejs/kit';
import { similarToCollection } from '#lib/server/similar.ts';
import type { RequestHandler } from './$types';

// The photos outside the collection that look most like the ones in it, best first.
export const GET: RequestHandler = async ({ params, url }) => {
	const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 120, 1), 1000);
	return json(await similarToCollection(Number(params.id), limit));
};
