import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { caretsShowing, drawnBar, setCaretProp } from '../../carets-showing';
import { clickInPlace } from '../../click-in-place';
import { openImageField, waitForFirstImageLoaded } from '../blocks/image/helpers';
import { PluginsPage } from './helpers';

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

// A field the editor draws holds the browser's selection but no caret in a block, so no box.
test.describe("the caret's box while a field holds the selection", () => {
	const FIELDS: [
		name: string,
		modes: string[],
		source: string,
		open: (page: Page) => Promise<void>
	][] = [
		[
			'the find bar',
			['source', 'preview-block', 'live'],
			'alpha beta\n\nbelow\n',
			async (page) => {
				await select(new EditorPage(page), 3);
				await page.keyboard.press('ControlOrMeta+f');
			}
		],
		[
			"a fence's language chip",
			['preview-block', 'live'],
			'alpha\n\n```js\nlet x = 1;\n```\n',
			async (page) => {
				await page.locator('[data-block-path="[1]"]').hover();
				await page.locator('.code-lang-button').click();
			}
		],
		[
			'the language picker an empty untagged fence opens',
			['preview-block', 'live'],
			'alpha\n\n```\n\n```\n',
			(page) => select(new EditorPage(page), 'alpha\n\n```\n'.length)
		],
		[
			'the link card',
			['live'],
			'Visit [example](https://example.com) now.\n\nbelow\n',
			async (page) => {
				await page.locator('a.md-link-content').first().click();
				await page.locator('[data-link-card] input').first().click();
			}
		],
		[
			"a picture's alt field",
			['source', 'live'],
			'alpha\n\n![cat](/test-fixtures/sample.png)\n',
			async (page) => {
				await waitForFirstImageLoaded(page);
				await page.locator('[data-image-widget]').first().click();
				await (await openImageField(page)).click();
			}
		]
	];

	for (const [name, modes, source, open] of FIELDS) {
		for (const mode of modes) {
			test(`is null in ${name}, and back once the caret is in text: ${mode}`, async ({ page }) => {
				const editor = new EditorPage(page);
				await editor.openDocument(source, `?presentationMode=${mode}`);
				await open(page);
				await expect(page.locator('.editor input:focus')).toHaveCount(1);
				expect(await view<Box>(page, 'caretBox')).toBeNull();
				await clickInPlace(editor.getBlock(0));
				await expect.poll(() => view<Box>(page, 'caretBox')).not.toBeNull();
			});
		}
	}

	test('a slash menu filter is typed in text, so the caret keeps its box', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.openDocument('alpha\n', '?slash=on');
		await editor.focusBlockEnd(0);
		await page.keyboard.press('Enter');
		await page.keyboard.type('/hea');
		await editor.waitForRenderFlush();
		expect((await view<Box>(page, 'caretBox'))!.height).toBeGreaterThan(0);
	});

	// The browser draws a form field's caret itself, so a plugin's textarea in a block has no box.
	test("is null in a plugin's textarea, and the text caret beside it is unmoved", async ({
		page
	}) => {
		await new PluginsPage(page).gotoPlugins('drawn');
		await page.evaluate(() => (window as any).__test.placeCaret([0], 10));
		const beside = await nativeCaret(page);
		expectSameCaret(await view<Box>(page, 'caretBox'), beside);
		await page.keyboard.press('ArrowDown');
		await expect(page.locator('.editor textarea:focus')).toHaveCount(1);
		expect(await view<number | null>(page, 'head')).not.toBeNull();
		expect(await view<Box>(page, 'caretBox')).toBeNull();
		await page.keyboard.press('ArrowUp');
		await expect.poll(() => view<Box>(page, 'caretBox')).not.toBeNull();
	});

	// A gap caret sits between two blocks, not in one.
	test('is null at a gap caret between two containers', async ({ page }) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins();
		await editor.loadContent(':::note Alpha\nalpha\n:::\n\n:::tip Beta\nbeta\n:::\n\ntail\n');
		await editor.focusBlockAtPath([0, 1], 5);
		await page.keyboard.press('ArrowDown');
		await editor.bridge.waitForGapCaret({ parentPath: [], index: 1 });
		expect(await view<Box>(page, 'caretBox')).toBeNull();
	});
});

const nativeCaret = (page: Page): Promise<Box> =>
	page.evaluate(() => {
		const rect = window.getSelection()!.getRangeAt(0).getClientRects()[0];
		return rect ? { top: rect.top, left: rect.left, height: rect.height } : null;
	});

// A line holding only its line break: the caret's box is where the next letter typed there lands.
test.describe("the caret's box on an empty line", () => {
	const LINES: [name: string, source: string, reach: (editor: EditorPage) => Promise<void>][] = [
		[
			'a fence typed after a paragraph',
			'alpha\n',
			async (editor) => {
				await editor.focusBlockEnd(0);
				await editor.page.keyboard.press('Enter');
				await editor.page.keyboard.type('```');
				await editor.page.keyboard.press('Enter');
			}
		],
		['an empty fence, by ArrowDown', 'alpha\n\n```\n\n```\n', (editor) => down(editor, 1)],
		[
			'an empty line between two code lines',
			'alpha\n\n```js\nlet\n\nx\n```\n',
			(editor) => down(editor, 2)
		],
		['an empty last code line', 'alpha\n\n```js\nlet\n\n```\n', (editor) => down(editor, 2)],
		[
			'an empty line between two hard breaks',
			'alpha\n',
			async (editor) => {
				await editor.focusBlockEnd(0);
				await editor.page.keyboard.press('Shift+Enter');
				await editor.page.keyboard.press('Shift+Enter');
				await editor.page.keyboard.type('b');
				await editor.page.keyboard.press('ArrowUp');
			}
		]
	];

	async function down(editor: EditorPage, times: number): Promise<void> {
		await editor.focusBlockEnd(0);
		for (let i = 0; i < times; i++) await editor.page.keyboard.press('ArrowDown');
	}

	for (const [name, source, reach] of LINES) {
		for (const mode of ['source', 'preview-block', 'live']) {
			test(`caretBox and caretBoxAt answer where the next letter lands: ${name}, ${mode}`, async ({
				page
			}) => {
				const editor = new EditorPage(page);
				await editor.openDocument(source, `?presentationMode=${mode}`);
				await reach(editor);
				await editor.waitForRenderFlush();
				const head = (await view<number>(page, 'head'))!;
				const box = await view<Box>(page, 'caretBox');
				const at = await view<Box>(page, 'caretBoxAt', head);
				const before = await editor.bridge.getSource();
				await page.keyboard.type('x');
				await editor.waitForRenderFlush();
				// Typing beside a hidden marker writes on its far side, so the letter is found in the bytes.
				const after = await editor.bridge.getSource();
				let typed = 0;
				while (before[typed] === after[typed]) typed++;
				const [letter] = await view<NonNullable<Box>[]>(page, 'boxesOf', typed, typed + 1);
				expectSameCaret(box, letter);
				expectSameCaret(at, letter);
			});
		}
	}

	for (const mode of ['source', 'preview-block', 'live']) {
		test(`the drawn caret draws on an empty fence's line, where caretBox sits: ${mode}`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			await editor.goto(`?presentationMode=${mode}`);
			await setCaretProp(page, 'drawn');
			await editor.loadContent('alpha\n\n```\n\n```\n');
			await down(editor, 1);
			await expect.poll(() => caretsShowing(page)).toEqual({ native: false, drawn: 1 });
			expectSameCaret(await view<Box>(page, 'caretBox'), (await drawnBar(page))!.box);
		});
	}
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
