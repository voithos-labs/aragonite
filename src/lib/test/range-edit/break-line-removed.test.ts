// @vitest-environment jsdom
// A range that starts on the line after a hard break and takes that line's text leaves the break
// open with the caret on its line, whatever route removed it: the bytes drop the break, and the next
// letter writes it back, as the same removal over the browser's range in one block does.
// Miss-analysis: every reopen row emptied the line through the block's own write, so no row took it
// through the range core, whose landings (a finger's range, a range across blocks) never reopened it.

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { insertBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import {
	clipboardGesture,
	mountCase,
	pasteGesture,
	placeOwnedRange,
	runHistory,
	type Editor
} from '#lib/test/range-laws/gestures.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import type { EditorSelection } from '#lib/selection/primitives.js';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

const focused = () => (document.activeElement as HTMLElement | null) ?? document.body;
const at = (path: number[], offset: number) => ({ path, offset });

interface Shape {
	name: string;
	source: string;
	range: EditorSelection;
	/** The bytes once the line's text is gone: the break dropped. */
	removed: string;
	/** The bytes once a letter follows, `breaks` hard breaks above it, or once `paragraphs` do. */
	typed(breaks: number, paragraphs?: string[]): string;
}

const lines =
	(head: string, prefix: string, end: string, tail = end) =>
	(breaks: number, paragraphs = ['x']) =>
		`${head}${`\\${end}${prefix}`.repeat(breaks)}${paragraphs.join(`${end}${prefix.trimEnd()}${end}${prefix}`)}${tail}`;

const SHAPES: Shape[] = [
	{
		name: 'a finger’s range in one block',
		source: 'ab\\\ncd\n',
		range: { anchor: at([0], 4), focus: at([0], 6) },
		removed: 'ab\n',
		typed: lines('ab', '', '\n')
	},
	{
		name: 'a finger’s range in a list item',
		source: '- ab\\\n  cd\n- ef\n',
		range: { anchor: at([0, 0, 0], 4), focus: at([0, 0, 0], 6) },
		removed: '- ab\n- ef\n',
		typed: lines('- ab', '  ', '\n', '\n- ef\n')
	},
	{
		name: 'a finger’s range in a quote',
		source: '> ab\\\n> cd\n\nzz\n',
		range: { anchor: at([0, 0], 4), focus: at([0, 0], 6) },
		removed: '> ab\n\nzz\n',
		typed: lines('> ab', '> ', '\n', '\n\nzz\n')
	},
	{
		name: 'a finger’s range in one block, CRLF',
		source: 'ab\\\r\ncd\r\n\r\nzz\r\n',
		range: { anchor: at([0], 5), focus: at([0], 7) },
		removed: 'ab\r\n\r\nzz\r\n',
		typed: lines('ab', '', '\r\n', '\r\n\r\nzz\r\n')
	},
	{
		name: 'a finger’s range in one block at an open end',
		source: 'zz\n\nab\\\ncd',
		range: { anchor: at([1], 4), focus: at([1], 6) },
		removed: 'zz\n\nab',
		typed: lines('zz\n\nab', '', '\n', '')
	},
	{
		name: 'a finger’s range over the line and the next',
		source: 'ab\\\ncd\nef\n\nzz\n',
		range: { anchor: at([0], 4), focus: at([0], 9) },
		removed: 'ab\n\nzz\n',
		typed: lines('ab', '', '\n', '\n\nzz\n')
	},
	{
		name: 'a range across blocks to a rule',
		source: 'ab\\\ncd\n\n---\n',
		range: { anchor: at([0], 4), focus: at([1], 3) },
		removed: 'ab\n',
		typed: lines('ab', '', '\n')
	},
	{
		name: 'a range across blocks into a code block',
		source: 'ab\\\ncd\n\n```\nq\n```\n',
		range: { anchor: at([0], 4), focus: at([1], 5) },
		removed: 'ab\n\n```\n\n```\n',
		typed: lines('ab', '', '\n', '\n\n```\n\n```\n')
	},
	{
		name: 'a range across blocks',
		source: 'ab\\\ncd\n\nef\n',
		range: { anchor: at([0], 4), focus: at([1], 2) },
		removed: 'ab\n',
		typed: lines('ab', '', '\n')
	},
	{
		name: 'a range across blocks under a bold line',
		source: '**ab**\\\ncd\n\nef\n',
		range: { anchor: at([0], 8), focus: at([1], 2) },
		removed: '**ab**\n',
		typed: lines('**ab**', '', '\n')
	},
	{
		name: 'a range across blocks, CRLF',
		source: 'ab\\\r\ncd\r\n\r\nef\r\n',
		range: { anchor: at([0], 5), focus: at([1], 2) },
		removed: 'ab\r\n',
		typed: lines('ab', '', '\r\n')
	},
	{
		name: 'a range across blocks to an open end',
		source: 'ab\\\ncd\n\nef',
		range: { anchor: at([0], 4), focus: at([1], 2) },
		removed: 'ab',
		typed: lines('ab', '', '\n', '')
	},
	{
		name: 'a range across list items',
		source: '- ab\\\n  cd\n- ef\n',
		range: { anchor: at([0, 0, 0], 4), focus: at([0, 1, 0], 2) },
		removed: '- ab\n',
		typed: lines('- ab', '  ', '\n')
	},
	{
		name: 'a range across a quote’s paragraphs',
		source: '> ab\\\n> cd\n>\n> ef\n',
		range: { anchor: at([0, 0], 4), focus: at([0, 1], 2) },
		removed: '> ab\n',
		typed: lines('> ab', '> ', '\n')
	}
];

type Removal = [name: string, run: (editor: Editor) => Promise<unknown>, breaks: number];
const REMOVALS: Removal[] = [
	['Backspace', () => pressHardwareKey(focused(), { key: 'Backspace' }), 1],
	['Delete', () => pressHardwareKey(focused(), { key: 'Delete' }), 1],
	['a cut', (editor) => clipboardGesture(editor, 'cut', 'key'), 1],
	// The removal reopens the line, then Shift+Enter opens one more under it.
	['Shift+Enter', () => pressHardwareKey(focused(), { key: 'Enter', shiftKey: true }), 2]
];

type Insertion = [name: string, run: (editor: Editor) => Promise<unknown>];
const INSERTIONS: Insertion[] = [
	['a typed letter', () => insertBy('hardware key', focused(), 'x')],
	['a soft keyboard’s letter', () => insertBy('soft key', focused(), 'x')],
	['a paste', (editor) => pasteGesture(editor, { 'text/plain': 'x' }, 'key')]
];

const MODES: PresentationMode[] = ['source', 'live'];

async function mounted(shape: Shape, mode: PresentationMode): Promise<Editor> {
	const editor = mountCase(shape.source, mode);
	await editor.settle();
	expect(await placeOwnedRange(editor, shape.range)).toBe(true);
	return editor;
}

describe('the line after a hard break, its text removed over a range', () => {
	for (const shape of SHAPES)
		for (const mode of MODES)
			for (const [name, run, breaks] of REMOVALS) {
				it(`${shape.name}, ${name}, ${mode}: the line stays open for the next letter`, async () => {
					const editor = await mounted(shape, mode);
					await run(editor);
					await editor.settle();
					expect(editor.source()).toBe(shape.removed);
					await insertBy('hardware key', focused(), 'x');
					await editor.settle();
					expect(editor.source()).toBe(shape.typed(breaks));
				});
			}

	// A file's open end opens a paragraph for text over the range, break or not: its own shape.
	for (const shape of SHAPES.filter(({ source }) => source.endsWith('\n')))
		for (const mode of MODES)
			for (const [name, run] of INSERTIONS) {
				it(`${shape.name}, ${name}, ${mode}: the text lands under the break`, async () => {
					const editor = await mounted(shape, mode);
					await run(editor);
					await editor.settle();
					expect(editor.source()).toBe(shape.typed(1));
				});
			}

	// Miss-analysis: the text rows pasted one line, which the core writes into the block; a clipboard
	// of paragraphs cuts the block for them, a write no row reached.
	for (const shape of SHAPES.filter(({ source }) => source.endsWith('\n')))
		for (const mode of MODES)
			it(`${shape.name}, a paste of paragraphs, ${mode}: the first lands under the break`, async () => {
				const editor = await mounted(shape, mode);
				await pasteGesture(editor, { 'text/plain': 'x\n\ny' }, 'key');
				expect(editor.source()).toBe(shape.typed(1, ['x', 'y']));
			});

	// A leading line ending in an item is Enter, which ends the line; the text then lands elsewhere.
	it('a range across list items, a paste led by a line ending: no break at the text', async () => {
		const items = SHAPES.find(({ name }) => name === 'a range across list items')!;
		const editor = await mounted(items, 'source');
		await pasteGesture(editor, { 'text/plain': '\nx' }, 'key');
		expect(editor.source()).toBe('- ab\n- x\n');
	});

	for (const mode of MODES)
		it(`a range across blocks, Backspace, ${mode}: one undo puts the line back`, async () => {
			const across = SHAPES.find(({ name }) => name === 'a range across blocks')!;
			const editor = await mounted(across, mode);
			await pressHardwareKey(focused(), { key: 'Backspace' });
			await editor.settle();
			await runHistory(editor, 'undo');
			expect(editor.source()).toBe(across.source);
		});
});
