// @vitest-environment jsdom
// A range across blocks dragged from its paint: what the drag carries, and whether another editor's
// drop may take the range out of this one.
// Miss-analysis: new; the paint was never a drag source, and reading mode paints a range too.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { editorDragInFlight, noteEditorDrag } from '#lib/browser/clipboard.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import { StubDataTransfer } from '#lib/test/harness/clipboard-events.js';
import { mountCase, placeRange } from '#lib/test/range-laws/gestures.js';
import type { PresentationMode } from '#lib/presentation-mode.js';

beforeAll(installLayoutStubs);
afterEach(async () => {
	noteEditorDrag(null);
	await destroyMountedEditors();
});

const SOURCE = 'first alpha\n\nsecond bravo\n\nthird charlie\n';
const RANGE = { anchor: { path: [0], offset: 6 }, focus: { path: [2], offset: 5 } };

/** Starts a drag on the paint over the middle paragraph, the range held across all three. */
async function dragPaint(mode: PresentationMode): Promise<StubDataTransfer> {
	const editor = mountCase(SOURCE, mode);
	await editor.settle();
	expect(await placeRange(editor, RANGE)).toBe(true);
	await editor.settle();
	const paint = editor.target.querySelector('[data-range-drag]');
	if (!paint) throw new Error('the range painted no drag source');
	const data = new StubDataTransfer();
	const start = new MouseEvent('dragstart', { bubbles: true, cancelable: true });
	Object.defineProperty(start, 'dataTransfer', { value: data });
	paint.dispatchEvent(start);
	return data;
}

describe('a drag from the paint of a range across blocks', () => {
	it('carries the range’s Markdown and lets another editor take it out', async () => {
		const data = await dragPaint('source');
		expect(data.getData('text/plain')).toBe('alpha\n\nsecond bravo\n\nthird');
		expect(editorDragInFlight()?.remove).toBeTypeOf('function');
	});

	// Miss-analysis: the stand-in transfer had no `setDragImage`, so the call threw outside any row.
	it('draws a copy of the pressed block as its drag image, one no lookup by path finds', async () => {
		const data = await dragPaint('source');
		const image = data.dragImage?.image;
		expect(image?.textContent).toContain('second bravo');
		expect(image?.querySelector('[data-block-path]')).toBeNull();
	});

	it('in reading mode is a copy into another editor', async () => {
		const data = await dragPaint('reading');
		expect(data.getData('text/plain')).toBe('alpha\n\nsecond bravo\n\nthird');
		expect(editorDragInFlight()?.remove).toBeUndefined();
	});
});
