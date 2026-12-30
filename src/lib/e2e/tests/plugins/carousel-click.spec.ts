import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { caretsShowing } from '../../carets-showing';
import { clickInPlace } from '../../click-in-place';
import { multiClickHold } from '../../multi-click';
import { pic, servePictures } from './carousel-frame-helpers';
import {
	caretPath,
	carouselDoc,
	expectSelected,
	expectShown,
	openCarousel,
	pictureUi
} from './carousel-helpers';
import { dragBetweenPoints, type Point } from './helpers';

// A click in a slide that is only a picture (`requirements/plugins/carousel-click.md`).

type Side = 'left' | 'right' | 'above' | 'below' | 'beside the panel';
const SIDES: Side[] = ['left', 'right', 'above', 'below', 'beside the panel'];

const SMALL = pic('200x100');
// The second picture sets the frame's height: far taller than the first, or only just.
const FRAMES = { tall: pic('200x300'), short: pic('210x90') };

/** A point in the grey on `side` of the first slide's picture, or in the editor's margin level with it. */
async function grey(page: Page, side: Side): Promise<Point> {
	const [frame, picture] = await Promise.all([
		page.locator("[data-block-path='[1,1]']").boundingBox(),
		page.locator("[data-block-path='[1,1]'] [data-image-widget]").first().boundingBox()
	]);
	const { x, y, width, height } = picture!;
	const middle = { x: x + width / 2, y: y + height / 2 };
	const right = frame!.x + frame!.width;
	return {
		left: { x: (frame!.x + x) / 2, y: middle.y },
		right: { x: (x + width + right) / 2, y: middle.y },
		above: { x: middle.x, y: (frame!.y + y) / 2 },
		below: { x: middle.x, y: (y + height + frame!.y + frame!.height) / 2 },
		'beside the panel': { x: right + 12, y: middle.y }
	}[side];
}

/** The first slide's picture is selected, its tools on it, with no caret showing. */
async function expectPicked(page: Page) {
	await expectSelected(page, 1);
	expect(await caretsShowing(page)).toEqual({ native: false, drawn: 0 });
}

async function open(page: Page, slides: string[], mode?: 'live' | 'source' | 'reading') {
	await servePictures(page);
	return openCarousel(page, carouselDoc(slides), mode);
}

const rangeText = (page: Page) => page.evaluate(() => window.getSelection()!.toString());

test.describe('a click in the grey selects the picture', () => {
	for (const [size, other] of Object.entries(FRAMES))
		for (const side of SIDES)
			test(`${side}, in a ${size} frame, and Backspace takes the slide`, async ({ page }) => {
				const editor = await open(page, [SMALL, other]);
				const { x, y } = await grey(page, side);
				await page.mouse.click(x, y);
				await expectPicked(page);
				await page.keyboard.press('Backspace');
				await editor.bridge.waitForSourceEquals(carouselDoc([other]));
			});

	for (const side of ['right', 'above'] as const)
		test(`${side}: Enter opens a slide after the picture`, async ({ page }) => {
			const editor = await open(page, [SMALL, FRAMES.tall]);
			const { x, y } = await grey(page, side);
			await page.mouse.click(x, y);
			await expectPicked(page);
			await page.keyboard.press('Enter');
			await page.keyboard.type('Z');
			await editor.bridge.waitForSourceEquals(carouselDoc([SMALL, 'Z', FRAMES.tall]));
		});

	for (const side of SIDES)
		for (const clicks of [2, 3])
			test(`${side}: ${clicks} clicks leave it selected, its source never a range`, async ({
				page
			}) => {
				await open(page, [SMALL, FRAMES.tall]);
				const { x, y } = await grey(page, side);
				const held = await multiClickHold(page, { x, y }, clicks);
				await expectPicked(page);
				expect(await rangeText(page), 'a range while the last press is held').toBe('');
				await held.release();
				await expectPicked(page);
				expect(await rangeText(page)).toBe('');
			});

	for (const [whose, cropped] of [
		['another picture', '[0]'],
		['the slide’s own picture', '[1,1]']
	])
		test(`with ${whose} being cropped: the crop ends, and the slide’s is selected`, async ({
			page
		}) => {
			await servePictures(page);
			const source = carouselDoc([SMALL, FRAMES.tall]).replace('Before', pic('150x100'));
			const editor = await openCarousel(page, source);
			await clickInPlace(page.locator(`[data-block-path='${cropped}'] [data-image-widget]`));
			await clickInPlace(
				page.locator('.md-image-properties').getByRole('button', { name: 'Crop' })
			);
			await expect(page.locator('.md-image-crop-surface')).toBeVisible();
			const { x, y } = await grey(page, 'right');
			await page.mouse.click(x, y);
			await expect(page.locator('.md-image-crop-surface')).toHaveCount(0);
			await expectPicked(page);
			expect(await editor.bridge.getSource()).toBe(source);
		});

	test('a linked picture', async ({ page }) => {
		await open(page, [`[${SMALL}](https://example.com)`, FRAMES.tall]);
		const { x, y } = await grey(page, 'above');
		await page.mouse.click(x, y);
		await expectPicked(page);
	});
});

test.describe('a tap in the grey', () => {
	test.use({ hasTouch: true });

	// A tap in the margin isn't here: the browser moves its click onto the nearest text, which the
	// editor reads as a drag.
	for (const side of SIDES.slice(0, 4))
		test(`${side}: selects the picture`, async ({ page }) => {
			skipUnlessSupported(page, 'touch');
			await open(page, [SMALL, FRAMES.tall]);
			const { x, y } = await grey(page, side);
			await page.touchscreen.tap(x, y);
			await expectPicked(page);
		});
});

test.describe('what a click in the grey leaves alone', () => {
	test('a caret put beside the picture by Escape: a letter goes beside it', async ({ page }) => {
		const editor = await open(page, [SMALL, FRAMES.tall]);
		const { x, y } = await grey(page, 'right');
		await page.mouse.click(x, y);
		await expectPicked(page);
		await page.keyboard.press('Escape');
		await expect(pictureUi(page)).toHaveCount(0);
		await page.keyboard.type('z');
		await editor.bridge.waitForSourceContains(`${SMALL}z`);
	});

	// [row, the first slide, the mode]
	const CARETS: [string, string, 'live' | 'source'][] = [
		['a picture with text under it', `${SMALL}\nA line`, 'live'],
		['two pictures on a slide', `${SMALL} ${pic('210x100')}`, 'live'],
		['source mode', SMALL, 'source']
	];
	for (const [name, slide, mode] of CARETS)
		test(`${name}: a caret`, async ({ page }) => {
			const editor = await open(page, [slide, FRAMES.tall], mode);
			const { x, y } = await grey(page, 'right');
			await page.mouse.click(x, y);
			await expect.poll(() => caretPath(editor)).toEqual([1, 1]);
			await expect(pictureUi(page)).toHaveCount(0);
		});

	test('a blank slide: a caret', async ({ page }) => {
		const editor = await open(page, [SMALL, FRAMES.tall]);
		await editor.focusBlockAtPath([1, 2], 0);
		await page.keyboard.press('Enter');
		await expect.poll(() => caretPath(editor)).toEqual([1, 3]);
		await page.keyboard.press('ArrowUp');
		await expectSelected(page, 2);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
		const box = (await page.locator("[data-block-path='[1,3]']").boundingBox())!;
		await page.mouse.click(box.x + box.width / 2, box.y + 20);
		await expect.poll(() => caretPath(editor)).toEqual([1, 3]);
		await expect(pictureUi(page)).toHaveCount(0);
	});

	test('a picture in a paragraph of its own: a caret beside it', async ({ page }) => {
		await servePictures(page);
		const editor = await openCarousel(page, `Before\n\n${SMALL}\n\nAfter\n`);
		const box = (await page.locator('[data-image-widget]').boundingBox())!;
		await page.mouse.click(box.x + box.width + 60, box.y + box.height / 2);
		await expect.poll(() => caretPath(editor)).toEqual([1]);
		await expect(pictureUi(page)).toHaveCount(0);
	});

	test('reading mode: nothing is selected', async ({ page }) => {
		const editor = await open(page, [SMALL, FRAMES.tall], 'reading');
		for (const side of SIDES) {
			const { x, y } = await grey(page, side);
			await page.mouse.click(x, y);
			await editor.waitForRenderFlush();
			expect(await editor.bridge.getSelection()).toBeNull();
			await expect(page.locator('.md-widget-selected')).toHaveCount(0);
		}
	});

	for (const [side, from] of [
		['left', 0],
		['right', SMALL.length]
	] as const)
		test(`${side}: Shift+click reaches from the caret to that side`, async ({ page }) => {
			if (side === 'left') skipUnlessSupported(page, 'leftOfPicture');
			const editor = await open(page, [SMALL, FRAMES.tall]);
			await editor.focusBlockAtPath([0], 2);
			const { x, y } = await grey(page, side);
			await page.keyboard.down('Shift');
			await page.mouse.click(x, y);
			await page.keyboard.up('Shift');
			await expect
				.poll(() => editor.bridge.getSelection())
				.toMatchObject({ anchor: { path: [0], offset: 2 }, focus: { path: [1, 1], offset: from } });
			await expect(pictureUi(page)).toHaveCount(0);
		});

	for (const side of ['left', 'above'] as const)
		for (const selected of [false, true])
			test(`${side}: a drag out to \`After\`${selected ? ', the picture selected first,' : ''} is a range`, async ({
				page
			}) => {
				const editor = await open(page, [SMALL, FRAMES.tall]);
				const from = await grey(page, side);
				if (selected) {
					await page.mouse.click(from.x, from.y);
					await expectPicked(page);
				}
				const after = (await page.locator("[data-block-path='[3]']").boundingBox())!;
				await dragBetweenPoints(page, from, { x: after.x + 12, y: after.y + after.height / 2 });
				await expect
					.poll(async () => (await editor.bridge.getSelection())?.focus.path)
					.toEqual([3]);
				await expect(pictureUi(page)).toHaveCount(0);
			});

	for (const side of ['left', 'above'] as const)
		test(`${side}: a drag that stays in the grey selects no picture`, async ({ page }) => {
			const editor = await open(page, [SMALL, FRAMES.tall]);
			const from = await grey(page, side);
			await dragBetweenPoints(page, from, { x: from.x + 40, y: from.y });
			await expect.poll(() => caretPath(editor)).toEqual([1, 1]);
			await expect(pictureUi(page)).toHaveCount(0);
		});

	test('the caption, an arrow and a dot of the slide shown: no picture is selected', async ({
		page
	}) => {
		await open(page, [SMALL, FRAMES.tall]);
		await clickInPlace(page.locator('.carousel-dot').first());
		await expect(pictureUi(page)).toHaveCount(0);
		const caption = (await page.locator('.carousel-caption').boundingBox())!;
		await page.mouse.click(caption.x + 120, caption.y + caption.height / 2);
		await expect(pictureUi(page)).toHaveCount(0);
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expect(pictureUi(page)).toHaveCount(0);
		expect(await rangeText(page)).toBe('');
	});

	test('the `+` with a caret beside the picture leaves the caret', async ({ page }) => {
		const editor = await openCarousel(page, 'x\n', 'live', true);
		await servePictures(page);
		await editor.loadContent(carouselDoc([SMALL, FRAMES.tall]));
		const { x, y } = await grey(page, 'right');
		await page.mouse.click(x, y);
		await page.keyboard.press('Escape');
		await expect(pictureUi(page)).toHaveCount(0);
		const chooser = page.waitForEvent('filechooser');
		await clickInPlace(page.locator('.carousel-add'));
		await chooser;
		await expect(pictureUi(page)).toHaveCount(0);
	});
});
