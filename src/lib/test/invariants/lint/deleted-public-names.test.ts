/**
 * G4.414: a public name the plugin API freeze deleted is named nowhere: not in the library's code,
 * the bundled packages, the examples or the docs. A retired catalog entry names the deleted name
 * on purpose, so that line is skipped. verify-pack.mjs holds the published declarations.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deletedNamesIn } from '../../../../../scripts/pack/deleted-names.mjs';
import { collectFiles } from './scan-source';
import { SOURCE_DIR } from './source-paths';

const SKIP = ['node_modules', 'dist', '.svelte-kit', 'build'];
const CODE = ['.ts', '.svelte', '.tsx', '.vue', '.js', '.mjs'];

// The library's suites are left out: a row that pins a name's absence names it.
const codeFiles = (): string[] => [
	...collectFiles(SOURCE_DIR.library, { extensions: CODE, skip: [...SKIP, 'test', 'e2e'] }),
	...collectFiles('packages', { extensions: CODE, skip: [...SKIP, 'test'] }),
	...collectFiles('examples', { extensions: CODE, skip: SKIP })
];

const docFiles = (): string[] =>
	collectFiles('docs', { extensions: ['.md'], skip: ['changelog', 'research'] }).filter(
		(file) => file !== 'docs/changelog.md'
	);

const RETIRED = /_Retired_|· Retired\./;

/** The deleted names `text` holds outside a retired catalog entry's line. */
function namesOutsideRetired(text: string): string[] {
	const lines = text.split('\n').filter((line) => !RETIRED.test(line));
	return deletedNamesIn(lines.join('\n'));
}

/** Docs the plugin guides' rewrite owns, by the names each still holds on this branch; the rewrite
 *  takes them out, and an entry it leaves with nothing to name fails the dead-entry row. */
const DOCS_REWRITE_PENDING: Record<string, string[]> = {
	'docs/guide/plugin-api.md': [
		'createAsyncRendererSlot',
		'createRendererSlot',
		'registerBlockKind',
		'resetPluginPlatformForTests'
	],
	'docs/guide/plugin-guide/parser.md': ['registerBlockKind'],
	'docs/guide/plugin-guide/presentation-modes.md': ['EditorContext'],
	'docs/guide/plugin-guide.md': ['installPlugins', 'registerBlockKind'],
	'docs/design/editor.md': ['registerBlockKind'],
	'docs/design/inline-parsing.md': ['registerInlineSyntax'],
	'docs/design/plugin-contract.md': [
		'declarePluginInlineKind',
		'declarePluginKind',
		'EditorContext',
		'PluginSetupContext',
		'registerInlineSyntax',
		'registerInlineWidgetKind'
	],
	'docs/design/syntax-tree.md': ['registerBlockKind']
};

const hitsIn = (files: string[]) =>
	files
		.map((file) => ({ file, names: namesOutsideRetired(readFileSync(file, 'utf8')) }))
		.filter(({ names }) => names.length > 0);

describe('G4.414 no deleted public name is left', () => {
	it('names none in the library, the packages or the examples', () => {
		expect(hitsIn(codeFiles())).toEqual([]);
	});

	it('names none in the docs but those the guides rewrite still holds', () => {
		const unexpected = hitsIn(docFiles())
			.map(({ file, names }) => ({
				file,
				names: names.filter((name) => !DOCS_REWRITE_PENDING[file]?.includes(name))
			}))
			.filter(({ names }) => names.length > 0);
		expect(unexpected).toEqual([]);
	});

	it('holds no pending entry the docs no longer name', () => {
		const held = Object.fromEntries(hitsIn(docFiles()).map(({ file, names }) => [file, names]));
		const dead = Object.entries(DOCS_REWRITE_PENDING).flatMap(([file, names]) =>
			names.filter((name) => !held[file]?.includes(name)).map((name) => `${file}: ${name}`)
		);
		expect(dead).toEqual([]);
	});

	it('finds a name as a word and skips a retired entry', () => {
		expect(namesOutsideRetired('call registerBlockKind(x) and registerBlockKindLater')).toEqual([
			'registerBlockKind'
		]);
		expect(namesOutsideRetired('**G9.1 · Retired.** `installPlugins` went.')).toEqual([]);
	});
});
