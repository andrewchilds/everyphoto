import { error, json } from '@sveltejs/kit';
import { collectionId, listCollections } from '#lib/server/collections.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json({ collections: listCollections() });

// { name } creates a collection, or finds the one that already has that name.
export const POST: RequestHandler = async ({ request }) => {
	const { name } = (await request.json()) as { name?: unknown };
	try {
		return json({ id: collectionId(typeof name === 'string' ? name : '') });
	} catch (e) {
		error(400, (e as Error).message);
	}
};
