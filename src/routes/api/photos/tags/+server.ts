import { error, json } from '@sveltejs/kit';
import { tagPhotos, tagsOnPhotos, untagPhotos } from '#lib/server/tags.ts';
import type { RequestHandler } from './$types';

// Tags across a set of photos. { ids } lists the tags on them that can be removed;
// { ids, add: name } adds a tag to all of them; { ids, remove: tagId } takes one off.
export const POST: RequestHandler = async ({ request }) => {
	const { ids, add, remove } = (await request.json()) as { ids?: unknown; add?: unknown; remove?: unknown };
	if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) error(400, 'ids must be a list of photo ids');
	if (typeof add === 'string') {
		let id: number;
		try {
			id = tagPhotos(ids as number[], add);
		} catch (e) {
			error(400, (e as Error).message);
		}
		return json({ id });
	}
	if (Number.isInteger(remove)) return json({ changed: untagPhotos(ids as number[], remove as number) });
	return json({ tags: tagsOnPhotos(ids as number[]) });
};
