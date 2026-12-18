import { json } from '@sveltejs/kit';
import { attachFaces, listPhotos, parseFilter, singlePerson } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

/** A window of the matching photos, in the order ?sort= asks for: ?offset=&limit= on top of the filter. */
export const GET: RequestHandler = async ({ url }) => {
	const filter = await parseFilter(url.searchParams);
	const offset = Math.max(Math.floor(Number(url.searchParams.get('offset')) || 0), 0);
	const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit')) || 200), 1), 500);
	const photos = listPhotos(filter, offset, limit);
	// Face mode: with exactly one person in the filter, list their faces in each photo.
	const person = url.searchParams.has('faces') ? singlePerson(filter.tags) : null;
	if (person != null) attachFaces(photos, person);
	return json({ photos });
};
