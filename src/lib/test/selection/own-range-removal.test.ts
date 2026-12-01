// @vitest-environment jsdom
// A finger's range inside one block removed by a cut, Backspace, Enter or Shift+Enter leaves the
// bytes the browser's own write leaves over the same range selected with a mouse.
// Miss-analysis: the finger's range was held to the browser's write for typed text only, so no row
// removed a setext title's whole text or a quote line's whole text through the core.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs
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
	typeGesture,
	type Editor
} from '#lib/test/range-laws/gestures.js';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

const at = (path: number[], from: number, to: number) => ({
	anchor: { path, offset: from },
	focus: { path, offset: to }
});

type Key = 'cut' | 'Backspace' | 'Enter' | 'Shift+Enter';

async function remove(editor: Editor, key: Key): Promise<void> {
	if (key === 'cut') await clipboardGesture(editor, 'cut', 'key');
	else if (key === 'Backspace') await deleteGesture(editor, 'Backspace');
	else {
		const el = document.activeElement as HTMLElement;
		await pressHardwareKey(el, { key: 'Enter', shiftKey: key === 'Shift+Enter' });
		await editor.settle();
	}
}

/** A source, the finger's range, and the bytes each key leaves, as Chromium's own write leaves
 *  them over a mouse's range in both modes. */
const ROWS: [string, string, ReturnType<typeof at>, Record<Key, string>][] = [
	[
		'a setext title’s whole text',
		'heading\n====\n\nnext\n',
		at([0], 0, 7),
		{ cut: '\nnext\n', Backspace: '\nnext\n', Enter: '\n\nnext\n', 'Shift+Enter': '\nnext\n' }
	],
	[
		'a dash-underlined title’s whole text',
		'heading\n---\n\nnext\n',
		at([0], 0, 7),
		{ cut: '\nnext\n', Backspace: '\nnext\n', Enter: '\n\nnext\n', 'Shift+Enter': '\nnext\n' }
	],
	[
		'a quoted paragraph’s whole text',
		'> quoted\n\nnext\n',
		at([0, 0], 0, 6),
		{
			cut: '>\n\nnext\n',
			Backspace: '>\n\nnext\n',
			Enter: '>\n>\n\nnext\n',
			'Shift+Enter': '>\n\nnext\n'
		}
	],
	[
		'a quoted paragraph’s last line',
		'> a\n> b\n\nnext\n',
		at([0, 0], 2, 3),
		{
			cut: '> a\n>\n\nnext\n',
			Backspace: '> a\n>\n\nnext\n',
			Enter: '> a\n>\n>\n\nnext\n',
			'Shift+Enter': '> a\n>\n\nnext\n'
		}
	]
];

describe('a finger’s range inside one block removes as the browser’s write does', () => {
	for (const [name, source, range, left] of ROWS)
		for (const mode of ['source', 'live'] as const)
			for (const key of Object.keys(left) as Key[])
				it(`${name}, ${key}, ${mode}`, async () => {
					const editor = mountCase(source, mode);
					await editor.settle();
					expect(await placeOwnedRange(editor, range)).toBe(true);
					await remove(editor, key);
					expect(editor.source()).toBe(left[key]);
				});

	// The letter lands in the paragraph the emptied title left, never on the underline's line.
	for (const mode of ['source', 'live'] as const)
		it(`a letter after cutting a setext title’s whole text, ${mode}`, async () => {
			const editor = mountCase('heading\n====\n\nnext\n', mode);
			await editor.settle();
			expect(await placeOwnedRange(editor, at([0], 0, 7))).toBe(true);
			await remove(editor, 'cut');
			await typeGesture(editor, { text: 'x', route: 'hardware key' });
			expect(editor.source()).toBe('x\n\nnext\n');
		});
});
