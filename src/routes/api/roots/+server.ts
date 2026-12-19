import { error, json } from '@sveltejs/kit';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import { DATA_DIR, db } from '#lib/server/db.ts';
import { worker } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () =>
	json({
		dataDir: DATA_DIR.startsWith(homedir() + '/') ? '~' + DATA_DIR.slice(homedir().length) : DATA_DIR,
		roots: db
			.prepare(
				`SELECT r.id, r.path, r.scanned_at,
				        (SELECT COUNT(*) FROM photos p WHERE p.root_id = r.id AND p.status != 'removed') photos,
				        (SELECT COUNT(*) FROM photos p WHERE p.root_id = r.id AND p.status = 'offline') offline
				 FROM roots r ORDER BY r.path`
			)
			.all()
	});

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { path?: string };
	let path = (body.path ?? '').trim();
	if (!path) error(400, 'Path is required');
	if (path === '~' || path.startsWith('~/')) path = homedir() + path.slice(1);
	path = resolve(path);
	try {
		if (!statSync(path).isDirectory()) throw new Error();
	} catch {
		error(400, `Not a folder: ${path}`);
	}
	// A photo is known by its library folder and its path below that, so one folder inside
	// another would have every photo in it twice.
	for (const other of db.prepare('SELECT path FROM roots WHERE path != ?').pluck().all(path) as string[]) {
		if (path.startsWith(other + sep)) error(400, `That folder is already in the library, inside ${other}`);
		if (other.startsWith(path + sep)) error(400, `That folder has ${other} inside it, which is in the library. Remove that one first.`);
	}
	const res = db.prepare('INSERT OR IGNORE INTO roots(path) VALUES(?)').run(path);
	const row = db.prepare('SELECT id FROM roots WHERE path = ?').get(path) as { id: number };
	void worker.scanRoot(row.id, path);
	return json({ id: row.id, path, added: res.changes > 0 });
};
