import { error, json } from '@sveltejs/kit';
import { addToCollection, collectionId, collectionsOnPhotos, removeFromCollection } from '#lib/server/collections.ts';
import type { RequestHandler } from './$types';

// Collections across a set of photos. { ids } lists the collections they are in;
// { ids, add: collectionId } puts them all in one; { ids, create: name } does the same for the
// collection of that name, creating it if need be; { ids, remove: collectionId } takes them out.
// The changes answer with the collection's id.
export const POST: RequestHandler = async ({ request }) => {
	const { ids, add, create, remove } = (await request.json()) as Record<string, unknown>;
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) error(400, 'ids must be a list of photo ids');
	const photos = ids as number[];
	if (Number.isInteger(remove)) {
		removeFromCollection(photos, remove as number);
		return json({ id: remove });
	}
	if (Number.isInteger(add) || typeof create === 'string') {
		try {
			const id = typeof create === 'string' ? collectionId(create) : (add as number);
			addToCollection(photos, id);
			return json({ id });
		} catch (e) {
			error(400, (e as Error).message);
		}
	}
	return json({ collections: collectionsOnPhotos(photos) });
};
