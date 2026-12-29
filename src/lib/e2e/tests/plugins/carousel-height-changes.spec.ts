import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { desktopDrag } from '../../desktop-drag';
import { overlayDrift } from '../blocks/image/helpers';
import { pasteFiles, setResponses } from '../clipboard/image-paste-harness';
import { filmed, filmFrame, frame, pic, servePictures } from './carousel-frame-helpers';
import { carouselDoc, openCarousel, pictureUi } from './carousel-helpers';
import type { PluginsPage } from './helpers';

// The carousel's frame through writes and resizes (`requirements/plugins/carousel-height-changes.md`).

const [SMALL, TALL] = [pic('240x200'), pic('200x300')];
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);
const image = (page: Page, slide: number) => page.locator(`[data-block-path='[1,${slide}]'] img`);

/** Opens `slides` settled at `height`, and films the frame from there. */
async function openSettled(
	page: Page,
	slides: string[],
	height: number | '3:2'
): Promise<PluginsPage> {
	const editor = await openCarousel(page, carouselDoc(slides), 'live', true);
	await expect.poll(() => frame(page)).toMatchObject({ heights: [height] });
	await filmFrame(page);
	return editor;
}

test.describe('a write in a settled carousel', () => {
	const ADDS: [string, (page: Page) => Promise<unknown>][] = [
		[
			'picked with the `+`',
			async (page) => {
				const chooser = page.waitForEvent('filechooser');
				await hoverInPlace(page.locator('.carousel'));
				await page.locator('.carousel-add').click();
				await (await chooser).setFiles([{ name: 'n.png', mimeType: 'image/png', buffer: PNG }]);
			}
		],
		[
			'pasted',
			async (page) => {
				await clickInPlace(image(page, 1));
				await expect(pictureUi(page)).toBeVisible();
				await pasteFiles(page, [
					{ name: 'n.png', type: 'image/png', base64: PNG.toString('base64') }
				]);
			}
		],
		[
			'dropped',
			async (page) => {
				skipUnlessSupported(page, 'cdp');
				const box = (await image(page, 1).boundingBox())!;
				const at = { x: box.x + box.width * 0.75, y: box.y + box.height / 2 };
				const drag = await desktopDrag(page, ['n.png'], PNG);
				await drag.over(at);
				await drag.drop(at);
			}
		]
	];
	for (const [how, add] of ADDS)
		test(`a taller picture ${how}: the height holds until it loads`, async ({ page }) => {
			const pictures = await servePictures(page);
			pictures.hold('200x300');
			const editor = await openSettled(page, [SMALL], 200);
			await setResponses(page, [{ markdown: TALL }]);
			await add(page);
			await editor.bridge.waitForSourceContains(TALL);
			await expect(page.locator('.carousel-dot:not(.waiting)')).toHaveCount(2);
			expect(await filmed(page)).toEqual([200]);
			pictures.release('200x300');
			await expect.poll(() => filmed(page)).toEqual([200, 300]);
		});

	test('the tallest deleted shrinks it with that write, and undo grows it back', async ({
		page
	}) => {
		await servePictures(page);
		const editor = await openSettled(page, [SMALL, TALL], 300);
		await editor.focusBlockAtPath([1, 2], 0);
		await expect(pictureUi(page)).toBeVisible();
		// One slide has no dots, so a frame with none at 300 px shrank later than the write.
		await page.evaluate(() => {
			const late = ((window as any).__late = [] as number[]);
			const look = () => {
				const slide = document.querySelector('.carousel .block-list')!.children[1];
				const { height } = slide.getBoundingClientRect();
				if (!document.querySelector('.carousel-dot') && height > 201) late.push(height);
				requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		await page.keyboard.press('Backspace');
		await expect.poll(() => filmed(page)).toEqual([300, 200]);
		expect(await page.evaluate(() => (window as any).__late)).toEqual([]);
		await editor.undo();
		await expect.poll(() => filmed(page)).toEqual([300, 200, 300]);
	});

	test('a picture moved by the menu leaves the height alone', async ({ page }) => {
		await servePictures(page);
		const editor = await openSettled(page, [SMALL, TALL], 300);
		await clickInPlace(page.locator('.carousel-dot').first(), { button: 'right' });
		await clickInPlace(page.getByRole('menuitem', { name: 'Move picture right' }));
		await editor.bridge.waitForSourceEquals(carouselDoc([TALL, SMALL]));
		expect(await filmed(page)).toEqual([300]);
	});

	test('a blank slide opened asks for nothing, and text typed in it for all of 3:2', async ({
		page
	}) => {
		await servePictures(page);
		const editor = await openSettled(page, [SMALL, TALL], 300);
		await editor.focusBlockAtPath([1, 2], 0);
		await expect(pictureUi(page)).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(page.locator('.carousel-dot')).toHaveCount(3);
		expect(await filmed(page)).toEqual([300]);
		await page.keyboard.type('Words');
		await editor.bridge.waitForSourceContains('Words');
		await expect.poll(() => filmed(page)).toEqual([300, '3:2']);
	});
});

test.describe('a picture resized by its handle', () => {
	/** Takes the selected picture's handle, and moves it by `dx` for each call. */
	async function holdHandle(page: Page) {
		const box = (await page.locator('.md-resize-handle').boundingBox())!;
		const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		return (dx: number) => page.mouse.move((at.x += dx), at.y, { steps: 5 });
	}
	const heightOf = async (page: Page) => Math.round((await image(page, 1).boundingBox())!.height);

	test('the frame grows with it under the pointer, to 3:2, and shrinks back with it', async ({
		page
	}) => {
		await servePictures(page);
		const editor = await openSettled(page, [pic('200x240'), pic('100x150')], 240);
		await clickInPlace(image(page, 1));
		const drag = await holdHandle(page);
		await drag(180);
		expect(await heightOf(page)).toBe(456);
		expect(await frame(page)).toEqual({ heights: [456], full: true, cut: 0 });
		await drag(320);
		expect(await frame(page)).toEqual({ heights: ['3:2'], full: true, cut: 0 });
		await drag(-340);
		expect(await frame(page)).toEqual({ heights: [432], full: true, cut: 0 });
		await page.mouse.up();
		await editor.bridge.waitForSourceContains('|360]');
		expect((await filmed(page)).at(-1)).toBe(432);
		await editor.undo();
		await expect.poll(() => filmed(page).then((film) => film.at(-1))).toBe(240);
	});

	test('dragged smaller than the next tallest, it leaves that one’s height', async ({ page }) => {
		await servePictures(page);
		await openSettled(page, [pic('240x200'), pic('100x150')], 200);
		await clickInPlace(image(page, 1));
		const drag = await holdHandle(page);
		await drag(-120);
		expect(await heightOf(page)).toBe(100);
		expect(await frame(page)).toMatchObject({ heights: [150] });
		await page.mouse.up();
	});
});

test('a picture selected while another loads keeps its tools on it as the frame settles', async ({
	page
}) => {
	const pictures = await servePictures(page);
	pictures.hold('200x300');
	await openSettled(page, [SMALL, TALL], '3:2');
	await clickInPlace(image(page, 1));
	await expect(pictureUi(page)).toBeVisible();
	pictures.release('200x300');
	await expect.poll(() => filmed(page)).toEqual(['3:2', 300]);
	const picture = "[data-block-path='[1,1]'] [data-image-widget]";
	await expect.poll(() => overlayDrift(page, picture)).toBeLessThan(1);
});

test('a 32 px icon’s tools and handle, and the arrows, all stand in the frame', async ({
	page
}) => {
	await servePictures(page);
	await openSettled(page, [pic('32x32'), pic('32x32')], 144);
	await clickInPlace(image(page, 1));
	await expect(page.locator('.md-image-btn')).toHaveCount(3);
	const outside = await page.evaluate(() => {
		const box = document.querySelector('.carousel-frame')!.getBoundingClientRect();
		return [...document.querySelectorAll('.md-image-btn, .md-resize-handle, .carousel-arrow')]
			.map((el) => ({ name: el.className, rect: el.getBoundingClientRect() }))
			.filter(({ rect }) => rect.top < box.top || rect.bottom > box.bottom)
			.map(({ name }) => name);
	});
	expect(outside).toEqual([]);
});
