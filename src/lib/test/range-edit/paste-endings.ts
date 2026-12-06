// The runner the "a pasted line ending is Enter there" suites share: a key paste at `‸` (or over
// `⟦…⟧`), then Enter presses, then a typed letter, read back as bytes and caret.
import { afterEach, beforeAll, beforeEach, expect } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { describeConvergence } from '#lib/test/harness/parse-converged.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { mountMarked, pasteGesture } from '../range-laws/gestures';

/** The layout stubs and clipboard a suite's editors need, and their teardown. */
export function useClipboardEditors(): void {
	beforeAll(installLayoutStubs);
	beforeEach(() => {
		installClipboardEvents();
		installSystemClipboard();
	});
	afterEach(destroyMountedEditors);
}

/** What a key paste of `clip` leaves (none for an empty one), then `enters` presses of Enter, then
 *  a typed `Z`; no dev check may fire, and `converges` asks that a fresh read of the bytes before
 *  the letter gives the same tree. */
export async function pasted(
	marked: string,
	mode: PresentationMode,
	clip: string,
	enters = 0,
	{ converges = false } = {}
) {
	const editor = await mountMarked(marked, mode);
	const key = async (key: string) => {
		await pressHardwareKey(document.activeElement as HTMLElement, { key });
		await editor.settle();
	};
	if (clip !== '') await pasteGesture(editor, { 'text/plain': clip }, 'key');
	await editor.settle();
	for (let i = 0; i < enters; i++) await key('Enter');
	const after = {
		source: editor.source(),
		caret: JSON.stringify(editor.instance.__test.getPathSelection()?.focus)
	};
	if (converges) {
		const { getDocument, getGrammar } = editor.instance.__test;
		expect(describeConvergence(getDocument(), getGrammar())).toBeNull();
	}
	await key('Z');
	const typed = editor.source();
	expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
	await destroyMountedEditors();
	return { after, typed };
}
