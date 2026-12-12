import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// The app build (scripts/build-app.sh) writes elsewhere, so that it never replaces the files
			// under a running `pnpm start`.
			adapter: adapter({ out: process.env.EVERYPHOTO_BUILD_OUT ?? 'build' })
		})
	]
});
