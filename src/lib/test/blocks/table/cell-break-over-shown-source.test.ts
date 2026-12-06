// @vitest-environment jsdom
// A line break over a selection inside a cell's shown formula source removes the selection and
// writes the cell's `<br>`, by the key and by a soft keyboard's break alike, as a paragraph does.
// Miss-analysis: the break-over-selection rows selected plain text, so none had a source shown,
// where the cell's removal wrote before the source was and the key was lost.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	placeCaret,
	selectRange,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { dispatchKey, pressKey } from '#lib/test/harness/settle.js';
import { dispatchBeforeInput } from '#lib/test/harness/insertion-routes.js';
import { latex } from '#packages/latex/src/index.js';
import type { MathRenderer } from '#packages/latex/src/math-renderer.js';
import { cellAt } from './mount-table';

const stubRenderer: MathRenderer = () => ({ dom: document.createElement('span') });
const plugins = [latex({ renderer: stubRenderer })];

beforeEach(() => {
	installLayoutStubs();
	// Showing a source measures the caret through Range rects, which jsdom lacks.
	Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
	Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

/** Shows the cell's `$x$` source, edits it to `$xyz$` as a typed key would, and selects `yz`. */
async function selectInShownSource(editor: MountedEditor): Promise<HTMLElement> {
	const el = cellAt(editor, 1, 0);
	placeCaret(el, 5);
	dispatchKey(el, { key: 'ArrowLeft' });
	await editor.settle();
	const source = [...el.childNodes].find(
		(c): c is Text => c.nodeType === Node.TEXT_NODE && !!c.textContent?.includes('$x$')
	);
	expect(source, 'the formula source is not showing').toBeDefined();
	source!.textContent = source!.textContent!.replace('$x$', '$xyz$');
	window.getSelection()!.collapse(source!, source!.textContent!.indexOf('$xyz$') + 5);
	el.dispatchEvent(new InputEvent('input', { bubbles: true }));
	await editor.settle();
	selectRange(el, 4, 6);
	return el;
}

const ROUTES: [string, (el: HTMLElement) => Promise<unknown>][] = [
	['Shift+Enter', (el) => pressKey(el, { key: 'Enter', shiftKey: true })],
	['a soft keyboard’s break', async (el) => dispatchBeforeInput(el, 'insertLineBreak')]
];

describe.each(['source', 'live'] as const)('%s mode', (mode) => {
	it.each(ROUTES)('%s over a selection in a shown source', async (_, press) => {
		const editor = mountEditor({
			source: '| h |\n| --- |\n| a $x$ |\n',
			presentationMode: mode,
			plugins
		});
		await editor.settle();
		await press(await selectInShownSource(editor));
		await editor.settle();
		await editor.settle();
		expect(editor.source()).toBe('| h |\n| --- |\n| a $x$<br> |\n');
	});
});
