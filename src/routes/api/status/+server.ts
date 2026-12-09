import { json } from '@sveltejs/kit';
import { restoreRemoved, retryErrors, status, worker, type Mode } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(status());

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { paused?: boolean; mode?: Mode; rescan?: boolean; retry?: boolean; restore?: boolean };
	if (typeof body.paused === 'boolean') worker.setPaused(body.paused);
	if (body.mode) worker.setMode(body.mode);
	if (body.rescan) void worker.scanAll();
	if (body.retry) retryErrors();
	if (body.restore) restoreRemoved();
	return json(status());
};
