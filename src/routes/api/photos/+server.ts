import { json } from '@sveltejs/kit';
import { attachFaces, countPhotos, listPhotos, listTags, parseFilter, singlePerson } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
	const filter = parseFilter(url.searchParams);
	const cursor = url.searchParams.get('cursor');
	const limit = Math.min(Number(url.searchParams.get('limit')) || 120, 500);
	const page = listPhotos(filter, cursor, limit);
	// Face mode: with exactly one person in the filter, list their faces in each photo.
	const person = url.searchParams.has('faces') ? singlePerson(filter.tags) : null;
	if (person != null) attachFaces(page.photos, person);
	// First page also carries the total and the tags present in the result set.
	if (!cursor) {
		return json({ ...page, total: countPhotos(filter), facets: listTags(filter).slice(0, 400) });
	}
	return json(page);
};
