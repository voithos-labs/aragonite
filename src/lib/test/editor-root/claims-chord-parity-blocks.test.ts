// @vitest-environment jsdom
// Miss-analysis: `claimsChord` was a second computation (every kind's keymap at once) that no test
// held against what the keydown handlers do where the caret is, so a table chord was claimed in prose.
import { beforeAll, expect, it } from 'vitest';
import { command, container, definePlugin, lineBlock, type Block } from '#lib/plugin.js';
import { registerBuiltInDescriptors } from '#lib/schema/built-in-descriptors.js';
import {
	installLayoutStubs,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { cellAt } from '../blocks/table/mount-table';
import { describeParity, probe, type ClaimContext } from './claims-parity';

beforeAll(installLayoutStubs);
registerBuiltInDescriptors();

// A caret mid-text everywhere: at an edge the arrow and delete keys leave the block instead.
const DOC = [
	'para text here',
	'# heading text',
	'> - item one text\n>   - [ ] nested item text',
	'| A | B | C |\n| --- | --- | --- |\n| 1 | middle | 3 |\n| 4 | 5 | 6 |',
	'```\ncode text here\n```',
	'---',
	'last para here'
].join('\n\n');

const caretAt =
	(path: number[], offset: number): ClaimContext['enter'] =>
	async (editor) => {
		const el = surfaceAt(editor, path);
		placeCaret(el, offset);
		return el;
	};

const CONTEXTS: ClaimContext[] = [
	{
		name: 'paragraph',
		source: DOC,
		focus: { at: 'leaf', path: [0] },
		enter: caretAt([0], 5)
	},
	{
		name: 'paragraph, caret at its start',
		source: DOC,
		only: [
			'Backspace',
			'Alt+Backspace',
			'Alt+Shift+Backspace',
			'Mod+Backspace',
			'Mod+Shift+Backspace',
			'Mod+Alt+Backspace',
			'Mod+Alt+Shift+Backspace',
			'Shift+Backspace',
			'ArrowLeft',
			'Shift+ArrowLeft',
			'ArrowUp',
			'Shift+ArrowUp',
			'Mod+ArrowUp',
			'Mod+Shift+ArrowUp',
			'Mod+B'
		],
		enter: caretAt([6], 0)
	},
	{ name: 'heading', source: DOC, enter: caretAt([1], 6) },
	{
		name: 'nested list item in a quote',
		source: DOC,
		focus: { at: 'leaf', path: [2, 0, 0, 1, 0, 0] },
		enter: caretAt([2, 0, 0, 1, 0, 0], 8)
	},
	{
		name: 'table cell',
		source: DOC,
		enter: async (editor) => {
			const cell = cellAt(editor, 1, 1, [3]);
			placeCaret(cell, 3);
			return cell;
		}
	},
	{ name: 'code block', source: DOC, enter: caretAt([4], 6) },
	{
		name: 'thematic break focused whole',
		source: DOC,
		focus: { at: 'whole-block', path: [5] },
		enter: async (editor) => {
			editor.instance.__test.getBlockComponent([5])!.focus?.(0);
			await editor.settle();
			return document.activeElement as HTMLElement;
		}
	},
	{
		name: 'paragraph, tableCell-scoped override',
		source: DOC,
		keybindings: [{ kind: 'tableCell', chord: 'Mod+Shift+J', command: 'table.insertRowBelow' }],
		pluginChords: ['Mod+Shift+J'],

		enter: caretAt([0], 5)
	},
	{
		name: 'paragraph, global disable',
		source: DOC,
		keybindings: [
			{ chord: 'Mod+B', command: null },
			{ chord: 'Mod+Z', command: null },
			{ chord: 'Mod+Shift+Z', command: null },
			{ chord: 'Mod+Y', command: null }
		],
		enter: caretAt([0], 5)
	}
];

describeParity(CONTEXTS);

// A block type's keys whose command's `when` refuses everywhere: claimed exactly where the keydown
// takes them, at a caret in the type's line, on the box focused whole, and in a box around a line.
const refuse = command<Block<never>>({
	id: 'refuse',
	title: 'Refuse',
	when: () => false,
	run: () => {}
});
const refusing = definePlugin({
	name: 'claims-refusing',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			lineBlock({
				name: 'pin',
				label: 'Pin',
				match: /^@@ (?<text>.*)$/,
				sample: '@@ x',
				insert: { none: 'a test block type' },
				chords: { 'Mod+Shift+K': refuse, Enter: refuse, 'Shift+Enter': refuse, 'Mod+B': refuse }
			}),
			lineBlock({
				name: 'stone',
				label: 'Stone',
				match: /^%%stone$/,
				sample: '%%stone',
				insert: { none: 'a test block type' },
				edit: 'box',
				draw: () => ({ dom: document.createElement('div') }),
				chords: { 'Mod+Shift+K': refuse }
			}),
			container({
				name: 'shelf',
				label: 'Shelf',
				sample: '%> x',
				insert: { none: 'a test block type' },
				lines: { shape: 'marked', first: '%> ', rest: '%> ', reads: /^%> ?/, lazy: false },
				chords: { 'Mod+Shift+K': refuse }
			})
		]
	})
});
const REFUSED = '@@ pin text\n\n%%stone\n\n%> shelf text\n';
const REFUSED_KEYS = ['Mod+Shift+K', 'Enter', 'Shift+Enter', 'Mod+B'];

// Miss-analysis: every context bound keys whose commands ran, so a key a `when` refused, which the
// keydown hands on, was never asked of `claimsChord`.
describeParity([
	{
		name: "a type's line, its keys refused",
		source: REFUSED,
		plugins: [refusing],
		only: REFUSED_KEYS,
		focus: { at: 'leaf', path: [0] },
		enter: caretAt([0], 5)
	},
	{
		name: "a type's box focused whole, its key refused",
		source: REFUSED,
		plugins: [refusing],
		only: REFUSED_KEYS,
		focus: { at: 'whole-block', path: [1] },
		enter: async (editor) => {
			editor.instance.__test.getBlockComponent([1])!.focus?.(0);
			await editor.settle();
			return document.activeElement as HTMLElement;
		}
	},
	{
		name: "a line in a type's box, the box's key refused",
		source: REFUSED,
		plugins: [refusing],
		only: REFUSED_KEYS,
		focus: { at: 'leaf', path: [2, 0] },
		enter: caretAt([2, 0], 3)
	}
]);

it('blocks the browser’s undo and redo in a paragraph with both unbound', async () => {
	const context = CONTEXTS.find((c) => c.name === 'paragraph, global disable')!;
	for (const chord of ['Mod+Z', 'Mod+Shift+Z', 'Mod+Y']) {
		const { claimed, prevented } = await probe(context, chord);
		expect([claimed, prevented], chord).toEqual([true, true]);
	}
});
