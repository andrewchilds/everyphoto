import { error, json } from '@sveltejs/kit';
import { deleteCollection, renameCollection } from '#lib/server/collections.ts';
import type { RequestHandler } from './$types';

// { name } renames the collection.
export const POST: RequestHandler = async ({ params, request }) => {
	const { name } = (await request.json()) as { name?: unknown };
	let found: boolean;
	try {
		found = renameCollection(Number(params.id), typeof name === 'string' ? name : '');
	} catch (e) {
		error(400, (e as Error).message);
	}
	if (!found) error(404, 'Collection not found');
	return json({ ok: true });
};

// Deletes the collection, not the photos in it.
export const DELETE: RequestHandler = ({ params }) => {
	let found: boolean;
	try {
		found = deleteCollection(Number(params.id));
	} catch (e) {
		error(400, (e as Error).message);
	}
	if (!found) error(404, 'Collection not found');
	return json({ ok: true });
};
