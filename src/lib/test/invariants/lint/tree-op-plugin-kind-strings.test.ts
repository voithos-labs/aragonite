/**
 * No plugin kind name in a core dispatch layer (`editor.md` § What this is). Core naming a plugin kind
 * reads correctly and passes every behavioral test, so only a scan catches it. Scope is
 * `tree-operations/`, `editor-actions/` and `selection/`; the forbidden set is every block type the
 * first-party plugins make, by the name an editor gives it (`admonitions/admonition`), and built-in
 * kinds are core's own vocabulary.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { collectEditorSources, PLUGIN_SOURCE_ROOTS, type SourceFile } from './scan-source';
import { SOURCE_DIR } from './source-paths';

const DISPATCH_SRCS = [
	path.resolve(SOURCE_DIR.treeOperations),
	path.resolve(SOURCE_DIR.editorActions),
	path.resolve(SOURCE_DIR.selection)
];

// ── Forbidden-set derivation (plugin block-kind literals) ─────────────────────

const PLUGIN_NAME = /\bdefinePlugin(?:<[^>]*>)?\(\s*\{\s*name:\s*(['"])([^'"]+)\1/g;
const MAKER_CALL = /\b(?:lineBlock|fencedBlock|container)(?:<[^>]*>)?\(/g;
const TYPE_NAME =
	/\b(?:lineBlock|fencedBlock|container)(?:<[^>]*>)?\(\s*\{\s*name:\s*(['"])([^'"]+)\1/g;

/** Each block type a package's maker calls name, qualified by the package's plugin name. Inline
 *  types are left out: they never enter the block tree. */
function pluginBlockKindLiterals(packages: SourceFile[][]): Set<string> {
	const kinds = new Set<string>();
	for (const sources of packages) {
		const code = sources.map((f) => f.code).join('\n');
		const plugins = [...code.matchAll(PLUGIN_NAME)].map((m) => m[2]);
		for (const [, , type] of code.matchAll(TYPE_NAME))
			for (const plugin of plugins) kinds.add(`${plugin}/${type}`);
	}
	return kinds;
}

/** A kind name used as a quoted string literal in `code`. */
function mentionsAsLiteral(code: string, kind: string): boolean {
	const escaped = kind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(`(['"\`])${escaped}\\1`).test(code);
}

/** `{ file, kinds[] }` for every dispatch source naming a plugin kind. */
function violations(
	sources: SourceFile[],
	forbidden: Set<string>
): Array<{
	file: string;
	kinds: string[];
}> {
	return sources
		.map((f) => ({
			file: f.relPath,
			kinds: [...forbidden].filter((k) => mentionsAsLiteral(f.code, k))
		}))
		.filter((v) => v.kinds.length > 0);
}

// ── The scan ──────────────────────────────────────────────────────────────────

describe('G4.x no plugin kind name in a core dispatch layer', () => {
	const packages = PLUGIN_SOURCE_ROOTS.map((root) => collectEditorSources(root));
	const dispatchSources = DISPATCH_SRCS.flatMap((dir) => collectEditorSources(dir));
	const forbidden = pluginBlockKindLiterals(packages);
	const layerSizes = DISPATCH_SRCS.map((dir) => collectEditorSources(dir).length);
	const found = violations(dispatchSources, forbidden);

	it('derived a non-trivial forbidden set including the known instance', () => {
		expect(forbidden.size).toBeGreaterThan(1);
		// A maker call whose `name` isn't its first field would slip past the derivation.
		const code = packages.flat().map((f) => f.code);
		const calls = code.flatMap((c) => [...c.matchAll(MAKER_CALL)]).length;
		expect(code.flatMap((c) => [...c.matchAll(TYPE_NAME)]).length).toBe(calls);
		expect(forbidden.has('admonitions/alert')).toBe(true);
		expect(forbidden.has('admonitions/admonition')).toBe(true);
		// Built-in kinds are core's own vocabulary: never forbidden.
		expect(forbidden.has('blockquote')).toBe(false);
	});

	it('scanned real dispatch sources across all covered layers', () => {
		expect(dispatchSources.length).toBeGreaterThan(0);
		for (const [index, size] of layerSizes.entries()) {
			expect(size, DISPATCH_SRCS[index]).toBeGreaterThan(0);
		}
	});

	it('no dispatch-layer source names a plugin block kind', () => {
		expect(
			found,
			`plugin kind name(s) in a core dispatch layer: route the dispatch through a descriptor capability: ${found
				.map((v) => `${v.file} → ${v.kinds.join(', ')}`)
				.join('; ')}`
		).toEqual([]);
	});
});

// ── Non-vacuity ───────────────────────────────────────────────────────────────

describe('G4.x no plugin kind name in a core dispatch layer: non-vacuity', () => {
	const forbidden = pluginBlockKindLiterals(
		PLUGIN_SOURCE_ROOTS.map((root) => collectEditorSources(root))
	);

	it("qualifies each maker's name by the package's plugin, across its files", () => {
		const pkg: SourceFile[] = [
			{ relPath: 'a.ts', text: '', code: "const box = container({ name: 'box', lines });" },
			{ relPath: 'b.ts', text: '', code: "export const p = definePlugin({ name: 'boxes' });" }
		];
		expect([...pluginBlockKindLiterals([pkg])]).toEqual(['boxes/box']);
	});

	it('does not brand an inline type as a block kind', () => {
		const pkg: SourceFile[] = [
			{ relPath: 'i.ts', text: '', code: "inline({ name: 'emoji' }); definePlugin({ name: 'e' });" }
		];
		expect(pluginBlockKindLiterals([pkg]).size).toBe(0);
	});

	it('catches a planted plugin kind literal in a tree-op source', () => {
		const planted: SourceFile[] = [
			{
				relPath: 'src/lib/tree-operations/blockquote.ts',
				text: '',
				code: "const QUOTE_KINDS = new Set(['blockquote', 'admonitions/alert']);"
			}
		];
		const found = violations(planted, forbidden);
		expect(found).toEqual([
			{ file: 'src/lib/tree-operations/blockquote.ts', kinds: ['admonitions/alert'] }
		]);
	});
});
