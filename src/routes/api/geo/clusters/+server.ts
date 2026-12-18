import { error, json } from '@sveltejs/kit';
import { listMapClusters, parseFilter } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

// ?bbox=south,west,north,east&cell=<degrees of longitude per cluster cell>&per=<photos per cluster>
export const GET: RequestHandler = async ({ url }) => {
	const [south, west, north, east] = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
	const cell = Number(url.searchParams.get('cell'));
	if (![south, west, north, east, cell].every(Number.isFinite) || cell <= 0) error(400, 'bbox and cell are required');
	const per = Math.min(Math.max(Number(url.searchParams.get('per')) || 6, 1), 10);
	return json({
		clusters: listMapClusters(
			await parseFilter(url.searchParams),
			{ south: Math.max(south, -90), west: Math.max(west, -180), north: Math.min(north, 90), east: Math.min(east, 180) },
			cell,
			per
		)
	});
};
