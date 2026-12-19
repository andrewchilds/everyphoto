import type { Handle } from '@sveltejs/kit/hooks';
import { CALLBACK } from '#lib/server/dropbox.ts';
import { worker } from '#lib/server/worker.ts';

// Start background indexing with the server.
worker.start();

function shutdown() {
	worker.stop();
	process.exit(0);
}

// adapter-node waits for the event loop to drain on SIGINT/SIGTERM; the worker would keep it alive.
process.on('sveltekit:shutdown', shutdown);

// The macOS app (app/main.swift) holds the other end of stdin for as long as it lives. When that
// closes without a signal, the app has crashed or been killed, and the server goes with it.
if (process.env.EVERYPHOTO_APP) {
	process.stdin.on('end', shutdown).on('error', shutdown).resume();
}

// The app also makes a token at each launch and gives it to its web view as a cookie, so that
// nothing else on the machine can use the server. Without the variable, anything may. The one
// page without it is where Dropbox sends the user's browser after they approve, which checks the
// `state` that came with the request instead.
const TOKEN = process.env.EVERYPHOTO_TOKEN;

export const handle: Handle = async ({ event, resolve }) => {
	if (TOKEN && event.url.pathname !== CALLBACK && event.cookies.get('everyphoto_token') !== TOKEN) {
		return new Response('Forbidden', { status: 403 });
	}
	return resolve(event);
};
