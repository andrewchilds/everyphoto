import { error, json } from '@sveltejs/kit';
import { excludePhotos, trashPhotos } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

// { ids } removes those photos from the index. With file: true their files are also moved to the
// Trash; without it the files on disk are not touched. Photos whose file could not be moved stay
// in the index and come back in `failed`.
export const POST: RequestHandler = async ({ request }) => {
	const { ids, file } = (await request.json()) as { ids?: unknown; file?: unknown };
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) error(400, 'ids must be a list of photo ids');
	if (file !== true) return json({ removed: excludePhotos(ids as number[]), failed: [] });
	try {
		return json(await trashPhotos(ids as number[]));
	} catch (e) {
		error(500, `Could not move the files to the Trash: ${(e as Error).message}`);
	}
};
