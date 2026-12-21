import { defineConfig } from '@playwright/test';

// The app is a built copy of this folder outside the repo, named by `SVELTE_HOST_APP`.
const app = process.env.SVELTE_HOST_APP;
if (!app)
	throw new Error('SVELTE_HOST_APP names the built app; run scripts/smoke/svelte-host-smoke.mjs');
const port = process.env.E2E_PORT ?? '4610';

export default defineConfig({
	testDir: './tests',
	outputDir: `${app}/test-results`,
	reporter: 'list',
	webServer: {
		command: `npx vite preview --port ${port} --strictPort`,
		cwd: app,
		url: `http://localhost:${port}/reading`,
		reuseExistingServer: false
	},
	use: { baseURL: `http://localhost:${port}` }
});
