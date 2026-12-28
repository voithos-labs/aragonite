import { test, expect } from '../../fixtures';
import { holdClipboardRead, releaseClipboardRead } from '../../clipboard-arm';
import { firedDropFromOutside } from '../../outside-drag';
import { pointAtRaw } from '../../text-runs';
import {
	getCalls,
	pasteFiles,
	releaseImport,
	setResponses
} from '../clipboard/image-paste-harness';
import { openImageField } from '../blocks/image/helpers';
import { PluginsPage } from './helpers';

// A paste in a box whose type takes children lands as one of them
// (`requirements/plugins/children-paste.md`), on `/test/plugins?seed=strip`.

type Page = PluginsPage['page'];

const N = '![N](n.png)';
const M = '![M](m.png)';
const L = '![L](l.png)';
const A = '![A](a.png)';
const B = '![B](b.png)';
const box = (title: string, ...children: string[]) =>
	`before\n\n:::strip ${title}\n\n${children.map((c) => `${c}\n\n`).join('')}:::\n\nafter\n`;
const DOC = box('T', A, B);
const TEXTS = box('T', 'one', 'two');
const png = (name: string) => ({ name, type: 'image/png' });

async function open(page: Page, doc = DOC): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('strip&imagePaste=on');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(doc);
	await editor.waitForRenderFlush();
	return editor;
}

/** Pictures pasted at the caret, the first import held until `releaseImport` where `hold`. */
async function pastePictures(page: Page, answers = [N], hold = false) {
	await setResponses(page, [
		{ markdown: answers[0], hold },
		...answers.slice(1).map((markdown) => ({ markdown }))
	]);
	await pasteFiles(
		page,
		answers.map((_, i) => png(`${i}.png`))
	);
	await expect.poll(() => getCalls(page).then((calls) => calls.length)).toBe(answers.length);
}

const pasteText = (page: Page, text: string) =>
	page.evaluate((text) => {
		const data = new DataTransfer();
		data.setData('text/plain', text);
		const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: data });
		document.activeElement!.dispatchEvent(event);
		return event.defaultPrevented;
	}, text);

const hostWrite = (page: Page, from: number, to: number, text: string) =>
	page.evaluate(([f, t, x]) => (window as any).__test.hostReplace(f, t, x), [
		from,
		to,
		text
	] as const);

test.describe('a picture pasted in a slide while its import waits', () => {
	// [row, what happens while the import waits, the bytes after]
	const ROWS: [string, (editor: PluginsPage) => Promise<unknown>, string][] = [
		[
			'(c) Enter: the picture fills the slide Enter made',
			(e) => e.page.keyboard.press('Enter'),
			box('T', A, N, B)
		],
		[
			'(a) QQQ typed at the caret: a new slide after A',
			(e) => e.page.keyboard.type('QQQ'),
			box('T', `${A}QQQ`, N, B)
		],
		[
			'(b) Backspace, which selects A: a new slide after A',
			(e) => e.page.keyboard.press('Backspace'),
			box('T', A, N, B)
		]
	];
	for (const [name, during, after] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page);
			await editor.focusBlockAtPath([1, 1], A.length);
			await pastePictures(page, [N], true);
			await during(editor);
			await editor.waitForNoSourceMutation();
			await releaseImport(page);
			await expect.poll(() => editor.bridge.getSource()).toBe(after);
			expect(await editor.parseConverged()).toBe(true);
		});

	test('(d) slide A deleted meanwhile: refused, and the error says so', async ({ page }) => {
		const editor = await open(page);
		await editor.focusBlockAtPath([1, 1], A.length);
		await pastePictures(page, [N], true);
		await hostWrite(page, DOC.indexOf(A), DOC.indexOf(B), '');
		await releaseImport(page);
		await expect
			.poll(() => page.evaluate(() => (window as any).__test.imagePaste.errors()))
			.toHaveLength(1);
		expect(await editor.bridge.getSource()).toBe(box('T', B));
	});
});

test.describe('a paste at a caret in a box that takes children', () => {
	// [row, the caret, what is pasted, the bytes after]
	const ROWS: [string, [number[], number | 'start' | 'end'], string[] | string, string][] = [
		['at A’s end: after A', [[1, 1], A.length], [N], box('T', A, N, B)],
		['at A’s start: before A', [[1, 1], 0], [N], box('T', N, A, B)],
		['at the title’s end: first', [[1, 0], 'end'], [N], box('T', N, A, B)],
		['at the title’s start: first', [[1, 0], 'start'], [N], box('T', N, A, B)],
		['two pictures: a slide each', [[1, 1], A.length], [N, M], box('T', A, N, M, B)],
		['a picture’s Markdown as text: a slide', [[1, 1], A.length], L, box('T', A, L, B)],
		['plain text: stays in the line', [[1, 1], A.length], 'hello', box('T', `${A}hello`, B)]
	];
	for (const [name, [path, offset], pasted, after] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page);
			await editor.focusBlockAtPath(path, offset as number);
			if (typeof pasted === 'string') await pasteText(page, pasted);
			else await pastePictures(page, pasted);
			await expect.poll(() => editor.bridge.getSource()).toBe(after);
		});

	test('on the empty slide Enter made: the picture fills it', async ({ page }) => {
		const editor = await open(page);
		await editor.focusBlockAtPath([1, 1], A.length);
		await page.keyboard.press('Enter');
		await editor.waitForNoSourceMutation();
		await pastePictures(page, [N]);
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', A, N, B));
	});

	for (const [what, paste, after] of [
		['a picture', (page: Page) => pastePictures(page, [N]), box('T', A, N, B)],
		['text', (page: Page) => pasteText(page, 'hello'), box('T', 'hello', B)]
	] as const)
		test(`${what} pasted with A selected`, async ({ page }) => {
			const editor = await open(page);
			await editor.focusBlockAtPath([1, 1], A.length);
			await page.keyboard.press('Backspace');
			await expect(page.locator('[data-image-overlay]')).toBeVisible();
			await paste(page);
			await expect.poll(() => editor.bridge.getSource()).toBe(after);
		});

	test('the alt field keeps the browser’s own paste', async ({ page }) => {
		const editor = await open(page);
		await page.locator('[data-image-widget]').first().click();
		await openImageField(page);
		expect(await pasteText(page, L)).toBe(false);
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(DOC);
	});
});

test.describe('a picture pasted in a box that holds nothing', () => {
	const FLUSH = box('T').replace('T\n\n:::', 'T\n:::');
	// [row, the box, the caret]: each lands a blank line off both of the box's lines.
	const ROWS: [string, string, [number[], number | 'start' | 'end']][] = [
		['on its blank slide', box('T'), [[1, 1], 0]],
		['at its title’s end', box('T'), [[1, 0], 'end']],
		['at the title’s end of a box with no child', FLUSH, [[1, 0], 'end']]
	];
	for (const [name, doc, [path, offset]] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page, doc);
			await editor.focusBlockAtPath(path, offset as number);
			await pastePictures(page, [N]);
			await expect.poll(() => editor.bridge.getSource()).toBe(box('T', N));
		});
});

test.describe('every paste route lands a picture’s Markdown at a slide’s end as a slide', () => {
	const at = [1, 1];
	const ROUTES: [string, (editor: PluginsPage) => Promise<unknown>][] = [
		['Ctrl+V', (e) => pasteText(e.page, L)],
		[
			'the menu’s Paste',
			async (e) => {
				await holdClipboardRead(e.page);
				await e.openBlockMenuAtSelection();
				await e.page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
				await releaseClipboardRead(e.page, L);
			}
		],
		[
			'insertMarkdown',
			(e) => e.page.evaluate((md) => (window as any).__test.insertMarkdown(md), L)
		],
		[
			'a drop of text from outside',
			async (e) =>
				firedDropFromOutside(e.page, { 'text/plain': L }, await pointAtRaw(e.page, at, 3))
		]
	];
	for (const [route, paste] of ROUTES)
		test(route, async ({ page }) => {
			const editor = await open(page, TEXTS);
			await editor.focusBlockAtPath(at, 'one'.length);
			await paste(editor);
			await expect.poll(() => editor.bridge.getSource()).toBe(box('T', 'one', L, 'two'));
		});
});

test.describe('a block of its own inside a box that takes children is a child', () => {
	// The caret goes onto the new block, as it does at top level.
	const onDivider = (page: Page) =>
		expect
			.poll(() => page.evaluate(() => (window as any).__test.getSelectionPaths()?.anchor))
			.toEqual({ path: [1, 2], offset: 0 });

	test('the `/` menu’s Divider in a slide', async ({ page }) => {
		const editor = await open(page, TEXTS);
		await editor.focusBlockAtPath([1, 1], 'one'.length);
		await editor.typeText(' /divider');
		await page.locator('[data-inline-menu="slash-commands"]').waitFor();
		await page.keyboard.press('Enter');
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', 'one ', '---', 'two'));
		await onDivider(page);
	});

	test('insertMarkdown below', async ({ page }) => {
		const editor = await open(page, TEXTS);
		await editor.focusBlockAtPath([1, 1], 1);
		await page.evaluate(() => (window as any).__test.insertMarkdown('---', true));
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', 'one', '---', 'two'));
		await onDivider(page);
	});
});

test.describe('a box whose type leaves takesChildren out lands as before', () => {
	const QUOTE = `before\n\n> ${A}\n\nafter\n`;

	test('a picture at a quote’s picture end joins its line', async ({ page }) => {
		const editor = await open(page, QUOTE);
		await editor.focusBlockAtPath([1, 0], A.length);
		await pastePictures(page, [N]);
		await expect.poll(() => editor.bridge.getSource()).toBe(QUOTE.replace(A, `${A}${N}`));
	});

	test('insertMarkdown below lands after the top-level block', async ({ page }) => {
		const editor = await open(page, QUOTE);
		await editor.focusBlockAtPath([1, 0], A.length);
		await page.evaluate(() => (window as any).__test.insertMarkdown('---', true));
		await expect.poll(() => editor.bridge.getSource()).toBe(QUOTE.replace('after', '---\n\nafter'));
	});
});
