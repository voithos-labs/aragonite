// @vitest-environment jsdom
// A line break over a selection inside a shown formula source removes the selection and writes
// the break, by the key and by a soft keyboard's break alike, in a cell as in a paragraph. The
// rows also hold the removal's wait for the source to close, which a dev check reports.
// Miss-analysis: the break-over-selection rows selected plain text, so none had a source shown,
// where the cell's Enter exception took Shift+Enter too and the key was lost.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	placeCaret,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { dispatchKey, pressKey } from '#lib/test/harness/settle.js';
import { dispatchBeforeInput } from '#lib/test/harness/insertion-routes.js';
import { latex } from '#packages/latex/src/index.js';
import type { MathRenderer } from '#packages/latex/src/math-renderer.js';
import { cellAt } from '../table/mount-table';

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

interface Holder {
	source: string;
	surface(editor: MountedEditor): HTMLElement;
	modes: ('source' | 'live')[];
	/** The bytes once `yz` is removed and the line broken after the formula. */
	broken: string;
}

const HOLDERS: [string, Holder][] = [
	[
		'a cell',
		{
			source: '| h |\n| --- |\n| a $x$ |\n',
			surface: (editor) => cellAt(editor, 1, 0),
			modes: ['source', 'live'],
			broken: '| h |\n| --- |\n| a $x$<br> |\n'
		}
	],
	[
		'a paragraph',
		{
			source: 'a $x$ b\n',
			surface: (editor) => surfaceAt(editor, [0]),
			// In source mode a paragraph breaks at the caret, inside the formula: a known gap, unpinned.
			modes: ['live'],
			broken: 'a $x$\\\n b\n'
		}
	]
];

/** Shows the holder's `$x$` source, edits it to `$xyz$` as a typed key would, and selects `yz`. */
async function selectInShownSource(editor: MountedEditor, holder: Holder): Promise<HTMLElement> {
	const el = holder.surface(editor);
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

describe.each(HOLDERS)('%s', (_, holder) => {
	describe.each(holder.modes)('%s mode', (mode) => {
		it.each(ROUTES)('%s over a selection in a shown source', async (_, press) => {
			const editor = mountEditor({ source: holder.source, presentationMode: mode, plugins });
			await editor.settle();
			await press(await selectInShownSource(editor, holder));
			await editor.settle();
			await editor.settle();
			expect(editor.source()).toBe(holder.broken);
		});
	});
});

// Stage 5 ruling 75, at a caret: the cell's Enter exception leaves Shift+Enter alone, so the key
// closes the source and writes the `<br>` after the formula, as a paragraph's live break does.
it('Shift+Enter at a caret in a cell’s shown source breaks after the formula', async () => {
	const editor = mountEditor({
		source: '| h |\n| --- |\n| a $x$ |\n',
		presentationMode: 'live',
		plugins
	});
	await editor.settle();
	const el = cellAt(editor, 1, 0);
	placeCaret(el, 5);
	dispatchKey(el, { key: 'ArrowLeft' });
	await editor.settle();
	const shown = [...el.childNodes].some(
		(c) => c.nodeType === Node.TEXT_NODE && !!c.textContent?.includes('$x$')
	);
	expect(shown, 'the formula source is not showing').toBe(true);
	await pressKey(el, { key: 'Enter', shiftKey: true });
	await editor.settle();
	await editor.settle();
	expect(editor.source()).toBe('| h |\n| --- |\n| a $x$<br> |\n');
});
