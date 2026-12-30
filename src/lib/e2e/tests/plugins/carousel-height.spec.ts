import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { clickInPlace } from '../../click-in-place';
import { waitForImagesDecoded } from '../blocks/image/helpers';
import { BROKEN, filmed, filmFrame, frame, pic, servePictures } from './carousel-frame-helpers';
import { carouselDoc, expectShown, manySlides, openCarousel, topOf } from './carousel-helpers';

// The carousel's frame fits its tallest picture (`requirements/plugins/carousel-height.md`). A height
// that follows the frame's width is named by its shape.

const DEMO = [pic('240x234'), pic('221x266')];

/** A page in live mode with the frame filmed from the first carousel drawn on. */
async function openFilmed(page: Page) {
	const editor = await openCarousel(page, 'Before\n');
	await filmFrame(page);
	return editor;
}

test.describe('the frame is as tall as the tallest picture as drawn, 3:2 at most', () => {
	// [row, the window's width, the slides, the frame's height]
	const ROWS: [string, number, string[], number | string][] = [
		['two small pictures: the taller one’s', 1280, DEMO, 266],
		['a large photo: 3:2', 1280, [pic('1600x1200')], '3:2'],
		['a small picture beside a large one: 3:2', 1280, [pic('200x150'), pic('1600x1200')], '3:2'],
		['wide banners, shrunk to the frame', 1280, [pic('1600x320'), pic('1000x160')], '5:1'],
		['the same two small pictures on a phone: 3:2', 390, DEMO, '3:2'],
		['a wide picture on a phone', 390, [pic('700x350'), pic('200x150')], '2:1'],
		['an icon: the least height', 1280, [pic('32x32')], 144],
		['a width and height written on it', 1280, [pic('600x600', '|200x180')], 180],
		['a width written on it', 1280, [pic('600x400', '|300')], 200],
		['a cropped picture: its box', 1280, [pic('600x400', '|300x250@50,50,2')], 250],
		['a linked picture', 1280, [`[${pic('300x200')}](https://example.com)`], 200],
		['one broken picture: the others’', 1280, [BROKEN, pic('300x200')], 200],
		['every picture broken: 3:2', 1280, [BROKEN, BROKEN], '3:2'],
		['text under a picture: 3:2', 1280, [`${pic('300x200')}\nA line`, pic('300x200')], '3:2'],
		['two pictures on one line: 3:2', 1280, [`${pic('300x200')} ${pic('300x210')}`], '3:2']
	];
	for (const [name, width, slides, height] of ROWS)
		test(name, async ({ page }) => {
			await page.setViewportSize({ width, height: 720 });
			await servePictures(page);
			await openCarousel(page, carouselDoc(slides));
			await expect.poll(() => frame(page)).toEqual({ heights: [height], full: true, cut: 0 });
		});

	// [row, the window's width, the picture]
	const CROPS: [string, number, string][] = [
		['zoomed in', 1280, pic('600x400', '|300x250@50,50,2')],
		['in another shape than its own', 1280, pic('600x400', '|300x250@50,50,1')],
		['wider than a phone', 390, pic('600x400', '|600x300@20,50,1.5')]
	];
	for (const [name, width, slide] of CROPS)
		test(`a cropped picture, ${name}, shows what it shows on its own`, async ({ page }) => {
			await page.setViewportSize({ width, height: 720 });
			await servePictures(page);
			await openCarousel(page, `${carouselDoc([slide])}\n${slide}\n`);
			const crops = page.locator('.md-image-cropped');
			await waitForImagesDecoded(crops.locator('img'));
			const [inIt, onItsOwn] = await crops.evaluateAll((boxes) =>
				boxes.map((box) => {
					const [outer, inner] = [box, box.querySelector('img')!].map((el) =>
						el.getBoundingClientRect()
					);
					const fit = getComputedStyle(box.querySelector('img')!).objectFit;
					const at = [inner.left - outer.left, inner.top - outer.top];
					const sizes = [outer.width, outer.height, inner.width, inner.height];
					return { fit, px: [...at, ...sizes].map(Math.round) };
				})
			);
			expect(inIt).toEqual(onItsOwn);
			expect(await frame(page)).toMatchObject({ cut: 0 });
		});

	test('three, fourteen and forty pictures of one size: one height, every one mounted', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		for (const n of [3, 14, 40]) {
			await editor.loadContent(carouselDoc(manySlides(n)));
			await expect.poll(() => frame(page)).toMatchObject({ heights: [350] });
			const list = page.locator('.carousel .block-list');
			await expect(list.locator(':scope > .block-host')).toHaveCount(n + 1);
			await expect(list.locator(':scope > .vr-spacer')).toHaveCount(0);
		}
	});

	test('a step moves nothing below the carousel', async ({ page }) => {
		await servePictures(page);
		await openCarousel(page, carouselDoc(DEMO));
		await expect.poll(() => frame(page)).toMatchObject({ heights: [266] });
		const below = await topOf(page, 2);
		await clickInPlace(page.locator('.carousel-dot').nth(1));
		await expectShown(page, 1);
		expect(await topOf(page, 2)).toBe(below);
	});

	test('a window made narrower takes the frame with it', async ({ page }) => {
		await servePictures(page);
		await openCarousel(page, carouselDoc([pic('1600x800')]));
		await expect.poll(() => frame(page)).toMatchObject({ heights: ['2:1'] });
		await page.setViewportSize({ width: 390, height: 720 });
		const across = () => page.locator('.carousel').evaluate((box) => box.clientWidth);
		await expect.poll(across).toBeLessThan(390);
		expect(await frame(page)).toMatchObject({ heights: ['2:1'], full: true });
	});

	test('reading mode fits the frame too, and source mode has none', async ({ page }) => {
		await servePictures(page);
		const editor = await openCarousel(page, carouselDoc(DEMO), 'reading');
		await expect.poll(() => frame(page)).toMatchObject({ heights: [266], full: true });
		await editor.setPresentationMode('source');
		const heights = await page
			.locator('.carousel .md-image-widget')
			.evaluateAll((pictures) => pictures.map((el) => el.getBoundingClientRect().height));
		expect(heights).toEqual([234, 266]);
		await expect(page.locator('.carousel-frame')).toHaveCount(0);
	});

	test('on paper every slide stays 3:2', async ({ page }) => {
		skipUnlessSupported(page, 'mediaEmulation');
		await servePictures(page);
		await openCarousel(page, carouselDoc(DEMO));
		await page.emulateMedia({ media: 'print' });
		const heights = await page
			.locator('.carousel .block-list > .block-host:not(:first-child)')
			.evaluateAll((slides) =>
				slides.map((el) => el.getBoundingClientRect()).map((r) => (r.width / r.height).toFixed(2))
			);
		expect(heights).toEqual(['1.50', '1.50']);
	});
});

test.describe('the frame settles once', () => {
	test('it’s 3:2 until the last picture loads, then moves once', async ({ page }) => {
		const pictures = await servePictures(page);
		pictures.hold('240x234');
		pictures.hold('221x266');
		const editor = await openFilmed(page);
		await editor.loadContent(carouselDoc(DEMO));
		pictures.release('221x266');
		await waitForImagesDecoded(page.locator("[data-block-path='[1,2]'] img"));
		expect(await filmed(page)).toEqual(['3:2']);
		pictures.release('240x234');
		await expect.poll(() => filmed(page)).toEqual(['3:2', 266]);
	});

	test('a picture counts from its load, not from the moment its size is known', async ({
		page
	}) => {
		await servePictures(page);
		await page.addInitScript(() => {
			const hold = (e: Event) => {
				if (e.isTrusted && e.target instanceof HTMLImageElement) e.stopImmediatePropagation();
			};
			document.addEventListener('load', hold, true);
		});
		const editor = await openFilmed(page);
		await editor.loadContent(carouselDoc(DEMO));
		await waitForImagesDecoded(page.locator('.carousel img'));
		await page
			.locator('.carousel img')
			.first()
			.evaluate((img) => {
				img.closest('.block-host')!.classList.toggle('written-in-between');
			});
		expect(await filmed(page)).toEqual(['3:2']);
		await page.locator('.carousel img').evaluateAll((pictures) => {
			for (const picture of pictures) picture.dispatchEvent(new Event('load'));
		});
		await expect.poll(() => filmed(page)).toEqual(['3:2', 266]);
	});

	test('a picture that fails last settles it too', async ({ page }) => {
		const pictures = await servePictures(page);
		pictures.hold('gone');
		const editor = await openFilmed(page);
		await editor.loadContent(carouselDoc([BROKEN, pic('300x200')]));
		await waitForImagesDecoded(page.locator("[data-block-path='[1,2]'] img"));
		expect(await filmed(page)).toEqual(['3:2']);
		pictures.release('gone');
		await expect.poll(() => filmed(page)).toEqual(['3:2', 200]);
	});

	test('large pictures load with no move at all', async ({ page }) => {
		const pictures = await servePictures(page);
		pictures.hold('1600x1200');
		const editor = await openFilmed(page);
		await editor.loadContent(carouselDoc([pic('1600x1200')]));
		expect(await filmed(page)).toEqual(['3:2']);
		pictures.release('1600x1200');
		await waitForImagesDecoded(page.locator('.carousel img'));
		expect(await filmed(page)).toEqual(['3:2']);
	});

	test('sizes written on every picture hold from the first paint, before any loads', async ({
		page
	}) => {
		const pictures = await servePictures(page);
		for (const size of ['600x600', '500x400']) pictures.hold(size);
		const editor = await openFilmed(page);
		await editor.loadContent(carouselDoc([pic('600x600', '|200x180'), pic('500x400', '|250x220')]));
		expect(await filmed(page)).toEqual([220]);
		for (const size of ['600x600', '500x400']) pictures.release(size);
		await waitForImagesDecoded(page.locator('.carousel img'));
		expect(await filmed(page)).toEqual([220]);
	});
});

test.describe('a carousel in a long document', () => {
	const paragraphs = (n: number) =>
		Array.from({ length: n }, (_, i) => `Paragraph ${i}, long enough to read.\n\n`).join('');
	const LONG = `${paragraphs(10)}:::carousel Hike\n\n${DEMO.join('\n\n')}\n\n:::\n\n${paragraphs(200)}`;
	const scrollBy = (page: Page, dy: number) =>
		page.locator('.editor').evaluate((editor, dy) => void (editor.scrollTop += dy), dy);

	test('scrolled out and back, it’s drawn at its height at once', async ({ page }) => {
		skipUnlessSupported(page, 'cdp');
		const pictures = await servePictures(page);
		const editor = await openFilmed(page);
		await editor.loadContent(LONG);
		await expect.poll(() => filmed(page)).toEqual(['3:2', 266]);
		await scrollBy(page, 6000);
		await expect(page.locator('.carousel')).toHaveCount(0);
		for (const size of ['240x234', '221x266']) pictures.hold(size);
		// With the undrawn pictures collected, the browser asks for them again.
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('HeapProfiler.collectGarbage');
		await filmFrame(page);
		await scrollBy(page, -6000);
		await expect(page.locator('.carousel')).toHaveCount(1);
		await expect.poll(pictures.waiting).toBe(2);
		expect(await filmed(page)).toEqual([266]);
	});

	test('settling above the window, it leaves the reader’s place where it was', async ({ page }) => {
		const pictures = await servePictures(page);
		pictures.hold('221x266');
		const editor = await openFilmed(page);
		await editor.loadContent(LONG);
		const foot = await page
			.locator('.carousel')
			.evaluate((el) => el.getBoundingClientRect().bottom);
		await scrollBy(page, foot + 40);
		await editor.waitForRenderFlush();
		const reading = page.getByText('Paragraph 5, long enough').last();
		const top = () => reading.evaluate((el) => Math.round(el.getBoundingClientRect().top));
		const before = await top();
		pictures.release('221x266');
		await expect.poll(() => filmed(page)).toEqual(['3:2', 266]);
		await expect.poll(top).toBe(before);
	});
});
