import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { drawnBar, setCaretProp } from '../../carets-showing';

/**
 * The caret's box in a browser (requirements/plugins/caret-box-at.md): `caretBox()` on the drawn
 * caret, and `caretBoxAt` asked with the caret elsewhere, then compared with the caret put there.
 */

type Box = { top: number; left: number; height: number } | null;
type Page = EditorPage['page'];

const view = <T>(page: Page, call: string, ...args: unknown[]) =>
	page.evaluate(({ call, args }) => (window as any).__test.view[call](...args) as T, {
		call,
		args
	});

// Each row: the document, and the byte asked of it.
const ROWS: [name: string, source: string, at: (source: string) => number][] = [
	['mid-word', 'alpha beta\n', (s) => s.indexOf('pha')],
	['a line start', 'one\ntwo\n', (s) => s.indexOf('two')],
	['a line end', 'one\ntwo\n', (s) => s.indexOf('\n')],
	['in a heading', '# Title here\n', (s) => s.indexOf('tle')],
	['on a heading marker', '# Title\n', () => 0],
	["a list item's end", '- ant\n- bee\n', (s) => s.indexOf('ant') + 3],
	["a table cell's end", '| a | bb |\n| - | - |\n| c | dd |\n', (s) => s.indexOf('c') + 1],
	['an empty list item', '- ant\n-\n- bee\n', (s) => s.indexOf('-\n') + 1],
	['inside a code body', '```js\nlet x = 1;\n```\n', (s) => s.indexOf('x =')],
	['on a fence line', '```js\nlet x = 1;\n```\n', () => 2],
	['the end of the document', 'alpha beta\n', (s) => s.length]
];

function expectSameCaret(box: Box, caret: Box): void {
	expect(box).not.toBeNull();
	expect(box!.height).toBeGreaterThan(0);
	// A few px either way, so another engine's fonts and caret width still read as one place.
	expect(Math.abs(box!.left - caret!.left)).toBeLessThan(3);
	expect(Math.abs(box!.top + box!.height / 2 - (caret!.top + caret!.height / 2))).toBeLessThan(4);
}

async function select(editor: EditorPage, at: number): Promise<void> {
	expect(await view(editor.page, 'select', at)).toBe(true);
	await editor.waitForRenderFlush();
}

test.describe("the caret's box", () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const [name, source, at] of ROWS) {
		test(`answers where the caret sits: ${name}`, async ({ page }) => {
			await editor.loadContent(source);
			const byte = at(source);
			await select(editor, byte === 0 ? source.length : 0);
			const box = await view<Box>(page, 'caretBoxAt', byte);
			await select(editor, byte);
			expectSameCaret(box, await view<Box>(page, 'caretBox'));
		});
	}

	test('answers where the caret sits: an empty paragraph made by Enter', async ({ page }) => {
		await editor.loadContent('alpha\n\nbeta\n');
		await editor.focusBlockEnd(0);
		await page.keyboard.press('Enter');
		await editor.waitForRenderFlush();
		const head = (await view<number>(page, 'head'))!;
		const caret = await view<Box>(page, 'caretBox');
		await select(editor, 0);
		expectSameCaret(await view<Box>(page, 'caretBoxAt', head), caret);
	});

	test('caretBox sits on the drawn caret in an empty paragraph made by Enter', async ({ page }) => {
		await setCaretProp(page, 'drawn');
		await editor.loadContent('alpha\n\nbeta\n');
		await editor.focusBlockEnd(0);
		await page.keyboard.press('Enter');
		await editor.waitForRenderFlush();
		await expect.poll(() => drawnBar(page)).not.toBeNull();
		expectSameCaret(await view<Box>(page, 'caretBox'), (await drawnBar(page))!.box);
	});

	test('is null while the byte is windowed out, and a rect once it scrolls in', async ({
		page
	}) => {
		const source = Array.from({ length: 600 }, (_, i) => `paragraph number ${i}`).join('\n\n');
		await editor.loadContent(source);
		const byte = source.indexOf('paragraph number 500') + 4;
		expect(await view<Box>(page, 'caretBoxAt', byte)).toBeNull();
		expect(await view(page, 'reveal', byte)).toBe(true);
		await editor.waitForRenderFlush();
		const box = await view<Box>(page, 'caretBoxAt', byte);
		await select(editor, byte);
		expectSameCaret(box, await view<Box>(page, 'caretBox'));
	});
});

test.describe("the caret's box in live mode", () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await setCaretProp(page, 'drawn');
	});

	// A hidden marker's byte answers where a caret put there is drawn: past the hidden marker.
	const HIDDEN: [name: string, source: string, at: (s: string) => number, lands: string][] = [
		['an inline star', 'other line\n\nsay **bold** word\n', (s) => s.indexOf('**') + 1, 'bold'],
		["a heading's #", 'other line\n\n# Title\n', (s) => s.indexOf('#'), 'Title'],
		['a closing star at the end', 'other line\n\nsay **bold**\n', (s) => s.length - 1, '**\n']
	];
	for (const [name, source, at, lands] of HIDDEN) {
		test(`caretBox sits on the drawn caret put at a hidden marker byte: ${name}`, async ({
			page
		}) => {
			await editor.loadContent(source);
			await select(editor, at(source));
			expect(await view(page, 'head')).toBe(source.indexOf(lands));
			await expect.poll(() => drawnBar(page)).not.toBeNull();
			expectSameCaret(await view<Box>(page, 'caretBox'), (await drawnBar(page))!.box);
		});

		test(`answers a hidden marker byte where the caret lands: ${name}`, async ({ page }) => {
			await editor.loadContent(source);
			const byte = at(source);
			await select(editor, 0);
			const box = await view<Box>(page, 'caretBoxAt', byte);
			await select(editor, byte);
			expectSameCaret(box, await view<Box>(page, 'caretBox'));
		});
	}
});
