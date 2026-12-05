import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { isChromium } from '../../browser-engine';
import { dispatchPaste, refuseClipboardWrites } from '../../clipboard-arm';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';
import { getCalls, gotoWithHook } from './image-paste-harness';

// Ctrl+C and Ctrl+X on a selected picture write its Markdown, then the picture where the engine
// takes it. Requirements: `e2e/requirements/clipboard/image-ctrl-c.md`.

const IMAGE = '![pic|40x30](/test-fixtures/sample.png)';
const WEB = 'https://pictures.example.test/web.png';
const MARK = 'data-aragonite-copy=';

const takesPictures = (page: Page): Promise<boolean> =>
	page.evaluate(
		() => typeof ClipboardItem === 'function' && (ClipboardItem.supports?.('image/png') ?? true)
	);

async function selectImage(page: Page, index = 0): Promise<void> {
	await page.locator('[data-image-widget] img').nth(index).click();
	await expect(page.locator('[data-image-overlay]')).toBeVisible();
}

/** The PNG on the system clipboard, by its pixel size; Chromium only. */
const pngSize = (page: Page) =>
	page.evaluate(async () => {
		for (const item of await navigator.clipboard.read()) {
			if (!item.types.includes('image/png')) continue;
			const bitmap = await createImageBitmap(await item.getType('image/png'));
			return { width: bitmap.width, height: bitmap.height };
		}
		return null;
	});

test.describe('Ctrl+C on a selected picture', () => {
	let editor: EditorPage;

	async function open(page: Page, doc: string, query = ''): Promise<void> {
		editor = new EditorPage(page);
		await editor.goto(`?presentationMode=live${query}`);
		await editor.seedClipboard('');
		await editor.loadContent(doc);
		await waitForAllImagesLoaded(page);
	}

	test('writes the PNG, the Markdown and a marked <img>', async ({ page }) => {
		const doc = `above\n\n${IMAGE}\n\nbelow\n`;
		await open(page, doc);
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		expect(await editor.readClipboard()).toBe(IMAGE);
		const html = await editor.readClipboard('text/html');
		expect(html).toContain(MARK);
		expect(html).toContain('src="data:image/png;base64,');
		expect(await editor.bridge.getSource()).toBe(doc);
	});

	test('Ctrl+X writes the same and removes the picture', async ({ page }) => {
		await open(page, `above\n\n${IMAGE}\n\nbelow\n`);
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+x');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		expect(await editor.readClipboard()).toBe(IMAGE);
		await editor.bridge.waitForSourceNotContains('sample.png');
	});

	test('a cropped picture copies its window', async ({ page }) => {
		test.skip(!isChromium(page), 'reads the PNG back off the system clipboard');
		// A 32x24 image in a 40x30 frame at twice the cover scale shows a 16x12 window.
		await open(page, `above\n\n![pic|40x30@0,0,2](/test-fixtures/sample.png)\n\nbelow\n`);
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => pngSize(page)).toEqual({ width: 16, height: 12 });
	});

	test('a 4 MP picture still copies as a PNG', async ({ page }) => {
		test.skip(!isChromium(page), 'reads the PNG back off the system clipboard');
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		const base64 = await page.evaluate(() => {
			const canvas = document.createElement('canvas');
			canvas.width = 2400;
			canvas.height = 1700;
			const g = canvas.getContext('2d')!;
			g.fillStyle = '#284';
			g.fillRect(0, 0, 2400, 1700);
			return canvas.toDataURL('image/png').split(',')[1];
		});
		await page.route('**/test-fixtures/large.png', (route) =>
			route.fulfill({ contentType: 'image/png', body: Buffer.from(base64, 'base64') })
		);
		await editor.loadContent('above\n\n![big](/test-fixtures/large.png)\n\nbelow\n');
		await waitForAllImagesLoaded(page);
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => pngSize(page)).toEqual({ width: 2400, height: 1700 });
	});

	test('where the engine refuses the picture, the Markdown and own entry stay', async ({
		page
	}) => {
		await open(page, `above\n\n${IMAGE}\n\nbelow\n`);
		await refuseClipboardWrites(page);
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await editor.waitForClipboardContains(IMAGE, 5000);
		expect(await editor.clipboard.types()).not.toContain('image/png');
		expect(await editor.readClipboard('text/html')).toBe('');
	});

	test('a picture the page cannot read copies its web URL, and no PNG', async ({ page }) => {
		editor = new EditorPage(page);
		const body = await (await page.request.get('/test-fixtures/sample.png')).body();
		await page.route(WEB, (route) => route.fulfill({ contentType: 'image/png', body }));
		await open(page, `above\n\n![pic](${WEB})\n\nbelow\n`);
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await editor.waitForClipboardContains(`![pic](${WEB})`, 5000);
		expect(await editor.clipboard.types()).not.toContain('image/png');
		const html = await editor.readClipboard('text/html');
		expect(html).toContain(`<img src="${WEB}" alt="pic">`);
		expect(html).not.toContain(MARK);
	});
});

test.describe('the editor’s picture copy, pasted back', () => {
	test('lands its exact Markdown and never asks the host to import', async ({ page }) => {
		test.skip(!isChromium(page), 'the real Ctrl+V of a real PNG needs the system clipboard');
		const editor = await gotoWithHook(page);
		await editor.loadContent(`${IMAGE}\n\nend\n`);
		await waitForAllImagesLoaded(page);
		await selectImage(page);
		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		await editor.focusBlockEnd(1);
		await editor.paste();
		await editor.bridge.waitForSourceContains(`end${IMAGE}`);
		expect(await getCalls(page)).toEqual([]);
	});

	test('from another window, the mark alone makes it the Markdown', async ({ page }) => {
		const editor = await gotoWithHook(page);
		await editor.loadContent('end\n');
		await editor.focusBlockEnd(0);
		await dispatchPaste(page, {
			entries: {
				'text/plain': IMAGE,
				'text/html': `<img ${MARK}"" src="data:image/png;base64,AA" alt="pic">`
			},
			files: [{ name: 'image.png', type: 'image/png' }]
		});
		await editor.bridge.waitForSourceContains(`end${IMAGE}`);
		expect(await getCalls(page)).toEqual([]);
	});
});
