// @vitest-environment jsdom
// The table menu's Paste in a cell lands where the block menu's Paste lands in a paragraph, even
// when the text or the caret moves while the clipboard read waits: both aim, then read.
// Miss-analysis: the cell's menu rows were tested with a clipboard that answered at once, so
// nothing saw the cell read first and then re-apply offsets the wait had made stale.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { BlockComponent } from '#lib/block-component.js';
import { cellAt } from './mount-table';

type Editor = MountedEditor<EditorTestSurface>;

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

/** A clipboard whose read waits until `answer` is called. */
function waitingClipboard(): (text: string) => void {
	let answer: (text: string) => void = () => {};
	const readText = () => new Promise<string>((resolve) => (answer = resolve));
	Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true });
	return (text) => answer(text);
}

interface Holder {
	source: string;
	/** The surface holding `abcd`, with `bc` selected. */
	surface(editor: Editor): HTMLElement;
	/** The menu's Paste over that selection, as the holder's menu runs it. */
	paste(editor: Editor, el: HTMLElement): Promise<void>;
	text(editor: Editor): string;
}

const PARAGRAPH: Holder = {
	source: 'abcd\n\nzz\n',
	surface: (editor) => surfaceAt(editor, [0]),
	async paste(editor, el) {
		el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		await editor.settle();
		const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(r) => r.textContent?.trim() === 'Paste'
		);
		row!.click();
	},
	text: (editor) => editor.source().split('\n')[0]
};

const CELL: Holder = {
	source: '| h |\n| --- |\n| abcd |\n\nzz\n',
	surface: (editor) => cellAt(editor, 1, 0),
	// jsdom places no press inside a cell, so the table's menu is reached as its Paste row calls in.
	async paste(editor) {
		const cell = editor.instance.__test.getBlockComponent([0, 1, 0]) as BlockComponent;
		void cell.applyMenuClipboard!('paste', { start: 1, end: 3 });
	},
	text: (editor) => /\| (.*) \|\n\nzz/.exec(editor.source())![1]
};

const DURING: Record<string, (editor: Editor, el: HTMLElement) => void> = {
	nothing: () => {},
	'an edit before the range': (_, el) => {
		el.textContent = `QQ${el.textContent}`;
		el.dispatchEvent(new InputEvent('input', { bubbles: true }));
	},
	'a click in another block': (editor) => selectRange(surfaceAt(editor, [1]), 1, 1)
};

async function pasteWith(holder: Holder, during: (editor: Editor, el: HTMLElement) => void) {
	const answer = waitingClipboard();
	const editor = mountEditor<EditorTestSurface>({
		source: holder.source,
		presentationMode: 'source'
	});
	await editor.settle();
	const el = holder.surface(editor);
	selectRange(el, 1, 3);
	await editor.settle();
	await holder.paste(editor, el);
	await editor.settle();
	during(editor, el);
	await editor.settle();
	answer('XY');
	await editor.settle();
	await editor.settle();
	const text = holder.text(editor);
	await destroyMountedEditors();
	return text;
}

describe('the table menu’s Paste lands as the block menu’s does', () => {
	it.each(Object.keys(DURING))('%s while the clipboard is read', async (name) => {
		expect(await pasteWith(CELL, DURING[name])).toBe(await pasteWith(PARAGRAPH, DURING[name]));
	});
});
