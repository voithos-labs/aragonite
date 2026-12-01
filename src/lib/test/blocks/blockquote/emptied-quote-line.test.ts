// @vitest-environment jsdom
// A quote line emptied of its text ends at its `>` by every route that empties it: a key taking the
// last letter, a mouse range's Backspace, Delete or cut, and a finger's range, in both modes.
// Miss-analysis: each route's rows pinned its own bytes, and no row put the routes side by side, so
// the container writer's `> ` and the range core's `>` disagreed with every suite green.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import {
	clipboardGesture,
	deleteGesture,
	mountCase,
	placeOwnedRange,
	placeRange,
	type Editor
} from '#lib/test/range-laws/gestures.js';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

/** A quote's shape, the path of the text block it empties, that text's offsets, and the bytes. */
const SHAPES: [string, string, number[], number, number, string][] = [
	['a quote', '> abc\n\nnext\n', [0, 0], 0, 3, '>\n\nnext\n'],
	['an alert', '> [!NOTE]\n> abc\n', [0, 0], 0, 3, '> [!NOTE]\n>\n'],
	['a quote in a quote', '> > abc\n\nnext\n', [0, 0, 0], 0, 3, '> >\n\nnext\n'],
	['a quote flush under a paragraph', 'a\n> abc\n', [1, 0], 0, 3, 'a\n>\n']
];

type Route = (editor: Editor, path: number[], from: number, to: number) => Promise<void>;

const keys = (key: 'Backspace' | 'Delete'): Route => {
	return async (editor, path, from, to) => {
		placeCaret(surfaceAt(editor, path), key === 'Backspace' ? to : from);
		await editor.settle();
		for (let i = from; i < to; i++) {
			await pressHardwareKey(document.activeElement as HTMLElement, { key });
			await editor.settle();
		}
	};
};

const ranged = (place: typeof placeRange, remove: (editor: Editor) => Promise<unknown>): Route => {
	return async (editor, path, from, to) => {
		const range = { anchor: { path, offset: from }, focus: { path, offset: to } };
		expect(await place(editor, range)).toBe(true);
		await remove(editor);
	};
};

const BOTH = ['source', 'live'] as const;

// In source mode a mouse range's Backspace and Delete are the browser's own write, which jsdom
// doesn't make; the e2e row `emptied-item-bytes.spec.ts` holds them there.
const ROUTES: [string, Route, readonly ('source' | 'live')[]][] = [
	['Backspace letter by letter', keys('Backspace'), BOTH],
	['Delete letter by letter', keys('Delete'), BOTH],
	['a mouse range, Backspace', ranged(placeRange, (e) => deleteGesture(e, 'Backspace')), ['live']],
	['a mouse range, Delete', ranged(placeRange, (e) => deleteGesture(e, 'Delete')), ['live']],
	['a mouse range, cut', ranged(placeRange, (e) => clipboardGesture(e, 'cut', 'key')), BOTH],
	[
		"a finger's range, Backspace",
		ranged(placeOwnedRange, (e) => deleteGesture(e, 'Backspace')),
		BOTH
	],
	["a finger's range, cut", ranged(placeOwnedRange, (e) => clipboardGesture(e, 'cut', 'key')), BOTH]
];

describe('an emptied quote line ends at its `>` by every route', () => {
	for (const [shape, source, path, from, to, left] of SHAPES)
		for (const [route, empty, modes] of ROUTES)
			for (const mode of modes)
				it(`${shape}, ${route}, ${mode}`, async () => {
					const editor = mountCase(source, mode);
					await editor.settle();
					await empty(editor, path, from, to);
					expect(editor.source()).toBe(left);
				});
});
