import { error, json } from '@sveltejs/kit';
import { reassignFaces } from '#lib/server/faces.ts';
import type { RequestHandler } from './$types';

// { ids, name } moves those faces to that person; an empty name detaches them.
// Returns the id of the person they now belong to.
export const POST: RequestHandler = async ({ request }) => {
	const { ids, name } = (await request.json()) as { ids?: unknown; name?: string };
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) error(400, 'ids must be a list of face ids');
	return json({ id: reassignFaces(ids as number[], name ?? '') });
};
