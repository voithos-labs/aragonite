// @vitest-environment jsdom
// A line break typed into a one-line `$$x^2$$` turns it into the multi-line form, as the source
// shows it and in the bytes the blur writes, in every mode where the source takes Enter.
// Miss-analysis: every Enter row opened a multi-line source, so none read a one-line `$$` with a
// line break in it, the shape the painter, the write rule and the parser each read differently.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { latex } from '#packages/latex/src/index.js';
import type { MathRenderer } from '#packages/latex/src/math-renderer.js';
import { asDomTextOffset } from '#lib/core/coordinate-spaces.js';
import { createRangeAtDomTextOffsets } from '#lib/browser/offsets.js';
import { createSurfaceBackend } from '#lib/components/blocks/editable/surface-backend.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	placeCaret,
	surfaceAt,
	typeInto,
	type MountedEditor
} from '../harness/mount-editor.svelte';
import { pressKey, settleEditor } from '../harness/settle';
import { dispatchBeforeInput, dispatchPaste } from '../harness/insertion-routes';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';

const stubRenderer: MathRenderer = () => ({ dom: document.createElement('span') });
// One definition for every row: installing a second is refused with a warning.
const math = latex({ renderer: stubRenderer });
// The kinds an editor running the plugin reads the bytes as.
const kindsOf = (text: string) =>
	grammar([math])
		.parse(text)
		.blocks.map((b) => b.type.name);

beforeAll(() => {
	installLayoutStubs();
});
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

type Seam = {
	getBlockComponent(path: number[]): { focus?(offset: number): void };
	getDocument(): { children: { kind: string }[] };
};

const EDITING_MODES: PresentationMode[] = ['live', 'preview-block', 'preview-inline', 'source'];

function mathSource(editor: MountedEditor<Seam>): HTMLElement {
	const el = editor.target.querySelector<HTMLElement>('.math-block-source');
	expect(el, 'the math source is not showing').not.toBeNull();
	return el!;
}

async function showSourceAt(editor: MountedEditor<Seam>, offset: number): Promise<HTMLElement> {
	editor.instance.__test.getBlockComponent([0]).focus?.(offset);
	await editor.settle();
	const el = mathSource(editor);
	placeCaret(el, offset);
	return el;
}

const caretIn = (el: HTMLElement) =>
	createSurfaceBackend({ caretWriter: testCaretWriter, getEl: () => el }).getRaw();

async function blur(el: HTMLElement): Promise<void> {
	el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
	await settleEditor();
}

// Each route puts one line break at the caret.
const ROUTES: Array<[string, (el: HTMLElement) => Promise<void>]> = [
	['Enter', (el) => pressKey(el, { key: 'Enter' }).then(() => undefined)],
	['Shift+Enter', (el) => pressKey(el, { key: 'Enter', shiftKey: true }).then(() => undefined)],
	[
		'a paragraph input',
		async (el) => {
			const at = asDomTextOffset(caretIn(el) ?? 0);
			dispatchBeforeInput(el, 'insertParagraph', {
				target: createRangeAtDomTextOffsets(el, at, at)!
			});
		}
	],
	[
		'a pasted line break',
		async (el) => {
			dispatchPaste(el, '\n');
			await settleEditor();
		}
	]
];

type Shape = [shape: string, source: string, expected: string];

const SHAPES: Shape[] = [
	['with a paragraph below', '$$x^2$$\n\nafter\n', '$$\nx^2\n\n$$\n\nafter\n'],
	['as the last block', '$$x^2$$\n', '$$\nx^2\n\n$$\n'],
	[
		'above another multi-line equation',
		'$$x^2$$\n\nafter\n\n$$\ny\n$$\n',
		'$$\nx^2\n\n$$\n\nafter\n\n$$\ny\n$$\n'
	],
	// The multi-line form already does this; the one-line form has to land on the same bytes.
	['in the multi-line form', '$$\nx^2\n$$\n\nafter\n', '$$\nx^2\n\n$$\n\nafter\n']
];

// The math block treats every editing mode alike, so the other modes need only the first shape.
const ROWS: [PresentationMode, ...Shape][] = [
	...SHAPES.map((shape): [PresentationMode, ...Shape] => ['live', ...shape]),
	...EDITING_MODES.slice(1).map((mode): [PresentationMode, ...Shape] => [mode, ...SHAPES[0]])
];

describe('a line break at the end of a one-line math body', () => {
	for (const [mode, shape, source, expected] of ROWS) {
		it(`${shape}, in ${mode} mode, gives the multi-line form`, async () => {
			const editor = mountEditor<Seam>({ source, presentationMode: mode, plugins: [math] });
			const bodyEnd = source.indexOf('x^2') + 3;
			const el = await showSourceAt(editor, bodyEnd);

			await pressKey(el, { key: 'Enter' });

			expect(el.textContent).toBe('$$\nx^2\n\n$$');
			expect(caretIn(el)).toBe(7);
			await blur(el);
			expect(editor.source()).toBe(expected);
			const live = editor.instance.__test.getDocument().children.map((c) => c.kind);
			expect(live).toEqual(kindsOf(expected));
		});
	}
});

describe('every route that puts a line break into a one-line math body', () => {
	// Enter at the body's end is the first row of the table above.
	for (const [route, breakLine] of ROUTES.slice(1)) {
		it(`${route} at the body's end leaves the caret on a new empty line`, async () => {
			const editor = mountEditor<Seam>({
				source: '$$x^2$$\n\nafter\n',
				presentationMode: 'live',
				plugins: [math]
			});
			const el = await showSourceAt(editor, 5);

			await breakLine(el);

			expect(el.textContent).toBe('$$\nx^2\n\n$$');
			expect(caretIn(el)).toBe(7);
			await blur(el);
			expect(editor.source()).toBe('$$\nx^2\n\n$$\n\nafter\n');
		});
	}

	for (const [route, breakLine] of ROUTES) {
		it(`${route} at the body's start pushes the body down a line`, async () => {
			const editor = mountEditor<Seam>({
				source: '$$x^2$$\n\nafter\n',
				presentationMode: 'live',
				plugins: [math]
			});
			const el = await showSourceAt(editor, 2);

			await breakLine(el);

			expect(el.textContent).toBe('$$\n\nx^2\n$$');
			expect(caretIn(el)).toBe(4);
			await blur(el);
			expect(editor.source()).toBe('$$\n\nx^2\n$$\n\nafter\n');
		});
	}

	it('splits a body mid-formula onto two lines', async () => {
		const editor = mountEditor<Seam>({
			source: '$$x^2$$\n\nafter\n',
			presentationMode: 'live',
			plugins: [math]
		});
		const el = await showSourceAt(editor, 3);

		await pressKey(el, { key: 'Enter' });

		expect(el.textContent).toBe('$$\nx\n^2\n$$');
		expect(caretIn(el)).toBe(5);
		await blur(el);
		expect(editor.source()).toBe('$$\nx\n^2\n$$\n\nafter\n');
	});

	// Miss-analysis: every CRLF row opened a multi-line source, which already carries its ending.
	it('takes a CRLF document’s ending on every line it adds', async () => {
		const editor = mountEditor<Seam>({
			source: '$$x^2$$\r\n\r\nafter\r\n',
			presentationMode: 'live',
			plugins: [math]
		});
		const el = await showSourceAt(editor, 5);

		await pressKey(el, { key: 'Enter' });

		expect(el.textContent).toBe('$$\r\nx^2\r\n\r\n$$');
		await blur(el);
		expect(editor.source()).toBe('$$\r\nx^2\r\n\r\n$$\r\n\r\nafter\r\n');
	});
});

// Backspace in an empty paragraph under a math block keeps the paragraph and puts the caret at
// the end of the formula's body, the not-mergeable rule; Enter there is the one-line row above.
describe('Backspace up into a one-line math block, then Enter', () => {
	it('leaves a well-formed multi-line block', async () => {
		const editor = mountEditor<Seam>({
			source: '$$x^2$$\n\nb\n',
			presentationMode: 'live',
			plugins: [math]
		});
		await editor.settle();
		const paragraph = surfaceAt(editor, [1]);
		// The browser deletes the character itself, so the input event is what the editor sees.
		typeInto(paragraph, '');
		await editor.settle();
		expect(editor.source()).toBe('$$x^2$$\n\n\n');
		await pressKey(surfaceAt(editor, [1]), { key: 'Backspace' });
		await editor.settle();
		const el = mathSource(editor);
		expect(caretIn(el)).toBe(5);

		await pressKey(el, { key: 'Enter' });
		await blur(el);

		expect(editor.source()).toBe('$$\nx^2\n\n$$\n\n\n');
		const live = editor.instance.__test.getDocument().children.map((c) => c.kind);
		expect(live).toEqual(kindsOf(editor.source()));
	});
});

// Miss-analysis: every join row ended its foreign lines in plain text, so none had a last line
// ending in `$$`, which the one-line reading took for the formula's own closer.
describe('a range delete from a one-line formula into the prose below', () => {
	it('keeps the lines it brought along their own blocks', async () => {
		const editor = mountEditor<Seam>({
			source: '$$x^2$$\n\nfoo\nprice 10$$\n',
			presentationMode: 'live',
			plugins: [math]
		});
		await editor.settle();
		await editor.instance.__test.setPathSelection({
			anchor: { path: [0], offset: 3 },
			focus: { path: [1], offset: 1 }
		});
		await editor.settle();

		await pressKey(document.activeElement ?? editor.target, { key: 'Backspace' });
		await editor.settle();

		// A formula's literal text takes no joined text, so the line after it stays its own.
		expect(editor.source()).toBe('$$x$$\noo\nprice 10$$\n');
		const live = editor.instance.__test.getDocument().children.map((c) => c.kind);
		expect(live).toEqual(kindsOf(editor.source()));
	});
});

// Miss-analysis: every line-break row went through an edit the leaf applies itself, never one
// the browser made (an IME commit), which only the repaint after `input` sees.
describe('a line break the browser puts into a one-line formula itself', () => {
	it('repaints as the multi-line form with the caret carried', async () => {
		const editor = mountEditor<Seam>({
			source: '$$x^2$$\n\nafter\n',
			presentationMode: 'live',
			plugins: [math]
		});
		const el = await showSourceAt(editor, 5);
		el.textContent = '$$x^2\n$$';
		placeCaret(el, 6);

		el.dispatchEvent(new InputEvent('input', { bubbles: true }));
		await editor.settle();

		expect(el.textContent).toBe('$$\nx^2\n\n$$');
		expect(caretIn(el)).toBe(7);
	});
});
