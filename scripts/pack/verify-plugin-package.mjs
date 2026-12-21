// Gates a plugin package's prebuilt build, which a host gets when its bundler doesn't compile
// Svelte: it imports nothing but its declared peers, installs into the core's prebuilt as the
// same copy of the core, passes its own published conformance suite, its types reach no Svelte,
// and it stays within its size budget. Run by verify-pack.mjs after the build.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { bareImports } from './verify-prebuilt.mjs';
import { verifyTypes } from './verify-types.mjs';

// Gzipped bytes of each package's prebuilt JS, a little above what it measured. Measured:
// admonitions 2,639, carousel 5,992, details 1,167, emoji 16,261, footnotes 2,182, highlight 5,485,
// highlight-occurrences 1,257, latex 4,515, mermaid 5,644, parrot 3,069, slash-commands 1,725,
// spellcheck 4,901, toc 2,158.
/** @type {Record<string, number>} */
const BUDGET = {
	admonitions: 3_300,
	carousel: 7_200,
	details: 1_650,
	emoji: 16_500,
	footnotes: 2_700,
	highlight: 5_800,
	'highlight-occurrences': 1_500,
	latex: 5_000,
	mermaid: 6_200,
	parrot: 4_450,
	'slash-commands': 2_100,
	spellcheck: 5_100,
	toc: 2_500
};

// A chunk a package loads only when first needed, and its own budget, out of the eager count above.
// Measured: spellcheck's word list with its reader and suggester 199,953.
/** @type {Record<string, { chunk: string, budget: number }>} */
const LAZY = {
	spellcheck: { chunk: 'word-list', budget: 202_000 }
};

const CORE_HOOK = pathToFileURL(path.resolve('scripts/pack/core-from-checkout.mjs')).href;
const PLUGIN_COPY = pathToFileURL(path.resolve('scripts/pack/plugin-copy.mjs')).href;
const PLUGIN_CHECK = path.resolve('bin/aragonite-plugin-check.mjs');
// Only a plugin listing loads the conformance suite, so it isn't JS a host pays for.
const HOST_UNLOADED = new Set(['conformance.js']);
const SECOND_COPY = '[aragonite:invariant:plugin-one-core-copy]';

/**
 * Every failed check of the plugin package in `dir`, as a message.
 * @param {string} dir
 * @returns {string[]}
 */
export function verifyPluginPackage(dir) {
	const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
	const core = JSON.parse(readFileSync('package.json', 'utf8'));
	const prebuilt = path.join(dir, 'dist/prebuilt');
	const scripts = listFiles(prebuilt).filter((file) => file.endsWith('.js'));
	const failures = [];

	const peers = Object.keys(pkg.peerDependencies ?? {});
	for (const file of scripts) {
		for (const specifier of bareImports(file)) {
			const peer = peers.find((name) => specifier === name || specifier.startsWith(`${name}/`));
			if (peer === undefined)
				failures.push(`${pkg.name}'s ${file} imports ${specifier}, no peer of it`);
			else if (peer === core.name && !(`.${specifier.slice(peer.length)}` in core.exports)) {
				failures.push(`${pkg.name}'s ${file} imports ${specifier}, which the core doesn't export`);
			}
		}
	}

	failures.push(...installsAsOneCopy(pkg, path.join(prebuilt, 'index.js')));
	failures.push(...passesItsConformanceSuite(pkg, dir));
	// A React or Vue host type-checks the declarations with no Svelte and no CSS module types.
	failures.push(...verifyTypes(dir).map((failure) => `${pkg.name}: ${failure}`));

	const name = path.basename(dir);
	const lazy = LAZY[name];
	const isLazy = (/** @type {string} */ file) =>
		!!lazy && path.basename(file).startsWith(`${lazy.chunk}-`);
	const js = gzipped(
		scripts.filter((file) => !HOST_UNLOADED.has(path.basename(file)) && !isLazy(file))
	);
	const css = gzipped(listFiles(prebuilt).filter((file) => file.endsWith('.css')));
	console.log(`verify-plugin-package: ${pkg.name} ${js} B of JS and ${css} B of CSS, gzipped`);
	if (BUDGET[name] === undefined) failures.push(`${pkg.name} has no JS budget`);
	else if (js > BUDGET[name]) {
		failures.push(
			`${pkg.name}'s prebuilt JS is ${js} B gzipped, over its ${BUDGET[name]} B budget`
		);
	}
	if (lazy) {
		const later = gzipped(scripts.filter(isLazy));
		console.log(`verify-plugin-package: ${pkg.name} loads ${later} B of JS later, gzipped`);
		if (later === 0) failures.push(`${pkg.name} has no ${lazy.chunk} chunk to load later`);
		else if (later > lazy.budget) {
			failures.push(
				`${pkg.name}'s ${lazy.chunk} chunk is ${later} B gzipped, over its ${lazy.budget} B budget`
			);
		}
	}
	return failures;
}

// ── Checks ───────────────────────────────────────────────────────────────────

/**
 * Runs `check` over every plugin value the package's prebuilt index exports, with dev checks on, in
 * a Node process of its own: a value that brought its own copy of the core carries that copy's mark.
 * A `setup` plugin fails it, since no editor installs one.
 * @param {{ name: string }} pkg
 * @param {string} index
 */
function installsAsOneCopy(pkg, index) {
	const script = `
const core = await import('@voithos-labs/aragonite');
const { definePlugin } = await import('@voithos-labs/aragonite/plugin');
const testing = await import('@voithos-labs/aragonite/testing');
const { pluginExports, fromAnotherCopy } = await import(${JSON.stringify(PLUGIN_COPY)});
testing.configureEditorEnv({ isDev: true });
const plugin = await import(${JSON.stringify(pathToFileURL(path.resolve(index)).href)});
const { setups, values } = pluginExports(plugin);
if (setups.length > 0) throw new Error('exports a setup plugin, which no editor installs');
if (values.length === 0) throw new Error('exports no plugin');
const probe = definePlugin({ name: 'copy-probe', version: '0.0.0', editor: '*', contributes: () => ({}) });
const strays = fromAnotherCopy(values, probe);
if (strays.length > 0) console.error(${JSON.stringify(SECOND_COPY)}, strays.join(', '));
for (const [, value] of values) await testing.check(value);
`;
	const run = spawnSync(
		process.execPath,
		['--import', CORE_HOOK, '--input-type=module', '-e', script],
		{ encoding: 'utf8' }
	);
	if (run.stderr.includes(SECOND_COPY)) {
		return [`${pkg.name}'s prebuilt installs from a second copy of the core`];
	}
	if (run.status !== 0) {
		const error = run.stderr.split('\n').find((line) => /\w*Error\b/.test(line));
		return [`${pkg.name}'s prebuilt fails to install into the core's: ${error ?? run.stderr}`];
	}
	return [];
}

/**
 * Runs `aragonite-plugin-check` over the package in plain Node, the check a plugin listing runs on
 * it, and reads the rows it records.
 * @param {{ name: string }} pkg
 * @param {string} dir
 */
function passesItsConformanceSuite(pkg, dir) {
	const out = mkdtempSync(path.join(tmpdir(), 'plugin-check-'));
	const json = path.join(out, 'result.json');
	try {
		const run = spawnSync(
			process.execPath,
			['--import', CORE_HOOK, PLUGIN_CHECK, dir, '--json', json],
			{
				encoding: 'utf8'
			}
		);
		if (run.status !== 0) return [`${pkg.name} fails its conformance suite:\n${run.stderr}`];
		const { rows } = JSON.parse(readFileSync(json, 'utf8'));
		return Array.isArray(rows) && rows.length > 0 ? [] : [`${pkg.name}'s check recorded no rows`];
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** @param {string} dir */
function listFiles(dir) {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name));
}

/** @param {string[]} files */
const gzipped = (files) =>
	files.reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);
