// Mounts a document with a range marked `⟦…⟧`, runs one gesture over it, types `x`, and returns the
// bytes: the shared step of the suites over ranges that start on a block with no text.
import { expect } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { pointAtByte } from '#lib/selection/range-bytes.js';
import type { SelectionPoint } from '#lib/selection/primitives.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import {
	clipboardGesture,
	mountCase,
	pasteGesture,
	placeRange,
	typeGesture,
	type Editor
} from '../range-laws/gestures';

export type Gesture = 'type' | 'paste' | 'Enter' | 'Shift+Enter' | 'Backspace' | 'Delete' | 'cut';
export const GESTURES: Gesture[] = [
	'type',
	'paste',
	'Enter',
	'Shift+Enter',
	'Backspace',
	'Delete',
	'cut'
];

/** The bytes once `gesture` ran over the marked range and `x` was typed; `table` is the depth of a
 *  table the range starts on, whose endpoint names its first cell. */
export async function lettered(
	marked: string,
	mode: PresentationMode,
	gesture: Gesture,
	table?: number
) {
	const source = marked.replace(/[⟦⟧]/g, '');
	const editor: Editor = mountCase(source, mode);
	await editor.settle();
	const doc = editor.instance.__test.getDocument();
	const [from, to] = [marked.indexOf('⟦'), marked.indexOf('⟧') - 1];
	const start = pointAtByte(measured(doc), from)!;
	const anchor: SelectionPoint = table
		? { path: start.path.slice(0, table), offset: 0, cellCoordinate: true }
		: start;
	expect(await placeRange(editor, { anchor, focus: pointAtByte(measured(doc), to)! })).toBe(true);
	const key = async (init: KeyboardEventInit) => {
		await pressHardwareKey(document.activeElement as HTMLElement, init);
		await editor.settle();
	};
	if (gesture === 'type') await typeGesture(editor, { text: 'Q', route: 'hardware key' });
	else if (gesture === 'paste') await pasteGesture(editor, { 'text/plain': 'Q' }, 'key');
	else if (gesture === 'cut') await clipboardGesture(editor, 'cut', 'key');
	else if (gesture === 'Shift+Enter') await key({ key: 'Enter', shiftKey: true });
	else await key({ key: gesture });
	await key({ key: 'x' });
	return editor.source();
}
