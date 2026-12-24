import { test, expect } from '../../fixtures';
import { clickInPlace } from '../../click-in-place';
import { waitForImagesDecoded } from '../blocks/image/helpers';
import {
	carouselDoc,
	expectShown,
	manySlides,
	openCarousel,
	PICTURES,
	topOf
} from './carousel-helpers';

// A carousel is one frame tall whatever it holds (`requirements/plugins/carousel-height.md`).

/** The carousel's box height and the children its strip holds. */
const box = (page: import('@playwright/test').Page) =>
	page.evaluate(() => {
		const host = document.querySelector("[data-block-path='[1]']")!;
		const list = host.querySelector('.carousel .block-list')!;
		return {
			height: Math.round(host.getBoundingClientRect().height),
			mounted: list.querySelectorAll(':scope > .block-host').length,
			spacers: list.querySelectorAll(':scope > .vr-spacer').length
		};
	});

test.describe('the carousel holds the page still', () => {
	test('three, fourteen and forty pictures make the same box, every one mounted', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		const three = await box(page);
		expect(three).toMatchObject({ mounted: 4, spacers: 0 });
		for (const n of [14, 40]) {
			await editor.loadContent(carouselDoc(manySlides(n)));
			await editor.waitForRenderFlush();
			expect(await box(page)).toEqual({ ...three, mounted: n + 1 });
		}
	});

	test('a step moves nothing below the carousel', async ({ page }) => {
		await openCarousel(page);
		const below = await topOf(page, 2);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
		expect(await topOf(page, 2)).toBe(below);
	});

	test('a picture loading after mount moves neither the box nor the note below', async ({
		page
	}) => {
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/test-fixtures/photos/photo-600x400.png', async (route) => {
			await held;
			await route.fallback();
		});
		const late = '![late](/test-fixtures/photos/photo-600x400.png)';
		const editor = await openCarousel(page, carouselDoc([late, ...PICTURES]));
		const before = { box: await box(page), below: await topOf(page, 2) };
		release();
		await waitForImagesDecoded(page.locator("img[src$='photo-600x400.png']"));
		await editor.waitForResizeObserverFlush();
		expect({ box: await box(page), below: await topOf(page, 2) }).toEqual(before);
	});
});
