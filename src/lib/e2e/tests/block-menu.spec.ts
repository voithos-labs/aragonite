import { test, expect } from '../fixtures';
import { EditorPage } from '../editor-page';
import { freezeInPageClock } from '../page-probes';
import { waitForAllImagesLoaded } from './blocks/image/helpers';

// The trailing insert row and the block menu: a click on the row writes at the end of the text
// above it, or adds a paragraph where there is none, and every menu the editor opens is driven by the keyboard without taking focus,
// so the caret it acts on stays where it is. The menu rows here are the prose right-click
// menu's, which is how the editor inserts a block.
// Requirements: `e2e/requirements/block-menu.md`.

const TAIL_ROW = { name: 'Add a line below' };
const BLOCK_MENU = { name: 'Block actions' };

/** The right-click menu on a paragraph: the clipboard rows, then the "Insert block" flyout. */
async function openProseMenu(editor: EditorPage): Promise<void> {
	await editor.getBlock(0).click({ button: 'right' });
	await expect(editor.page.getByRole('menu', BLOCK_MENU)).toBeVisible();
}

test.describe('trailing insert row and the block menu', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('clicking the tail row adds an empty paragraph and lands the caret in it', async ({
		page
	}) => {
		await editor.loadContent('```\ncode\n```\n');
		await page.getByRole('button', TAIL_ROW).click();
		await editor.bridge.waitForBlockCount(2);
		await page.keyboard.type('after');
		await editor.bridge.waitForSourceContains('after');
		expect(await editor.bridge.getSource()).toBe('```\ncode\n```\n\nafter\n');
	});

	for (const [name, source, typed] of [
		['a paragraph', 'one\n\ntwo\n', 'one\n\ntwo!\n'],
		['a heading', '# two\n', '# two!\n'],
		['a list', '- one\n- two\n', '- one\n- two!\n'],
		['a quote', '> two\n', '> two!\n']
	]) {
		test(`clicking the tail row twice under ${name} adds nothing and types at its end`, async ({
			page
		}) => {
			await editor.loadContent(source);
			await page.getByRole('button', TAIL_ROW).click();
			await page.getByRole('button', TAIL_ROW).click();
			await page.keyboard.type('!');
			await editor.bridge.waitForSourceEquals(typed);
		});
	}

	for (const [name, source] of [
		['a picture', '![cat|200x200](/test-fixtures/sample.png)\n'],
		['a list ending in a picture', '- one\n- ![cat|200x200](/test-fixtures/sample.png)\n'],
		['a table', '| a | b |\n| --- | --- |\n| c | d |\n'],
		['a divider', 'one\n\n---\n'],
		['a quote ending in a code block', '> ```\n> code\n> ```\n']
	]) {
		test(`clicking the tail row twice under ${name} adds one line to type on`, async ({ page }) => {
			await editor.loadContent(source);
			await page.getByRole('button', TAIL_ROW).click();
			await page.getByRole('button', TAIL_ROW).click();
			await page.keyboard.type('after');
			await editor.bridge.waitForSourceEquals(`${source}\nafter\n`);
		});
	}

	test('clicking the tail row with every block selected ends the selection', async ({ page }) => {
		await editor.loadContent('one\n\ntwo\n');
		await editor.focusBlockStart(0);
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('ControlOrMeta+a');
		await page.getByRole('button', TAIL_ROW).click();
		await page.keyboard.type('!');
		await editor.bridge.waitForSourceEquals('one\n\ntwo!\n');
	});

	test('a drag that starts on the tail row selects, and adds no paragraph', async ({ page }) => {
		await editor.loadContent('first para\n\nsecond para\n');
		const tail = await page.locator('.editor-tail').boundingBox();
		const last = await editor.getBlock(1).boundingBox();
		if (!tail || !last) throw new Error('no layout box');

		// Up and to the left, from the strip into the text of the block above it. The end point is
		// well inside that text: past its last glyph the range would be the empty tail of the line.
		const from = { x: last.x + last.width * 0.7, y: tail.y + tail.height / 2 };
		const to = { x: last.x + 20, y: last.y + last.height / 2 };
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		for (let step = 1; step <= 6; step++) {
			await page.mouse.move(
				from.x + ((to.x - from.x) * step) / 6,
				from.y + ((to.y - from.y) * step) / 6
			);
		}
		await page.mouse.up();
		await editor.waitForRenderFlush();

		expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('para');
		// The strip's click appends only when the mouse did not move between down and up.
		expect(await editor.bridge.getSource()).toBe('first para\n\nsecond para\n');
	});

	test('ArrowUp wraps to the last row, and a picked row closes the menu', async ({ page }) => {
		await editor.loadContent('first\n');
		await openProseMenu(editor);
		const menu = page.getByRole('menu', BLOCK_MENU);
		await page.keyboard.press('ArrowUp');
		// The last selectable row: the "Insert block" flyout ends the prose menu.
		await expect(menu.locator('[data-active="true"]')).toHaveText('Insert block');
		await page.keyboard.press('ArrowDown');
		// Cut and Copy are disabled with no selection, so the first row the walk stops on is Paste.
		await expect(menu.locator('[data-active="true"]')).toHaveText('Paste');
	});

	test('Escape closes the menu and inserts nothing', async ({ page }) => {
		await editor.loadContent('first\n');
		await openProseMenu(editor);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu', BLOCK_MENU)).toHaveCount(0);
		await page.keyboard.type('typed');
		await editor.bridge.waitForSourceContains('typed');
		expect(await editor.bridge.getSource()).toContain('typed');
	});

	test('menuChange fires true on open and false on close, once each', async ({ page }) => {
		await editor.loadContent('first\n');
		await page.evaluate(() => (window as any).__test.startMenuChangeCapture());
		await openProseMenu(editor);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
		expect(await page.evaluate(() => (window as any).__test.stopMenuChangeCapture())).toEqual([
			true,
			false
		]);
	});

	test('a right-click on a block opens its actions, and Remove deletes the block', async ({
		page
	}) => {
		await editor.loadContent('first\n\n```\ncode\n```\n\nlast\n');
		await page.locator('[data-block-kind="fencedCode"]').first().click({ button: 'right' });
		const menu = page.getByRole('menu', { name: 'Block actions' });
		await expect(menu).toBeVisible();
		await menu.getByRole('menuitem', { name: 'Remove code block' }).click();
		await editor.bridge.waitForSourceNotContains('```');
		expect(await editor.bridge.getSource()).toBe('first\n\nlast\n');
	});

	test("Move down on a quote's line moves the whole quote; one undo puts it back", async ({
		page
	}) => {
		await editor.loadContent('> abc\n\npara\n');
		await page.locator('[contenteditable="true"]', { hasText: 'abc' }).click({ button: 'right' });
		const menu = page.getByRole('menu', BLOCK_MENU);
		await expect(menu.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
		await menu.getByRole('menuitem', { name: 'Move down' }).click();
		await editor.bridge.waitForSourceEquals('para\n\n> abc\n');
		await editor.undo();
		await editor.bridge.waitForSourceEquals('> abc\n\npara\n');
	});

	test('Move down on a code block moves it; one undo puts it back', async ({ page }) => {
		await editor.loadContent('first\n\n```\ncode\n```\n\nlast\n');
		await page.locator('[data-block-kind="fencedCode"]').first().click({ button: 'right' });
		const menu = page.getByRole('menu', BLOCK_MENU);
		await menu.getByRole('menuitem', { name: 'Move down' }).click();
		await editor.bridge.waitForSourceEquals('first\n\nlast\n\n```\ncode\n```\n');
		await editor.undo();
		await editor.bridge.waitForSourceEquals('first\n\n```\ncode\n```\n\nlast\n');
	});

	test('Remove on a code block flush between a paragraph and a table keeps the table', async ({
		page
	}) => {
		await editor.loadContent('a\n```\ncode\n```\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		await page.locator('[data-block-kind="fencedCode"]').first().click({ button: 'right' });
		const menu = page.getByRole('menu', { name: 'Block actions' });
		await menu.getByRole('menuitem', { name: /^Remove/ }).click();

		await expect
			.poll(() => editor.bridge.getSource())
			.toBe('a\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		expect(await editor.bridge.getBlockKind(1)).toBe('table');
		expect(await editor.parseConverged()).toBe(true);
	});

	test('Replace with clipboard right after typing in the block is its own undo step', async ({
		page
	}) => {
		await editor.loadContent('first\n\n```\ncode\n```\n');
		// One line with no ending: the row adds the document's own.
		await editor.seedClipboard('replaced');
		// The end of the code line, in the fence's own bytes: `\`\`\`\ncode`.
		await editor.focusBlockAtPath([1], 8);
		// Frozen, so the typing burst is still open when the menu row runs.
		await freezeInPageClock(page);
		await editor.typeSlowly('x');
		// Polled from the test process: an in-page poll would wait on the frozen clock.
		const source = () => editor.bridge.getSource();
		await expect.poll(source).toContain('codex');

		await page.locator('[data-block-kind="fencedCode"]').first().click({ button: 'right' });
		const menu = page.getByRole('menu', { name: 'Block actions' });
		await menu.getByRole('menuitem', { name: 'Replace with clipboard' }).click();
		await expect.poll(source).toBe('first\n\nreplaced\n');

		await editor.undo();

		await expect.poll(source).toBe('first\n\n```\ncodex\n```\n');
	});

	const replaceEndings = [
		{
			name: 'a CRLF clipboard into an LF document',
			doc: 'first\n\n```\ncode\n```\n',
			clipboard: 'x\r\ny\r\n',
			after: 'first\n\nx\ny\n'
		},
		{
			name: 'an LF clipboard into a CRLF document',
			doc: 'first\r\n\r\n```\r\ncode\r\n```\r\n',
			clipboard: 'x\ny',
			after: 'first\r\n\r\nx\r\ny\r\n'
		}
	];
	for (const { name, doc, clipboard, after } of replaceEndings) {
		test(`Replace with clipboard writes the document's line ending: ${name}`, async ({ page }) => {
			await editor.loadContent(doc);
			await editor.seedClipboard(clipboard);
			await page.locator('[data-block-kind="fencedCode"]').first().click({ button: 'right' });
			const menu = page.getByRole('menu', { name: 'Block actions' });
			await menu.getByRole('menuitem', { name: 'Replace with clipboard' }).click();
			await editor.bridge.waitForSourceNotContains('```');
			expect(await editor.bridge.getSource()).toBe(after);
		});
	}
});

test.describe("a selected picture's move rows", () => {
	const PICTURE = '![pic](/test-fixtures/photos/sunset-120x80.png)';
	// [where, the document, the document after Move down on the picture]
	const PLACES: [string, string, string][] = [
		['a paragraph', `${PICTURE}\n\nafter\n`, `after\n\n${PICTURE}\n`],
		['a paragraph with text', `text ${PICTURE}\n\nafter\n`, `after\n\ntext ${PICTURE}\n`],
		['a list item', `- ${PICTURE}\n- two\n`, `- two\n- ${PICTURE}\n`],
		['a quote', `> ${PICTURE}\n\nafter\n`, `after\n\n> ${PICTURE}\n`]
	];

	const moveRows = (editor: EditorPage) =>
		editor.page
			.getByRole('menuitem', { name: /^Move (up|down)$/ })
			.evaluateAll((rows) =>
				rows.map((row) => [row.textContent?.trim(), row.getAttribute('aria-disabled')])
			);

	for (const [where, doc, after] of PLACES)
		test(`in ${where}: the rows its unselected menu has, and Move down moves the same`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await editor.loadContent(doc);
			await waitForAllImagesLoaded(page);
			const picture = page.locator('[data-image-widget] img');
			await picture.click({ button: 'right' });
			await expect(page.getByRole('menu', BLOCK_MENU)).toBeVisible();
			const unselected = await moveRows(editor);
			await page.keyboard.press('Escape');

			await editor.loadContent(doc);
			await waitForAllImagesLoaded(page);
			await picture.click();
			await expect(page.locator('[data-image-overlay]')).toBeVisible();
			await picture.click({ button: 'right' });
			await expect(page.getByRole('menu', BLOCK_MENU)).toBeVisible();
			expect(await moveRows(editor)).toEqual(unselected);
			expect(unselected).toHaveLength(2);
			await page.getByRole('menuitem', { name: 'Move down' }).click();
			await editor.bridge.waitForSourceEquals(after);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(doc);
		});
});
