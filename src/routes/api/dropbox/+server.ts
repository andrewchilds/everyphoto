import { error, json } from '@sveltejs/kit';
import { beginConnect, disconnect, dropboxState, finishConnect } from '#lib/server/dropbox.ts';
import { worker } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(dropboxState());

// { appKey } starts connecting and answers with the page to approve it on; { code } finishes.
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { appKey?: string; code?: string };
	const appKey = body.appKey?.trim();
	const code = body.code?.trim();
	if (appKey) return json({ url: beginConnect(appKey) });
	if (!code) error(400, 'An app key or a code is required');
	try {
		await finishConnect(code);
	} catch (e) {
		error(400, (e as Error).message);
	}
	worker.kick();
	return json(dropboxState());
};

export const DELETE: RequestHandler = () => {
	disconnect();
	return json(dropboxState());
};
