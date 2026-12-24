// @vitest-environment jsdom
// Miss-analysis: the gestures sent a key's cut or paste in the same breath as its keydown, which no
// browser does, and a forced flush in every settle happened to run the keydown's late read first.
// A key's default action (its cut, its paste, its `beforeinput`, an insert) reaches the editor only
// after every microtask the event before it queued, on every gesture route.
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
import { insertBy, softBackspace } from '#lib/test/harness/insertion-routes.js';
import { drainDevWarns, takeDevWarns } from '#lib/test/support/warn-gate.js';
import {
	clipboardGesture,
	deleteGesture,
	mountMarked,
	pasteGesture,
	shiftPaste,
	typeGesture,
	type Editor
} from './gestures';

let watching: AbortController;
beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
	watching = new AbortController();
});
afterEach(() => {
	watching.abort();
	return destroyMountedEditors();
});

const focused = () => document.activeElement as HTMLElement;

/** The default-action events that arrived while a microtask queued by the event before them was
 *  still due. */
function earlyDefaultActions(): string[] {
	let due = 0;
	const early: string[] = [];
	const options = { capture: true, signal: watching.signal };
	for (const type of ['beforeinput', 'input', 'cut', 'copy', 'paste'])
		document.addEventListener(type, (e) => due > 0 && early.push(e.type), options);
	const queue = () => {
		due++;
		void Promise.resolve().then(() => due--);
	};
	// After the check above, so a `beforeinput` is checked against the keydown before it.
	for (const type of ['keydown', 'beforeinput']) document.addEventListener(type, queue, options);
	return early;
}

const RANGE = 'alpha ⟦beta\n\ngam⟧ma\n';
const CARET = 'alpha‸\n';

const ROUTES: [string, string, (editor: Editor) => Promise<unknown>][] = [
	['Ctrl+X', RANGE, (e) => clipboardGesture(e, 'cut', 'key')],
	['Ctrl+X aimed at the body', RANGE, (e) => clipboardGesture(e, 'cut', 'key at body')],
	['Ctrl+C', RANGE, (e) => clipboardGesture(e, 'copy', 'key')],
	['Ctrl+V', RANGE, (e) => pasteGesture(e, { 'text/plain': 'Q' }, 'key')],
	['Ctrl+Shift+V', RANGE, (e) => shiftPaste(e, 'Q')],
	['a hardware letter', CARET, (e) => typeGesture(e, { text: 'Q', route: 'hardware key' })],
	['a hardware Backspace', CARET, (e) => deleteGesture(e, 'Backspace')],
	['a soft key', CARET, () => insertBy('soft key', focused(), 'Q')],
	[
		'a soft key after an unnamed keydown',
		CARET,
		() => insertBy('soft key after an unnamed keydown', focused(), 'Q')
	],
	['an autocorrect replacement', CARET, () => insertBy('replacement', focused(), 'Q')],
	['a soft Backspace', CARET, () => softBackspace(focused())]
];

describe('a key’s default action waits for the microtasks its event queued', () => {
	it.each(ROUTES)('%s', async (_, marked, route) => {
		const editor = await mountMarked(marked, 'source');
		const early = earlyDefaultActions();
		await route(editor);
		expect(early).toEqual([]);
	});
});

// The caret's block is the divider the range takes, so the cut unmounts the keydown's own block.
const TAKES_THE_CARET_BLOCK = ':::note\nfirst\n⟦***\n\npa⟧ra\n:::\n';

describe('a key over a range taking the caret’s block warns nothing', () => {
	const keys: [string, (editor: Editor) => Promise<unknown>][] = [
		['Ctrl+X', (editor) => clipboardGesture(editor, 'cut', 'key')],
		['Ctrl+V', (editor) => pasteGesture(editor, { 'text/plain': 'Q' }, 'key')]
	];
	for (const mode of ['source', 'live'] as PresentationMode[]) {
		it.each(keys)(`%s, ${mode}`, async (_, press) => {
			const editor = await mountMarked(TAKES_THE_CARET_BLOCK, mode);
			drainDevWarns();
			await press(editor);
			expect(editor.source()).not.toBe(TAKES_THE_CARET_BLOCK.replace(/[⟦⟧]/g, ''));
			expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
		});
	}
});
