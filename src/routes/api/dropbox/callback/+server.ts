import { redirect } from '@sveltejs/kit';
import { finishConnect } from '#lib/server/dropbox.ts';
import { worker } from '#lib/server/worker.ts';
import type { RequestHandler } from './$types';

const escape = (text: string) =>
	text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// A page that stands by itself: in the app it is shown by the user's browser, which the token
// cookie keeps out of everything else here (hooks.server.ts).
function page(failed: string | null) {
	const title = failed ? 'Dropbox was not connected' : 'Dropbox is connected';
	const text = failed ?? 'You can close this tab and go back to Everyphoto.';
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title} · Everyphoto</title>
<style>
	body { margin: 0; min-height: 100vh; display: grid; place-content: center; padding: 24px; box-sizing: border-box;
		font: 16px/1.5 system-ui, sans-serif; text-align: center; background: Canvas; color: CanvasText; }
	h1 { font-size: 22px; margin: 0 0 6px; }
	p { margin: 0; max-width: 46ch; opacity: 0.7; }
</style>
<h1>${title}</h1>
<p>${escape(text)}</p>
</html>`;
}

// Where Dropbox sends the browser after the user approves or declines, with the `state` that
// beginConnect made. Nothing else is checked on the way in, so finishConnect has to match it.
export const GET: RequestHandler = async ({ url }) => {
	const code = url.searchParams.get('code');
	let failed: string | null = null;
	if (!code) {
		failed =
			url.searchParams.get('error') === 'access_denied'
				? 'The request was declined. Start again from the Library page to connect.'
				: (url.searchParams.get('error_description') ?? 'Dropbox sent no code.');
	} else {
		try {
			await finishConnect(code, url.searchParams.get('state') ?? '');
			worker.kick();
		} catch (e) {
			failed = (e as Error).message;
		}
	}
	// Outside the app this browser is the one the Library page is in.
	if (!failed && !process.env.EVERYPHOTO_TOKEN) redirect(303, '/library');
	return new Response(page(failed), {
		status: failed ? 400 : 200,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
	});
};
