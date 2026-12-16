import { error, json } from '@sveltejs/kit';
import { similarToPhoto } from '#lib/server/similar.ts';
import type { RequestHandler } from './$types';

// The other photos that look most like this one, best first.
export const GET: RequestHandler = async ({ params, url }) => {
	const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 120, 1), 1000);
	const result = await similarToPhoto(Number(params.id), limit);
	if (!result.photo) error(404, 'Photo not found');
	return json(result);
};
