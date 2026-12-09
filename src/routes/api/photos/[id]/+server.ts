import { error, json } from '@sveltejs/kit';
import { photoDetail } from '#lib/server/query.ts';
import { excludePhoto, trashPhoto } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const photo = photoDetail(Number(params.id));
	if (!photo) error(404, 'Photo not found');
	return json(photo);
};

// Removes the photo from the index. With ?file=1 the file is also moved to the Trash; without
// it the file on disk is not touched.
export const DELETE: RequestHandler = async ({ params, url }) => {
	const id = Number(params.id);
	let found: boolean;
	if (url.searchParams.get('file') === '1') {
		try {
			found = await trashPhoto(id);
		} catch (e) {
			error(500, `Could not move the file to the Trash: ${(e as Error).message}`);
		}
	} else {
		found = excludePhoto(id);
	}
	if (!found) error(404, 'Photo not found');
	return json({ ok: true });
};
