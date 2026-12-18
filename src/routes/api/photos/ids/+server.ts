import { json } from '@sveltejs/kit';
import { listPhotoIds, parseFilter } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

/** The ids of the matching photos, in the order of /api/photos: all of them, or ?offset=&limit=. */
export const GET: RequestHandler = async ({ url }) => {
	const offset = Math.max(Math.floor(Number(url.searchParams.get('offset')) || 0), 0);
	const limit = Math.floor(Number(url.searchParams.get('limit')) || 0);
	return json({ ids: listPhotoIds(await parseFilter(url.searchParams), offset, limit > 0 ? limit : -1) });
};
