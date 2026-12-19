import { error, json } from '@sveltejs/kit';
import { beginConnect, disconnect, dropboxState, finishConnect } from '#lib/server/dropbox.ts';
import { worker } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(dropboxState());

// { connect } starts connecting, with Everyphoto's app key or the user's own in { appKey }, and
// answers with the page to approve it on. That ends at ./callback, or, when the answer says
// `paste`, with a code the user pastes: { code } finishes.
export const POST: RequestHandler = async ({ request, url }) => {
	const body = (await request.json()) as { connect?: boolean; appKey?: string; code?: string };
	const appKey = body.appKey?.trim();
	const code = body.code?.trim();
	if (appKey || body.connect) return json(beginConnect(url.port, appKey));
	if (!code) error(400, 'A code is required');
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
