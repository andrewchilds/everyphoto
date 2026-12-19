import { error, json } from '@sveltejs/kit';
import { execFile } from 'node:child_process';
import { db, FILE } from '#lib/server/db.ts';
import type { RequestHandler } from './$types';

// Show the original file in Finder.
export const POST: RequestHandler = ({ params }) => {
	const row = db.prepare(`SELECT ${FILE} AS path FROM photos WHERE id = ?`).get(Number(params.id)) as
		| { path: string }
		| undefined;
	if (!row) error(404, 'Photo not found');
	execFile('/usr/bin/open', ['-R', row.path]);
	return json({ ok: true });
};
