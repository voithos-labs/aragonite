// @vitest-environment jsdom
// Every toolbar command at every kind of block a selection sits in: `can` says yes exactly where
// running the command writes bytes or opens the link card, and `run` answers the same.
// Miss-analysis: the admissibility rows asked a stand-in paragraph that answers every id, so no
// row asked a block that ignores one (a heading level in a cell, a mark in a code block).
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { TOOLBAR_COMMANDS, type PluginsProp } from '#lib';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { definePlugin, lineBlock, type Command } from '#lib/plugin.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import {
	getAllRegisteredKinds,
	getBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { details } from '#packages/details/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import {
	highlight,
	highlightPlugin
} from '../../../routes/test/plugins/highlight-mark/mark-plugin';

// A plugin's one-line text blocks, one whose text is Markdown and one whose text is literal.
const lines = definePlugin({
	name: 'lines',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			lineBlock({
				name: 'note',
				label: 'Note',
				match: /^!! (?<text>.*)$/,
				body: 'markdown',
				sample: '!! a',
				insert: { none: 'a test block type' }
			}),
			lineBlock({
				name: 'pin',
				label: 'Pin',
				match: /^~~ (?<text>.*)$/,
				sample: '~~ a',
				insert: { none: 'a test block type' }
			})
		]
	})
});
const math = latex({ renderer: () => ({ dom: document.createElement('span') }) });

beforeAll(() => installLayoutStubs());
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
	window.getSelection()?.removeAllRanges();
});

const { toggleStrong, toggleEmphasis, toggleStrikethrough, toggleCode, editLink, setHeading } =
	TOOLBAR_COMMANDS;
const MARK = 'a plugin mark';
// The toolbar's ids, and a plugin's mark, which a host's own bar would offer beside them.
const COMMANDS: [string, string | Command<void>][] = [
	...Object.values(TOOLBAR_COMMANDS).map((id): [string, string] => [id, id]),
	[MARK, highlight.toggle]
];
const INLINE = [toggleStrong, toggleEmphasis, toggleStrikethrough, toggleCode, editLink, MARK];

interface Case {
	block: string;
	source: string;
	path: number[];
	/** The block the selection sits in, where it isn't `path` (a table's first cell). */
	blockPath?: number[];
	/** The selection, in the surface's raw offsets. */
	range: [number, number];
	/** What acts there in live mode; outside it the link card never opens. */
	acts: string[];
	plugins?: PluginsProp;
}

const CASES: Case[] = [
	{
		block: 'paragraph',
		source: 'alpha beta\n',
		path: [0],
		range: [0, 5],
		acts: [...INLINE, setHeading]
	},
	{
		block: 'heading',
		source: '# alpha beta\n',
		path: [0],
		range: [2, 7],
		acts: [...INLINE, setHeading]
	},
	{
		block: 'list item',
		source: '- alpha beta\n',
		path: [0, 0, 0],
		range: [0, 5],
		acts: [...INLINE, setHeading]
	},
	{
		block: 'quote',
		source: '> alpha beta\n',
		path: [0, 0],
		range: [0, 5],
		acts: [...INLINE, setHeading]
	},
	{
		block: 'footnote',
		source: 'a[^1]\n\n[^1]: alpha beta\n',
		path: [1, 0],
		range: [0, 5],
		acts: [...INLINE, setHeading],
		plugins: [footnotes]
	},
	{
		block: 'table cell',
		source: '| alpha | b |\n| - | - |\n| c | d |\n',
		path: [0],
		blockPath: [0, 0, 0],
		range: [0, 5],
		acts: INLINE
	},
	{ block: 'fenced code', source: '```\nalpha beta\n```\n', path: [0], range: [4, 9], acts: [] },
	{ block: 'indented code', source: '    alpha beta\n', path: [0], range: [4, 9], acts: [] },
	{ block: 'html block', source: '<div>alpha beta</div>\n', path: [0], range: [5, 10], acts: [] },
	{
		block: 'link definition',
		source: '[alpha]: https://x.test\n',
		path: [0],
		range: [1, 6],
		acts: []
	},
	{
		block: 'callout title',
		source: ':::note alpha beta\n\nbody\n\n:::\n',
		path: [0, 0],
		range: [8, 13],
		acts: [],
		plugins: [admonitions]
	},
	{
		block: 'Markdown line block',
		source: '!! alpha beta\n',
		path: [0],
		range: [3, 8],
		acts: INLINE,
		plugins: [lines]
	},
	{
		block: 'literal line block',
		source: '~~ alpha beta\n',
		path: [0],
		range: [3, 8],
		acts: [],
		plugins: [lines]
	},
	{
		block: 'details summary',
		source: '<details>\n<summary>alpha beta</summary>\n\nbody\n\n</details>\n',
		path: [0, 0],
		range: [9, 14],
		acts: [],
		plugins: [details]
	}
];

function mountCase(c: Case, mode: PresentationMode) {
	return mountEditor<EditorTestSurface>({
		source: c.source,
		presentationMode: mode,
		plugins: [...(c.plugins ?? []), highlightPlugin]
	});
}

async function answers(c: Case, mode: PresentationMode, id: string | Command<void>) {
	const editor = mountCase(c, mode);
	await editor.settle();
	selectRange(surfaceAt(editor, c.path), ...c.range);
	const can = editor.instance.can(id);
	const ran = editor.instance.run(id, id === setHeading ? 2 : undefined);
	await editor.settle();
	await editor.settle();
	const acted = editor.source() !== c.source || !!document.querySelector('[data-link-card]');
	await editor.destroy();
	return `can ${can}, run ${ran}, ${acted ? 'acts' : 'does nothing'}`;
}

for (const mode of ['live', 'source'] as const) {
	describe(`in ${mode} mode`, () => {
		it.each(CASES)('$block: a command can run exactly where it acts', async (c) => {
			const got: Record<string, string> = {};
			const want: Record<string, string> = {};
			for (const [name, id] of COMMANDS) {
				got[name] = await answers(c, mode, id);
				const acts = c.acts.includes(name) && (mode === 'live' || name !== editLink);
				want[name] = acts ? 'can true, run true, acts' : 'can false, run false, does nothing';
			}
			expect(got).toEqual(want);
		});
	});
}

// A new kind of editable text joins the table above or is named here, so no kind goes unasked.
const NOT_ASKED: Record<string, string> = {
	setextHeading: "a heading's keymap and component",
	unrecognized: "an HTML block's keymap and component",
	directiveLeaf: 'binds no toolbar command, as the literal line block',
	'latex/block':
		'drawn, its source shown on focus binds no toolbar command, as the literal line block'
};

it('asks every kind of editable text a selection can sit in', async () => {
	const asked = new Set<string>();
	for (const c of CASES) {
		const editor = mountCase(c, 'source');
		await editor.settle();
		asked.add(blockNodeAt(editor.instance.__test.getDocument(), c.blockPath ?? c.path)!.kind);
		await editor.destroy();
	}
	const editor = mountEditor({
		source: 'a\n',
		plugins: [...CASES.flatMap((c) => c.plugins ?? []), math]
	});
	await editor.settle();
	const editable = getAllRegisteredKinds().filter((kind) => {
		const descriptor = getBlockKindDescriptor(kind);
		return (
			descriptor.editable && !descriptor.isContainer && descriptor.blockFocus !== 'whole-block'
		);
	});
	expect(editable.filter((kind) => !asked.has(kind) && !(kind in NOT_ASKED))).toEqual([]);
});
