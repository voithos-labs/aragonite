import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import {
	caretBeside,
	caretPath,
	carouselDoc,
	expectSelected,
	expectShown,
	openCarousel,
	PICTURES,
	pictureUi
} from './carousel-helpers';

// A caret landing on a carousel's picture (`requirements/plugins/carousel-caret.md`).

const [A, B, C] = PICTURES;

const peerWrites = (page: Page, from: number, to: number, insert: string) =>
	page.evaluate(([from, to, insert]) => (window as any).__test.peerWrite(from, to, insert), [
		from,
		to,
		insert
	] as const);

const hostSelects = (page: Page, at: number) =>
	page.evaluate((at) => (window as any).__test.view.select(at) as Promise<boolean>, at);

test.describe('a caret landing on a slide’s picture selects it', () => {
	test('a dot pressed with the caret in the carousel', async ({ page }) => {
		const editor = await openCarousel(page);
		await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectSelected(page, 3);
		expect(await caretPath(editor)).toEqual([1, 3]);
	});

	test('the next arrow pressed with the caret in a text slide', async ({ page }) => {
		const editor = await openCarousel(page, carouselDoc(['Some words', B]));
		await editor.focusBlockAtPath([1, 1], 4);
		await hoverInPlace(page.locator('.carousel'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expectSelected(page, 2);
	});

	for (const [edge, of] of [
		['first', 0],
		['last', B.length]
	] as const)
		test(`a host selecting the ${edge} byte of a slide`, async ({ page }) => {
			const source = carouselDoc();
			await openCarousel(page, source);
			await hostSelects(page, source.indexOf(B) + of);
			await expectSelected(page, 2);
		});

	test('a picture already selected, through a peer’s write in the carousel', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([1, 2], 0);
		await expectSelected(page, 2);
		const title = carouselDoc().indexOf('Hike');
		await peerWrites(page, title, title, 'Q');
		await editor.bridge.waitForSourceContains('QHike');
		await editor.waitForRenderFlush();
		await expectSelected(page, 2);
	});

	test('an undo that lands on it', async ({ page }) => {
		const editor = await openCarousel(page);
		await caretBeside(editor, 2);
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains(`${B}z`);
		await clickInPlace(page.locator("[data-block-path='[3]']"));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(carouselDoc());
		await expectSelected(page, 2);
	});
});

test.describe('a caret that stays one', () => {
	for (const [name, slide] of [
		['words', 'Some words'],
		['a picture with words beside it', `${B} and words`]
	])
		test(`a dot to a slide of ${name}`, async ({ page }) => {
			const editor = await openCarousel(page, carouselDoc([A, slide, C]));
			await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
			await clickInPlace(page.locator('.carousel-dot').nth(1));
			await expectShown(page, 1);
			await expect.poll(() => caretPath(editor)).toEqual([1, 2]);
			await expect(pictureUi(page)).toHaveCount(0);
		});

	test('after a picture typed by hand, so the next letter goes beside it', async ({ page }) => {
		const editor = await openCarousel(page, carouselDoc([A, 'x']));
		await editor.focusBlockAtPath([1, 2], 1);
		await page.keyboard.press('Backspace');
		await page.keyboard.type('![a](/test-fixtures/photos/sunset-120x80.png)');
		await expect(page.locator("[data-block-path='[1,2]'] [data-image-widget]")).toBeVisible();
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains('![a](/test-fixtures/photos/sunset-120x80.png)z');
	});

	test('after Escape, so the next letter goes beside the picture', async ({ page }) => {
		const editor = await openCarousel(page);
		await caretBeside(editor, 2);
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains(`${B}z`);
	});

	test('after Escape, through a peer’s write in the carousel', async ({ page }) => {
		const editor = await openCarousel(page);
		await caretBeside(editor, 2);
		const title = carouselDoc().indexOf('Hike');
		await peerWrites(page, title, title, 'Q');
		await editor.bridge.waitForSourceContains('QHike');
		await editor.waitForRenderFlush();
		await expect(pictureUi(page)).toHaveCount(0);
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains(`${B}z`);
	});

	test('where a peer took the selected slide, so the next letter replaces no other', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([1, 2], 0);
		await expect(pictureUi(page)).toBeVisible();
		const at = carouselDoc().indexOf(B);
		await peerWrites(page, at, at + B.length + 2, '');
		await editor.bridge.waitForSourceEquals(carouselDoc([A, C]));
		await editor.waitForRenderFlush();
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains(`z${C}`);
	});

	test('a host selecting a picture outside a carousel, or a slide in source mode', async ({
		page
	}) => {
		const source = `${A}\n\n${carouselDoc()}`;
		const editor = await openCarousel(page, source);
		await hostSelects(page, 0);
		await expect.poll(() => caretPath(editor)).toEqual([0]);
		await expect(pictureUi(page)).toHaveCount(0);
		await editor.setPresentationMode('source');
		await hostSelects(page, source.indexOf(B));
		await expect.poll(() => caretPath(editor)).toEqual([2, 2]);
		await expect(pictureUi(page)).toHaveCount(0);
	});
});
