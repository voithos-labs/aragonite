// @vitest-environment jsdom
// An empty heading that a paste or Enter puts in the caret's block stays when the caret lands in
// another: only a heading the caret stood in turns into a paragraph as the caret leaves it.
// Miss-analysis: every blur row typed or loaded its empty heading and then left it, so none asked what
// becomes of one a write put under the caret on its way elsewhere.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { insertBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { mountMarked, pasteGesture, placeRange } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

const focused = () => document.activeElement as HTMLElement;

/** `clip` pasted at `‸`, or over `⟦⟧`, then `Z` typed where the caret landed. */
async function pasted(
	marked: string,
	mode: PresentationMode,
	clip: string,
	route: 'key' | 'insertMarkdown' = 'key'
) {
	const editor = await mountMarked(marked, mode);
	await pasteGesture(editor, { 'text/plain': clip }, route);
	await editor.settle();
	const left = editor.source();
	await pressHardwareKey(focused(), { key: 'Z' });
	await editor.settle();
	return { left, typed: editor.source() };
}

const ROWS: [name: string, marked: string, clip: string, left: string][] = [
	['above a paragraph', 'one\n\n‸two\n', '#\n\nx', 'one\n\n#\n\nx‸two\n'],
	['cut and pasted back in place', '‸two\n', '#\n\n', '#\n\n‸two\n'],
	['with a space after it', 'one\n\n‸two\n', '# \n\nx', 'one\n\n# \n\nx‸two\n'],
	['of level two', '‸two\n', '##\n\nx', '##\n\nx‸two\n'],
	['with a closing run', '‸two\n', '# #\n\nx', '# #\n\nx‸two\n'],
	['twice', '‸two\n', '#\n\n#\n\nx', '#\n\n#\n\nx‸two\n'],
	['on an empty line', 'one\n\n‸\n\ntwo\n', '#\n\nx', 'one\n\n#\n\nx‸\n\n\ntwo\n'],
	['over a word', '⟦two⟧ three\n', '#\n\nx', '#\n\nx‸ three\n'],
	['in an item', '- ‸two\n', '#\n\nx', '- #\n\n  x‸two\n'],
	['in a quote', '> ‸two\n', '#\n\nx', '> #\n>\n> x‸two\n'],
	['with CRLF', 'one\r\n\r\n‸two\r\n', '#\r\n\r\nx', 'one\r\n\r\n#\r\n\r\nx‸two\r\n']
];

describe.each(['source', 'live'] as const)('a pasted empty heading, %s mode', (mode) => {
	it.each(ROWS)('stays %s', async (_name, marked, clip, left) => {
		expect(await pasted(marked, mode, clip)).toEqual({
			left: left.replace('‸', ''),
			typed: left.replace('‸', 'Z')
		});
	});

	it('stays through insertMarkdown', async () => {
		const { left } = await pasted('one\n\n‸two\n', mode, '#\n\nx', 'insertMarkdown');
		expect(left).toBe('one\n\n#\n\nxtwo\n');
	});

	it('comes back above the heading it was cut from', async () => {
		const editor = await mountMarked('‸# two\n', mode);
		await pasteGesture(editor, { 'text/plain': '#\n\n' }, 'key');
		await editor.settle();
		expect(editor.source()).toBe('#\n\n# two\n');
	});

	it('goes once the caret has been in it and leaves', async () => {
		const editor = await mountMarked('one\n\n‸two\n', mode);
		await pasteGesture(editor, { 'text/plain': '#\n\nx' }, 'key');
		await editor.settle();
		for (const path of [[1], [0]]) {
			await placeRange(editor, { anchor: { path, offset: 1 }, focus: { path, offset: 1 } });
			await editor.settle();
		}
		expect(editor.source()).toBe('one\n\n\nxtwo\n');
	});

	it('goes as the caret leaves the one it was pasted into', async () => {
		const editor = await mountMarked('one\n\n‸\n', mode);
		await pasteGesture(editor, { 'text/plain': '#' }, 'key');
		await editor.settle();
		expect(editor.source()).toBe('one\n\n#\n');
		await placeRange(editor, {
			anchor: { path: [0], offset: 1 },
			focus: { path: [0], offset: 1 }
		});
		await editor.settle();
		expect(editor.source()).toBe('one\n\n\n');
	});
});

/** A `#` typed in front of text, which Enter after it makes a heading of its own. */
const CUT: [name: string, marked: string, left: string][] = [
	['a paragraph', '#‸two\n', '#\ntwo\n'],
	['an item', '- one\n- ##‸a\n', '- one\n- ##\n- a\n'],
	['a quote', '> #‸two\n', '> #\n> two\n']
];

describe.each(['source', 'live'] as const)('a `#` Enter cuts from its text, %s mode', (mode) => {
	it.each(CUT)('stays in %s', async (_name, marked, left) => {
		const editor = await mountMarked(marked, mode);
		await pressHardwareKey(focused(), { key: 'Enter' });
		await editor.settle();
		expect(editor.source()).toBe(left);
	});
});

describe.each(['source', 'live'] as const)('an empty heading the caret leaves, %s mode', (mode) => {
	/** The bytes once the caret goes to the first block. */
	async function left(editor: Awaited<ReturnType<typeof mountMarked>>) {
		await placeRange(editor, {
			anchor: { path: [0], offset: 0 },
			focus: { path: [0], offset: 0 }
		});
		await editor.settle();
		return editor.source();
	}

	it('turns into a paragraph where its text was deleted', async () => {
		const editor = await mountMarked('one\n\n# a‸\n\ntwo\n', mode);
		await insertBy('hardware key', focused(), 'b');
		await pressHardwareKey(focused(), { key: 'Backspace' });
		await pressHardwareKey(focused(), { key: 'Backspace' });
		await editor.settle();
		expect(await left(editor)).not.toContain('#');
	});

	it('turns into a paragraph where it was typed', async () => {
		const editor = await mountMarked('one\n\n‸\n\ntwo\n', mode);
		await insertBy('hardware key', focused(), '#');
		await editor.settle();
		expect(editor.source()).toContain('#');
		expect(await left(editor)).not.toContain('#');
	});

	it.each([
		['above a paragraph', 'one\n\n#‸\n\ntwo\n'],
		['on a last line with no line ending', 'one\n\n#‸']
	])('turns into a paragraph as Enter leaves it %s', async (_name, marked) => {
		const editor = await mountMarked(marked, mode);
		await pressHardwareKey(focused(), { key: 'Enter' });
		await editor.settle();
		expect(editor.source()).not.toContain('#');
	});
});
