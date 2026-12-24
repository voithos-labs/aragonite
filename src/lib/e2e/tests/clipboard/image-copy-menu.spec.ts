import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';

// A picture's menu offers "Copy image" where it can deliver, and "Copy as Markdown" wherever the
// menu's subject is one image. Requirements: `e2e/requirements/clipboard/image-copy-menu.md`.

const IMAGE = '![pic|40x30](/test-fixtures/sample.png)';
const FOREIGN = 'https://pictures.example.test/no-cors.png';

const menuRows = (page: Page) => page.getByRole('menuitem').allInnerTexts();

/** Whether this engine's clipboard takes a PNG from a click, which "Copy image" needs. */
const takesPictures = (page: Page): Promise<boolean> =>
	page.evaluate(
		() => typeof ClipboardItem === 'function' && (ClipboardItem.supports?.('image/png') ?? true)
	);

async function rightClickImage(page: Page, index = 0): Promise<void> {
	await page.locator('[data-image-widget] img').nth(index).click({ button: 'right' });
	await expect(page.getByRole('menu')).toBeVisible();
}

async function pick(page: Page, row: string): Promise<void> {
	await page.getByRole('menuitem', { name: row, exact: true }).click();
	await expect(page.getByRole('menu')).toBeHidden();
}

test.describe("a picture's copy rows", () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await editor.seedClipboard('');
	});

	async function load(doc: string): Promise<void> {
		await editor.loadContent(doc);
		await waitForAllImagesLoaded(editor.page);
	}

	test('a lone picture offers Copy image and Copy as Markdown in place of Copy', async ({
		page
	}) => {
		await load(`above\n\n${IMAGE}\n\nbelow\n`);
		await rightClickImage(page);
		const copyImage = (await takesPictures(page)) ? ['Copy image'] : [];
		expect(await menuRows(page)).toEqual([
			...copyImage,
			'Copy as Markdown',
			'Replace with clipboard',
			'Move up',
			'Move down',
			'Remove image'
		]);
	});

	test('Copy as Markdown writes the picture’s Markdown and changes nothing', async ({ page }) => {
		const doc = `above\n\n${IMAGE}\n\nbelow\n`;
		await load(doc);
		await rightClickImage(page);
		await pick(page, 'Copy as Markdown');
		await editor.waitForClipboardContains(IMAGE, 5000);
		expect(await editor.readClipboard()).toBe(IMAGE);
		expect(await editor.bridge.getSource()).toBe(doc);
	});

	test('Copy image writes the picture and its <img>, and no text', async ({ page }) => {
		await load(`above\n\n${IMAGE}\n\nbelow\n`);
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		await rightClickImage(page);
		await pick(page, 'Copy image');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		expect(await editor.clipboard.types()).not.toContain('text/plain');
		const html = await editor.readClipboard('text/html');
		expect(html).toContain('src="data:image/png;base64,');
		expect(html).toContain('alt="pic"');
	});

	test("a held picture's Copy image writes the picture too", async ({ page }) => {
		await load(`above

${IMAGE}

below
`);
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		await page.locator('[data-image-widget] img').click();
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await rightClickImage(page);
		await pick(page, 'Copy image');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		expect(await editor.readClipboard('text/html')).toContain('src="data:image/png;base64,');
	});

	test('a held picture, and an image beside text, get both rows after Copy', async ({ page }) => {
		const copyImage = (await takesPictures(page)) ? ['Copy image'] : [];
		const rows = ['Cut', 'Copy', ...copyImage, 'Copy as Markdown', 'Paste', 'Paste as plain text'];
		await load(`above\n\n${IMAGE}\n\nbelow\n`);
		await page.locator('[data-image-widget] img').click();
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await rightClickImage(page);
		expect(await menuRows(page)).toEqual([...rows, 'Move up', 'Move down']);
		await page.keyboard.press('Escape');

		await load(`text ${IMAGE} after\n`);
		await rightClickImage(page);
		expect((await menuRows(page)).slice(0, rows.length)).toEqual(rows);
	});

	for (const [where, doc] of [
		['a paragraph', `text ${IMAGE} after\n`],
		['a list item', `- text ${IMAGE} after\n`]
	]) {
		test(`Copy as Markdown over an image beside text in ${where} writes the image alone`, async ({
			page
		}) => {
			await load(doc);
			await rightClickImage(page);
			await pick(page, 'Copy as Markdown');
			await editor.waitForClipboardContains(IMAGE, 5000);
			expect(await editor.readClipboard()).toBe(IMAGE);
			expect(await editor.bridge.getSource()).toBe(doc);
		});
	}

	test('a paragraph of two pictures copies as Markdown alone', async ({ page }) => {
		const pair = `${IMAGE} ${IMAGE}`;
		await load(`above\n\n${pair}\n\nbelow\n`);
		await rightClickImage(page);
		expect((await menuRows(page)).slice(0, 2)).toEqual([
			'Copy as Markdown',
			'Replace with clipboard'
		]);
		await pick(page, 'Copy as Markdown');
		await editor.waitForClipboardContains(pair, 5000);
		expect(await editor.readClipboard()).toBe(pair);
	});

	test('a picture the page may not read offers no Copy image', async ({ page }) => {
		const png = await page.request.get('/test-fixtures/sample.png');
		const body = await png.body();
		await page.route(FOREIGN, (route) => route.fulfill({ contentType: 'image/png', body }));
		await load(`above\n\n![pic](${FOREIGN})\n\nbelow\n`);
		await rightClickImage(page);
		expect((await menuRows(page)).slice(0, 2)).toEqual([
			'Copy as Markdown',
			'Replace with clipboard'
		]);
	});
});
