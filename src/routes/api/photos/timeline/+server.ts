import { json } from '@sveltejs/kit';
import { listTags, listTimeline, parseFilter, singlePerson } from '#lib/server/query.ts';
import { similarStatus } from '#lib/server/similar.ts';
import type { RequestHandler } from './$types';

/**
 * The outline of a result set: every matching photo's shape by month, plus the total and the
 * tags present. The Photos page lays its whole grid out from this and fetches photo rows from
 * /api/photos only for the part on screen. With the `similar` filter it says whether the photo
 * can be compared and what may be keeping matches from being found.
 */
export const GET: RequestHandler = async ({ url }) => {
	const filter = await parseFilter(url.searchParams);
	// Face mode: with exactly one person in the filter, shapes count their faces in each photo.
	const person = url.searchParams.has('faces') ? singlePerson(filter.tags) : null;
	const months = listTimeline(filter, person);
	return json({
		months,
		faces: person != null,
		total: months.reduce((n, m) => n + m.shapes.length, 0),
		facets: listTags(filter).slice(0, 400),
		similar: filter.similar && { comparable: filter.similar.comparable, ...similarStatus() }
	});
};
