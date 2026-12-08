import { json } from '@sveltejs/kit';
import { removeRoot } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

// Removes the folder from the index only; files on disk are never touched.
export const DELETE: RequestHandler = ({ params }) => {
	removeRoot(Number(params.id));
	return json({ ok: true });
};
