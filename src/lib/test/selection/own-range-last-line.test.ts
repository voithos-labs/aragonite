// @vitest-environment jsdom
// A finger's range that empties a block's last line under its text leaves what the same range
// selected with a mouse leaves: the bytes, the caret on that emptied line, and a letter typed next.
// Miss-analysis: the finger's rows compared bytes alone, and a splice's bytes equal the block's own
// write here, so no row typed after the removal and the letter's paragraph went unseen.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Document } from '#lib/core/nodes.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { deleteBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import {
	clipboardGesture,
	mountCase,
	placeOwnedRange,
	placeRange,
	typeGesture,
	type Editor
} from '#lib/test/range-laws/gestures.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

/** A source and the word on its own last line of a block, which the range takes. */
const ROWS: [string, string][] = [
	['a\nb\n\nnext\n', 'b'],
	['a\nb', 'b'],
	['a\nb\n# h\n', 'b'],
	['a\nb\n\n\nnext\n', 'b'],
	['one\ntwo\n====\n\nnext\n', 'two'],
	['a\r\nb\r\n\r\nnext\r\n', 'b'],
	['> a\n> b\n\nnext\n', 'b'],
	['> a\n> b\n>\n> c\n', 'b'],
	['> a\r\n> b\r\n\r\nnext\r\n', 'b'],
	['- one\n  two\n- three\n', 'two'],
	['- a\n  b\n\n- c\n', 'b'],
	['> - one\n>   two\n> - three\n', 'two'],
	[':::note\na\nb\n:::\n\nnext\n', 'b'],
	[':::note Title\na\nb\n\nc\n:::\n', 'b'],
	['see[^1]\n\n[^1]: a\n    b\n\npara\n', 'b'],
	['> [!NOTE]\n> a\n> b\n>\n> c\n', 'b'],
	['- [ ] a\n  b\n- [ ] c\n', 'b'],
	['1. a\n   b\n\n2. c\n', 'b'],
	// Miss-analysis: every container row spelled its markers on the last line, so none had the core
	// answer a lazy line left with no marker, where the block's write spells one.
	['> a\nb\n\nnext\n', 'b'],
	['- one\ntwo\n\nnext\n', 'two'],
	['> - one\n> two\n\nnext\n', 'two'],
	['1. one\n  two\n\nnext\n', 'two'],
	['> a\r\nb\r\n\r\nnext\r\n', 'b'],
	['> [!NOTE]\n> a\nb\n\nnext\n', 'b'],
	// Miss-analysis: the one open-end row was a paragraph, so no row had the open end take the
	// break off a container's emptied line, which the block's own write keeps.
	['- one\n  two', 'two'],
	['> a\n> b', 'b'],
	['1. a\n   b', 'b'],
	['- [ ] a\n  b', 'b'],
	['> [!NOTE]\n> a\n> b', 'b'],
	['see[^1]\n\n[^1]: a\n    b', 'b'],
	['> - one\n>   two', 'two'],
	['- one\r\n  two', 'two']
];

type Key = 'cut' | 'Backspace' | 'Delete' | 'Enter' | 'Shift+Enter';
const KEYS: Key[] = ['cut', 'Backspace', 'Delete', 'Enter', 'Shift+Enter'];

/** The text block with `word` on a line of its own, deepest first. */
function lastLineOf(doc: Pick<Document, 'children'>, word: string, at: number[] = []): number[] {
	for (const [i, child] of doc.children.entries()) {
		const path = [...at, i];
		if (child.children?.length) {
			const found = lastLineOf(child as Pick<Document, 'children'>, word, path);
			if (found.length) return found;
		} else if (new RegExp(`(^|\\n)${word}(\\r?\\n|$)`).test(child.raw)) return path;
	}
	return [];
}

/** The range over `word`, removed by `key`; then the caret and a letter. A mouse's range takes
 *  the browser's own removal, which a cut of it makes too. */
async function removed(
	source: string,
	word: string,
	mode: 'source' | 'live',
	key: Key,
	own: boolean
) {
	const editor = mountCase(source, mode);
	await editor.settle();
	const path = lastLineOf(editor.instance.__test.getDocument(), word);
	const from = blockNodeAt(editor.instance.__test.getDocument(), path)!.raw.lastIndexOf(word);
	const range = { anchor: { path, offset: from }, focus: { path, offset: from + word.length } };
	expect(await (own ? placeOwnedRange(editor, range) : placeRange(editor, range))).toBe(true);
	await press(editor, own || key !== 'cut' ? key : 'Backspace', own);
	const left = { source: editor.source(), caret: editor.instance.__test.getPathSelection() };
	await typeGesture(editor, { text: 'x', route: 'hardware key' });
	const typed = editor.source();
	await destroyMountedEditors();
	return { ...left, typed };
}

async function press(editor: Editor, key: Key, own: boolean): Promise<void> {
	const el = document.activeElement as HTMLElement;
	if (key === 'cut') await clipboardGesture(editor, 'cut', 'key');
	else if ((key === 'Backspace' || key === 'Delete') && !own) await deleteBy(el, key);
	else
		await pressHardwareKey(el, {
			key: key === 'Shift+Enter' ? 'Enter' : key,
			shiftKey: key === 'Shift+Enter'
		});
	await editor.settle();
}

const mice = new Map<string, Awaited<ReturnType<typeof removed>>>();

/** The mouse's side, once per row, mode and key: its cut removes as its Backspace does. */
async function mouseSide(source: string, word: string, mode: 'source' | 'live', key: Key) {
	const pressed = key === 'cut' ? 'Backspace' : key;
	const memo = `${source}|${mode}|${pressed}`;
	if (!mice.has(memo)) mice.set(memo, await removed(source, word, mode, pressed, false));
	return mice.get(memo)!;
}

describe('a finger’s range that empties a block’s last line leaves what a mouse’s range does', () => {
	for (const [source, word] of ROWS)
		for (const mode of ['source', 'live'] as const)
			for (const key of KEYS)
				it(`${JSON.stringify(source)}, ${key}, ${mode}`, async () => {
					const mouse = await mouseSide(source, word, mode, key);
					expect(await removed(source, word, mode, key, true)).toEqual(mouse);
				});
});
