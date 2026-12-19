// Gates `dist/prebuilt`, the build a host gets when its bundler doesn't compile Svelte: it carries
// its own Svelte, loads in Node, keeps one plugin registry across its entry points, and stays
// within its size budget. Run by verify-pack.mjs after `npm run package`.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parseAst } from 'vite';
import { publishedEntryPoints } from '../lib-alias.mjs';
import { prebuiltExternals } from './pack-manifest.mjs';

const PREBUILT_DIR = 'dist/prebuilt';

// Gzipped bytes per entry, each about 4 KB above what it measured (a small entry a few hundred
// bytes): a tripwire, not a target. 19,711 of CSS. A group owns the files its entry loads that no
// earlier group does. Measured: index 632,260, plugin 28,596, plugin/grammar 323, svelte 1,331,
// runtime/svelte 171, runtime/svelte/internal/client 323, testing 35,844. The plugin packages' budgets are in
// verify-plugin-package.mjs.
/** @type {{ js: Record<string, number>, css: number }} */
const BUDGET = {
	js: {
		index: 636_300,
		plugin: 32_500,
		'plugin/grammar': 700,
		svelte: 1_550,
		'runtime/svelte': 250,
		'runtime/svelte/internal/client': 450,
		testing: 39_900
	},
	css: 23_800
};

/**
 * Every failed check, as a message; an empty list means the prebuilt passed.
 * @returns {Promise<string[]>}
 */
export async function verifyPrebuilt() {
	const failures = [];
	const entries = publishedEntryPoints();
	const files = listFiles(PREBUILT_DIR);
	const missing = entries.filter((entry) => !files.includes(entry.prebuilt));
	if (missing.length > 0 || files.length === 0) {
		return [`no prebuilt build for ${missing.map((entry) => entry.subpath).join(', ')}`];
	}
	const scripts = files.filter((file) => file.endsWith('.js'));
	const imports = new Map(scripts.map((file) => [file, bareImports(file)]));

	for (const [file, specifiers] of imports) {
		const foreign = specifiers.filter((specifier) => !isExternal(specifier));
		if (foreign.length > 0) {
			failures.push(
				`${file} imports ${foreign.join(', ')}, which the prebuilt must carry or list as external`
			);
		}
	}
	const unloadable = await loadsWithoutDom(entries, imports);
	failures.push(...unloadable);
	// The registry check imports the same entries, so an entry that can't load would throw from it.
	if (unloadable.length === 0) failures.push(...(await sharesOneRegistry(entries)));
	failures.push(...overBudget(files));
	return failures;
}

// ── Checks ───────────────────────────────────────────────────────────────────

/**
 * Imports every entry in Node, where there is no DOM, as a server render does. An entry that imports
 * a stylesheet is skipped: Node loads no CSS, and the source build has the same import.
 * @param {import('../lib-alias.mjs').EntryPoint[]} entries
 * @param {Map<string, string[]>} imports
 */
async function loadsWithoutDom(entries, imports) {
	if ('document' in globalThis) return ['verify-prebuilt must run where there is no DOM'];
	const failures = [];
	for (const entry of entries) {
		if (imports.get(entry.prebuilt)?.some(isStylesheet)) continue;
		try {
			await import(pathToFileURL(path.resolve(entry.prebuilt)).href);
		} catch (error) {
			failures.push(`${entry.prebuilt} fails to import in Node: ${String(error)}`);
		}
	}
	return failures;
}

/**
 * A block type made through the prebuilt `/plugin` entry must read through its `grammar`, beside
 * the built-ins the prebuilt root reads, or the entries hold separate copies of the editor.
 * @param {import('../lib-alias.mjs').EntryPoint[]} entries
 */
async function sharesOneRegistry(entries) {
	const load = (/** @type {string} */ subpath) => {
		const entry = entries.find((candidate) => candidate.subpath === subpath);
		return import(pathToFileURL(path.resolve(entry?.prebuilt ?? '')).href);
	};
	const root = await load('.');
	const plugin = await load('./plugin');
	const probe = plugin.lineBlock({
		name: 'probe',
		label: 'Probe',
		match: /^%%probe (?<text>.*)$/,
		sample: '%%probe x',
		insert: { none: 'a prebuilt probe' },
		role: 'object'
	});
	const value = plugin.definePlugin({
		name: 'prebuilt-probe',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [probe] })
	});
	const read = plugin.grammar([value]).parse('%%probe x\n\n# h\n');
	const names = read.blocks.map((/** @type {any} */ block) => block.type.name);
	const rootKind = root.parse('# h\n').children[0]?.kind;
	return names[0] === 'prebuilt-probe/probe' && names[1] === 'heading' && rootKind === 'heading'
		? []
		: [
				`a block type made through the prebuilt /plugin read as ${JSON.stringify(names)}, the root's heading as "${rootKind}"`
			];
}

/**
 * Each budgeted group owns the files its entries load that no earlier group loads, so a failure
 * names the entry that grew.
 * @param {string[]} files
 */
function overBudget(files) {
	const groups = budgetGroups(files);
	const failures = [];
	let js = 0;
	for (const [name, owned] of groups) {
		const bytes = gzippedBytes(owned);
		js += bytes;
		const budget = BUDGET.js[name];
		console.log(`verify-prebuilt: ${name} ${bytes} B of JS, gzipped`);
		if (budget === undefined) failures.push(`the prebuilt entry "${name}" has no JS budget`);
		else if (bytes > budget)
			failures.push(`the prebuilt ${name} JS is ${bytes} B gzipped, over its ${budget} B budget`);
	}
	for (const name of Object.keys(BUDGET.js)) {
		if (!groups.has(name)) failures.push(`the JS budget for "${name}" matches no prebuilt entry`);
	}
	const css = gzippedBytes(files.filter((file) => file.endsWith('.css')));
	console.log(`verify-prebuilt: ${js} B of JS and ${css} B of CSS, gzipped`);
	if (css > BUDGET.css)
		failures.push(`the prebuilt CSS is ${css} B gzipped, over its ${BUDGET.css} B budget`);
	return failures;
}

/**
 * Budget name to the JS files it owns: each published entry in package.json order, the root first,
 * owning what no earlier entry loads.
 * @param {string[]} files
 * @returns {Map<string, string[]>}
 */
function budgetGroups(files) {
	const scripts = files.filter((file) => file.endsWith('.js'));
	/** @type {[string, string[]][]} */
	const order = publishedEntryPoints().map(({ subpath, prebuilt }) => [
		subpath === '.' ? 'index' : subpath.slice(2),
		[prebuilt]
	]);
	const claimed = new Set();
	const groups = new Map();
	for (const [name, roots] of order) {
		const owned = [...loadClosure(roots)].filter((file) => !claimed.has(file));
		owned.forEach((file) => claimed.add(file));
		groups.set(name, owned);
	}
	const stray = scripts.filter((file) => !claimed.has(file));
	if (stray.length > 0) groups.set('unreached', stray);
	return groups;
}

/**
 * The files reachable from `roots` through relative imports, side-effect and dynamic ones included.
 * @param {string[]} roots
 */
function loadClosure(roots) {
	const seen = new Set(roots);
	for (const file of seen) {
		for (const specifier of importSpecifiers(file)) {
			if (specifier.startsWith('.')) seen.add(path.posix.join(path.posix.dirname(file), specifier));
		}
	}
	return seen;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** @param {string} dir */
function listFiles(dir) {
	try {
		return readdirSync(dir, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) =>
				path.relative('.', path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')
			);
	} catch {
		return [];
	}
}

/**
 * Every specifier a module imports that isn't a relative path.
 * @param {string} file
 * @returns {string[]}
 */
export function bareImports(file) {
	return importSpecifiers(file).filter((specifier) => !specifier.startsWith('.'));
}

/**
 * Every specifier a module imports or re-exports from, read from the parsed module so an import
 * named in a comment or a string doesn't count.
 * @param {string} file
 * @returns {string[]}
 */
function importSpecifiers(file) {
	/** @type {string[]} */
	const found = [];
	const visit = (/** @type {any} */ node) => {
		if (node === null || typeof node !== 'object') return;
		if (Array.isArray(node)) return node.forEach(visit);
		const isImport = /^(Import|ExportNamed|ExportAll)Declaration$|^ImportExpression$/.test(
			node.type
		);
		const specifier = isImport && node.source?.type === 'Literal' ? node.source.value : null;
		if (typeof specifier === 'string') found.push(specifier);
		for (const value of Object.values(node)) visit(value);
	};
	visit(parseAst(readFileSync(file, 'utf8')));
	return found;
}

const EXTERNALS = prebuiltExternals();

/** @param {string} specifier */
const isExternal = (specifier) =>
	EXTERNALS.some((name) => specifier === name || specifier.startsWith(`${name}/`));

/** @param {string} specifier */
const isStylesheet = (specifier) => specifier.endsWith('.css');

/** @param {string[]} files */
const gzippedBytes = (files) =>
	files.reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);
