import { error, json } from '@sveltejs/kit';
import { photoDetail } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const photo = photoDetail(Number(params.id));
	if (!photo) error(404, 'Photo not found');
	return json(photo);
};
