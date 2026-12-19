import { error } from '@sveltejs/kit';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { db, FILE, PREVIEW_DIR, THUMB_DIR } from '#lib/server/db.ts';
import { dropboxConnected, inDropbox, viewableOriginal } from '#lib/server/dropbox.ts';
import { browserType, serveFile } from '#lib/server/files.ts';
import { isVideo } from '#lib/video.ts';
import type { RequestHandler } from './$types';

const run = promisify(execFile);

export const GET: RequestHandler = async ({ params }) => {
	const id = Number(params.id);
	const row = db.prepare(`SELECT ${FILE} AS path, online_only FROM photos WHERE id = ?`).get(id) as
		| { path: string; online_only: number }
		| undefined;
	if (!row) error(404, 'Photo not found');
	const preview = join(PREVIEW_DIR, `${id}.jpg`);
	// Online-only: the file is an empty placeholder, so serve the best cached copy. Not cached by
	// the browser, so the original shows again as soon as the file is downloaded.
	// A video: the still which the helper stored as the preview when it was indexed.
	// With Dropbox connected, an online-only photo is fetched from there instead, and that copy
	// kept for a day. If that fails, what is cached has to do.
	if (row.online_only && !isVideo(row.path) && dropboxConnected() && inDropbox(row.path)) {
		const file = await viewableOriginal(id, row.path).catch(() => null);
		if (file) return serveFile(file, browserType(file) ?? 'image/jpeg', 'private, max-age=3600');
	}
	if (row.online_only || isVideo(row.path)) {
		return serveFile(existsSync(preview) ? preview : join(THUMB_DIR, `${id}.jpg`), 'image/jpeg', 'no-cache');
	}
	const type = browserType(row.path);
	if (type) return serveFile(row.path, type);

	// HEIC, RAW etc.: convert once into the app's cache. sips only reads the source.
	if (!existsSync(preview)) {
		try {
			await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', '2560', row.path, '--out', preview]);
		} catch {
			error(500, 'Could not convert image');
		}
	}
	return serveFile(preview, 'image/jpeg');
};
