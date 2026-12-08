import { worker } from '#lib/server/worker.ts';

// Start background indexing with the server.
worker.start();

// adapter-node waits for the event loop to drain on SIGINT/SIGTERM; the worker would keep it alive.
process.on('sveltekit:shutdown', () => {
	worker.stop();
	process.exit(0);
});
