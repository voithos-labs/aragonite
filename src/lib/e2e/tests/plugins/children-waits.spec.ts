import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { desktopDrag } from '../../desktop-drag';
import { wholeBlockInput } from '../../whole-block-input';
import {
	getCalls,
	pasteFiles,
	releaseImport,
	setResponses
} from '../clipboard/image-paste-harness';
import { PluginsPage } from './helpers';

// A box's drawing lists every picture import waiting to land in it, a paste's too
// (`requirements/plugins/children-waits.md`), on `/test/plugins?seed=strip&imagePaste=on`.

type Page = PluginsPage['page'];

const N = '![N](n.png)';
const Z = '![Z](z.png)';
const A = '![A](a.png)';
const B = '![B](b.png)';
const box = (title: string, ...children: string[]) =>
	`before\n\n:::strip ${title}\n\n${children.map((c) => `${c}\n\n`).join('')}:::\n\nafter\n`;
const DOC = box('T', A, B);
const PHOTO = readFileSync(resolve('static/test-fixtures/photos/sunset-120x80.png'));

async function open(page: Page, doc = DOC): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('strip&imagePaste=on');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(doc);
	await editor.waitForRenderFlush();
	await setResponses(page, [{ markdown: N, hold: true }]);
	return editor;
}

/** What the strip writes of `ctx.imports`: each import's `slot:files`; null with none. */
const waiting = (page: Page) =>
	page.locator('.strip-box').evaluate((box) => box.getAttribute('data-waiting'));

const imported = (page: Page) =>
	expect.poll(() => getCalls(page).then((calls) => calls.length)).toBe(1);

const pastePicture = async (page: Page) => {
	await pasteFiles(page, [{ name: 'n.png', type: 'image/png' }]);
	await imported(page);
};

const pointIn = (page: Page, path: number[], fx: number) =>
	page.evaluate(
		({ path, fx }) => {
			const box = document
				.querySelector(`[data-block-path='${JSON.stringify(path)}']`)!
				.getBoundingClientRect();
			return { x: box.left + box.width * fx, y: box.top + box.height / 2 };
		},
		{ path, fx }
	);

// [row, the document, how the picture is handed over, its listing while it waits, the bytes after]
const ROUTES: [string, string, (editor: PluginsPage) => Promise<unknown>, string, string][] = [
	[
		'Ctrl+V at A’s end',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], A.length);
			await pastePicture(editor.page);
		},
		'1:n.png',
		box('T', A, N, B)
	],
	[
		'Ctrl+V at A’s start',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], 0);
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', N, A, B)
	],
	[
		'Ctrl+V at the title’s end',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 0], ':::strip T'.length);
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', N, A, B)
	],
	[
		'Ctrl+V over a selected picture',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], A.length);
			await editor.page.keyboard.press('Backspace');
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', N, B)
	],
	[
		'Ctrl+V over a range from the first child into the second',
		box('T', 'one', 'two'),
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], 1);
			for (let i = 0; i < 4; i++) await editor.page.keyboard.press('Shift+ArrowRight');
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', `o${N}wo`)
	],
	[
		'Ctrl+V on a divider focused whole',
		box('T', A, '***', B),
		async (editor) => {
			const rule = editor.page.locator('.thematic-break-block');
			await rule.click();
			await expect(wholeBlockInput(rule)).toBeFocused();
			await pastePicture(editor.page);
		},
		'2:n.png',
		box('T', A, '***', N, B)
	],
	[
		'the strip’s `+`, its own ticket listed',
		DOC,
		async (editor) => {
			const chooser = editor.page.waitForEvent('filechooser');
			await editor.page.locator('.strip-add').click();
			const files = [{ name: 'n.png', mimeType: 'image/png', buffer: PHOTO }];
			await (await chooser).setFiles(files);
			await imported(editor.page);
			await expect(editor.page.locator('.strip-box')).toHaveAttribute('data-own-listed', 'true');
		},
		'2:n.png',
		box('T', A, B, N)
	],
	[
		'a picture dropped on A’s right half',
		DOC,
		async (editor) => {
			skipUnlessSupported(editor.page, 'cdp');
			const at = await pointIn(editor.page, [1, 1], 0.75);
			const drag = await desktopDrag(editor.page, ['n.png'], PHOTO);
			await drag.over(at);
			await drag.drop(at);
			await imported(editor.page);
		},
		'1:n.png',
		box('T', A, N, B)
	]
];

test.describe('every route lists its import in the box it lands in', () => {
	for (const [name, doc, hand, listed, after] of ROUTES)
		test(name, async ({ page }) => {
			const editor = await open(page, doc);
			await hand(editor);
			await expect.poll(() => waiting(page)).toBe(listed);
			expect(await editor.bridge.getSource()).toBe(doc);
			await releaseImport(page);
			await expect.poll(() => editor.bridge.getSource()).toBe(after);
			await expect.poll(() => waiting(page)).toBe(null);
		});
});

test('a picture written at A’s first byte meanwhile: the listed slot reads 2', async ({ page }) => {
	const editor = await open(page);
	await editor.focusBlockAtPath([1, 1], A.length);
	await pastePicture(page);
	await page.evaluate(([at, text]) => (window as any).__test.hostReplace(at, at, text), [
		DOC.indexOf(A),
		`${Z}\n\n`
	] as const);
	await expect.poll(() => waiting(page)).toBe('2:n.png');
	await releaseImport(page);
	await expect.poll(() => editor.bridge.getSource()).toBe(box('T', Z, A, N, B));
});

test('a paste outside any box is listed in none', async ({ page }) => {
	const editor = await open(page);
	await editor.focusBlockAtPath([0], 'before'.length);
	await pastePicture(page);
	expect(await waiting(page)).toBe(null);
	await releaseImport(page);
	await expect.poll(() => editor.bridge.getSource()).toBe(DOC.replace('before', `before${N}`));
	expect(await waiting(page)).toBe(null);
});
