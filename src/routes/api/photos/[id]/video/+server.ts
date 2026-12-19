import { error, redirect } from '@sveltejs/kit';
import { db, FILE } from '#lib/server/db.ts';
import { dropboxConnected, inDropbox, temporaryLink } from '#lib/server/dropbox.ts';
import { serveRange } from '#lib/server/files.ts';
import { isVideo, videoType } from '#lib/video.ts';
import type { RequestHandler } from './$types';

/**
 * A video to play. The file itself when it is on this Mac; when it is online-only and Dropbox is
 * connected, a redirect to a link the browser plays from Dropbox, so nothing is downloaded here.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	const row = db.prepare(`SELECT ${FILE} AS path, online_only FROM photos WHERE id = ? AND status != 'removed'`).get(Number(params.id)) as
		| { path: string; online_only: number }
		| undefined;
	if (!row || !isVideo(row.path)) error(404, 'Video not found');
	if (!row.online_only) return serveRange(request, row.path, videoType(row.path));
	if (!dropboxConnected() || !inDropbox(row.path)) error(404, 'The video is not on this Mac');
	const link = await temporaryLink(row.path).catch((e: Error) => error(502, e.message));
	redirect(302, link, { external: true });
};
