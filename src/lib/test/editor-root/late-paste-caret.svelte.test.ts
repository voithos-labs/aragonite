// @vitest-environment jsdom
// A paste that lands after the person moved on leaves the caret on the text it stood in, carried by
// the landing's own changes, and in front of a picture that lands at it.
// Miss-analysis: every caret row landed a picture that shared no text with what followed it, so the
// caret moved by the document's growth past the first byte that differs passed them all.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { PasteImageHook } from '#lib/host-hooks.js';
import { colonLines, container, definePlugin } from '#lib/plugin.js';
import {
	StubDataTransfer,
	dispatchClipboardEvent,
	installClipboardEvents
} from '#lib/test/harness/clipboard-events.js';
import { insertBy } from '#lib/test/harness/insertion-routes.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => {
	installLayoutStubs();
	installClipboardEvents();
});
afterEach(destroyMountedEditors);

const N = '![N](n.png)';
const boxOf = (...body: string[]) => `:::slides One\n\n${body.join('\n\n')}\n\n:::\n`;

const slides = definePlugin({
	name: 'slides',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container<{ name: string }>({
				name: 'slides',
				label: 'Slides',
				lines: colonLines({ names: ['slides'], title: { label: 'Slides title' } }),
				sample: ':::slides T\n\none\n\n:::\n',
				insert: { none: 'a test block type' },
				takesChildren: () => true,
				draw: (_block, ctx) => ({ dom: ctx.children })
			})
		]
	})
});

/** `source` mounted with an image hook whose nth call waits for `land(md, n)`. */
async function open(source: string) {
	const waiting: ((md: string) => void)[] = [];
	const onPasteImage: PasteImageHook = () => new Promise((done) => waiting.push(done));
	const editor = await mountSettled<EditorTestSurface>({
		source,
		plugins: [slides],
		onPasteImage,
		presentationMode: 'source'
	});
	const file = () => new File(['x'], 'n.png', { type: 'image/png' });
	return {
		editor,
		async click(path: number[], offset: number) {
			placeCaret(surfaceAt(editor, path), offset);
			await editor.settle();
		},
		/** Pastes a picture at the caret. */
		async paste() {
			const clip = new StubDataTransfer();
			clip.files.push(file());
			dispatchClipboardEvent(document.activeElement!, 'paste', clip);
			await editor.settle();
		},
		/** Hands a picture to slot `slot` of the first box. */
		async add(slot: number) {
			const into = editor.instance.doc.blocks[0];
			editor.instance.importImages([file()], { into, slot });
			await editor.settle();
		},
		async land(markdown: string, nth = 0) {
			waiting[nth](markdown);
			await editor.settle();
			await editor.settle();
		},
		caret: () => editor.instance.__test.getPathSelection()?.focus
	};
}

describe('a late landing keeps the caret on its text', () => {
	it.each([
		{ name: 'other text', first: 'first words', offset: 3 },
		{ name: 'the start of the text after it', first: 'first words', offset: 0 },
		{ name: 'text that starts as the picture does', first: '![N] is what it says', offset: 3 },
		{ name: "another picture's line", first: '![A](a.png)', offset: 11 },
		{ name: "the same picture's line", first: N, offset: N.length }
	])('in $name', async ({ first, offset }) => {
		const e = await open(boxOf(first, 'b'));
		await e.click([0, 1], offset);
		await e.add(0);
		await e.land(N);
		expect(e.editor.source()).toBe(boxOf(N, first, 'b'));
		expect(e.caret()).toEqual({ path: [0, 2], offset });
	});

	it('between the items that landed above it and a number that grew a digit below', async () => {
		const items = ['', ...Array.from({ length: 8 }, () => 'item')];
		const numbered = (texts: string[]) => texts.map((t, i) => `${i + 1}. ${t}\n`).join('');
		const e = await open(numbered(items));
		await e.click([0, 0, 0], 0);
		await e.paste();
		await e.click([0, 4, 0], 2);
		await e.land('1. x\n2. y');
		expect(e.editor.source()).toBe(numbered(['x', 'y', ...items.slice(1)]));
		expect(e.caret()).toEqual({ path: [0, 5, 0], offset: 2 });
	});

	it.each([[[0, 1]], [[1, 0]]])('past two pictures landing in the order %j', async (order) => {
		const says = '![N] is what it says';
		const e = await open(boxOf('a', says));
		await e.click([0, 2], 3);
		await e.add(0);
		await e.add(1);
		for (const nth of order) await e.land(N, nth);
		expect(e.editor.source()).toBe(boxOf(N, 'a', N, says));
		expect(e.caret()).toEqual({ path: [0, 4], offset: 3 });
	});

	it('in front of a picture that lands at it', async () => {
		const e = await open('alpha beta\n');
		await e.click([0], 6);
		await e.paste();
		await insertBy('hardware key', surfaceAt(e.editor, [0]), 'Q');
		await e.land(N);
		expect(e.editor.source()).toBe(`alpha Q${N}beta\n`);
		expect(e.caret()).toEqual({ path: [0], offset: 7 });
	});
});
