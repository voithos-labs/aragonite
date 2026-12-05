import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';

// `imageCrossOrigin` decides whether a picture from another origin can be read, and so copied.
// Requirements: `e2e/requirements/clipboard/image-cross-origin.md`.

const WITH_CORS = 'https://pictures.example.test/cors.png';

/** Serves the fixture PNG from another origin, with a CORS header that admits any page. */
async function servePictures(page: Page): Promise<void> {
	const body = await (await page.request.get('/test-fixtures/sample.png')).body();
	await page.route('https://pictures.example.test/**', (route) =>
		route.fulfill({
			contentType: 'image/png',
			body,
			headers: { 'Access-Control-Allow-Origin': '*' }
		})
	);
}

const takesPictures = (page: Page): Promise<boolean> =>
	page.evaluate(
		() => typeof ClipboardItem === 'function' && (ClipboardItem.supports?.('image/png') ?? true)
	);

async function openMenu(page: Page): Promise<string[]> {
	await page.locator('[data-image-widget] img').click({ button: 'right' });
	await expect(page.getByRole('menu')).toBeVisible();
	return page.getByRole('menuitem').allInnerTexts();
}

test.describe('the host’s CORS mode for images', () => {
	let editor: EditorPage;

	async function open(page: Page, query: string, url: string): Promise<void> {
		editor = new EditorPage(page);
		await servePictures(page);
		await editor.goto(`?presentationMode=live${query}`);
		await editor.loadContent(`above\n\n![pic](${url})\n\nbelow\n`);
	}

	test('with the option, a CORS picture is drawn in that mode and copies as a picture', async ({
		page
	}) => {
		await open(page, '&imageCrossOrigin=anonymous', WITH_CORS);
		await waitForAllImagesLoaded(page);
		const img = page.locator('[data-image-widget] img');
		await expect(img).toHaveAttribute('crossorigin', 'anonymous');
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		expect(await openMenu(page)).toContain('Copy image');
		await page.getByRole('menuitem', { name: 'Copy image', exact: true }).click();
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');
		expect(await editor.readClipboard('text/html')).toContain('src="data:image/png;base64,');
	});

	test('without the option, the same picture has no attribute and no Copy image', async ({
		page
	}) => {
		await open(page, '', WITH_CORS);
		await waitForAllImagesLoaded(page);
		await expect(page.locator('[data-image-widget] img')).not.toHaveAttribute('crossorigin');
		expect(await openMenu(page)).not.toContain('Copy image');
	});

	test('Ctrl+C copies the picture with the option, and its URL alone without', async ({ page }) => {
		await open(page, '&imageCrossOrigin=anonymous', WITH_CORS);
		await waitForAllImagesLoaded(page);
		test.skip(!(await takesPictures(page)), 'this clipboard takes no PNG');
		await page.locator('[data-image-widget] img').click();
		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => editor.clipboard.types()).toContain('image/png');

		await open(page, '', WITH_CORS);
		await editor.seedClipboard('');
		await waitForAllImagesLoaded(page);
		await page.locator('[data-image-widget] img').click();
		await page.keyboard.press('ControlOrMeta+c');
		await editor.waitForClipboardContains(WITH_CORS, 5000);
		expect(await editor.clipboard.types()).not.toContain('image/png');
		expect(await editor.readClipboard('text/html')).toContain(`src="${WITH_CORS}"`);
	});
});
