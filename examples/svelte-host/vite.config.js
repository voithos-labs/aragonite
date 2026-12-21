import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// `SVELTE_HOST_ASYNC=1` compiles the host and the editor in Svelte's async mode and lets SvelteKit
// preload in a fork, and `$pending` picks the pieces written for that mode.
const async = process.env.SVELTE_HOST_ASYNC === '1';
const pending = new URL(`./src/pending/${async ? 'async' : 'sync'}`, import.meta.url);

export default defineConfig({
	plugins: [
		sveltekit({
			preprocess: vitePreprocess(),
			...(async
				? {
						compilerOptions: { experimental: { async: true } },
						experimental: { forkPreloads: true }
					}
				: {})
		})
	],
	resolve: { alias: { $pending: fileURLToPath(pending) } }
});
