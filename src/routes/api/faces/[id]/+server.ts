import { error, json } from '@sveltejs/kit';
import { join } from 'node:path';
import { db, FACE_DIR } from '#lib/server/db.ts';
import { reassignFace } from '#lib/server/faces.ts';
import { serveFile } from '#lib/server/files.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const face = db.prepare('SELECT photo_id, idx FROM faces WHERE id = ?').get(Number(params.id)) as
		| { photo_id: number; idx: number }
		| undefined;
	if (!face) error(404, 'Face not found');
	return serveFile(join(FACE_DIR, `${face.photo_id}_${face.idx}.jpg`), 'image/jpeg');
};

// { name } moves this face to that person; an empty name detaches it.
export const POST: RequestHandler = async ({ params, request }) => {
	const { name } = (await request.json()) as { name?: string };
	try {
		reassignFace(Number(params.id), name ?? '');
	} catch (e) {
		error(400, (e as Error).message);
	}
	return json({ ok: true });
};
