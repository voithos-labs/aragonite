// A Svelte host on any Svelte the peer range admits: installs the packed editor and footnotes into
// a copy of `examples/svelte-host` outside the repo, builds it for production and checks that the
// host's own blocks draw beside a drawn plugin block. The Svelte is the argument (a version or a
// range), the peer range's newest by default and its oldest for `floor`; `--packs <dir>` installs
// the tarballs packed there, `--async` compiles host and editor in Svelte's async mode, and `--dev`
// runs the rows against a dev server instead of the production build.
import { execSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { packWorkspaces } from '../pack/pack-workspaces.mjs';
import { run, withDeps } from './smoke-steps.mjs';

const FIXTURE = path.resolve('examples/svelte-host');
const OWN = ['@voithos-labs/aragonite', '@voithos-labs/aragonite-footnotes'];
// SvelteKit 3 needs Svelte 5.57.1; an older Svelte gets the newest toolchain that still takes it,
// and SvelteKit 2 reads its config from a file SvelteKit 3 refuses.
const configFile = (/** @type {boolean} */ async) =>
	[
		"import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';",
		`export default { preprocess: vitePreprocess()${async ? ', compilerOptions: { experimental: { async: true } }, kit: { experimental: { forkPreloads: true } }' : ''} };`
	].join('\n');
const TOOLCHAINS = [
	{ from: [5, 57, 1], kit: '^3', plugin: '^7', vite: '^8', configFile: false },
	{ from: [5, 0, 0], kit: '^2', plugin: '^6', vite: '^7', configFile: true }
];

const args = process.argv.slice(2);
const packsAt = args.indexOf('--packs');
const packsDir = packsAt === -1 ? null : args.splice(packsAt, 2)[1];
const flag = (/** @type {string} */ name) => {
	const at = args.indexOf(name);
	return at !== -1 && args.splice(at, 1).length > 0;
};
const async = flag('--async');
const dev = flag('--dev');
const hostEnv = {
	...process.env,
	...(async ? { SVELTE_HOST_ASYNC: '1' } : {}),
	...(dev ? { SVELTE_HOST_DEV: '1' } : {})
};
const floor = args[0] === 'floor';
const peer = JSON.parse(readFileSync('package.json', 'utf8')).peerDependencies.svelte;
const range = floor ? peer : (args[0] ?? peer);
const versions = [
	JSON.parse(execSync(`npm view "svelte@${range}" version --json`, { encoding: 'utf8' }))
].flat();
const version = floor ? versions[0] : versions.at(-1);
const toolchain = TOOLCHAINS.find(({ from }) => compare(version.split('.').map(Number), from) >= 0);
if (!toolchain) throw new Error(`no toolchain takes svelte ${version}`);

if (!packsDir) run('npm run package');
const tarballs = packsDir ? packsIn(packsDir) : packWorkspaces('tmp/packs');

// Outside the repo, so nothing resolves through this checkout's own node_modules.
const app = mkdtempSync(path.join(tmpdir(), 'aragonite-svelte-host-'));
// A failed run leaves the app in place to look at.
console.log(
	`svelte-host-smoke: svelte ${version}${async ? ' async' : ''}${dev ? ' dev' : ''} in ${app}`
);
for (const part of ['src', 'vite.config.js']) {
	cpSync(path.join(FIXTURE, part), path.join(app, part), { recursive: true });
}
writeFileSync(path.join(app, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
if (toolchain.configFile) writeFileSync(path.join(app, 'svelte.config.js'), configFile(async));
run(
	[
		'npm install --no-audit --no-fund',
		...OWN.map((name) => `"${tarballs.get(name)}"`),
		`svelte@${version}`,
		`@sveltejs/kit@${toolchain.kit}`,
		`@sveltejs/vite-plugin-svelte@${toolchain.plugin}`,
		`vite@${toolchain.vite}`
	].join(' '),
	{ cwd: app }
);
const installed = JSON.parse(
	readFileSync(path.join(app, 'node_modules/svelte/package.json'), 'utf8')
);
if (installed.version !== version)
	throw new Error(`installed svelte ${installed.version}, not ${version}`);
if (!dev) run('npx vite build', { cwd: app, env: hostEnv });
// A local run uses the browser the repo's own e2e suites already installed.
if (process.env.CI) run(`npx playwright install ${withDeps}chromium`);
run(`npx playwright test -c "${path.join(FIXTURE, 'playwright.config.ts')}"`, {
	env: { ...hostEnv, SVELTE_HOST_APP: app }
});

rmSync(app, { recursive: true, force: true });
console.log(`svelte-host-smoke: OK on svelte ${version}`);

/** @param {number[]} a @param {number[]} b */
function compare(a, b) {
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** @param {string} dir */
function packsIn(dir) {
	const files = readdirSync(dir);
	return new Map(
		OWN.map((name) => {
			const stem = name.replace('@', '').replace('/', '-');
			const file = files.find((f) => new RegExp(`^${stem}-\\d`).test(f));
			if (!file) throw new Error(`no ${name} tarball in ${dir}`);
			return [name, path.resolve(dir, file)];
		})
	);
}
