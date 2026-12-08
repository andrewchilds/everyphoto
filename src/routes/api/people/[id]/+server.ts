import { error, json } from '@sveltejs/kit';
import { renamePerson } from '#lib/server/faces.ts';
import type { RequestHandler } from './$types';

// { name } renames the person; if the name is already taken the two are merged.
export const POST: RequestHandler = async ({ params, request }) => {
	const { name } = (await request.json()) as { name?: string };
	try {
		return json({ id: renamePerson(Number(params.id), name ?? '') });
	} catch (e) {
		error(400, (e as Error).message);
	}
};
