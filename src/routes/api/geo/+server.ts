import { json } from '@sveltejs/kit';
import { listGeoPoints, parseFilter } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

// Photo positions matching the current tag/date/text filter, for the location picker.
export const GET: RequestHandler = ({ url }) => json({ points: listGeoPoints(parseFilter(url.searchParams)) });
