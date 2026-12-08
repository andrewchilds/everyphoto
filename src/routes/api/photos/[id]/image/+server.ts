import { error } from '@sveltejs/kit';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { db, PREVIEW_DIR } from '#lib/server/db.ts';
import { browserType, serveFile } from '#lib/server/files.ts';
import type { RequestHandler } from './$types';

const run = promisify(execFile);

export const GET: RequestHandler = async ({ params }) => {
	const id = Number(params.id);
	const row = db.prepare('SELECT path FROM photos WHERE id = ?').get(id) as { path: string } | undefined;
	if (!row) error(404, 'Photo not found');
	const type = browserType(row.path);
	if (type) return serveFile(row.path, type);

	// HEIC, RAW etc.: convert once into the app's cache. sips only reads the source.
	const preview = join(PREVIEW_DIR, `${id}.jpg`);
	if (!existsSync(preview)) {
		try {
			await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', '2560', row.path, '--out', preview]);
		} catch {
			error(500, 'Could not convert image');
		}
	}
	return serveFile(preview, 'image/jpeg');
};
