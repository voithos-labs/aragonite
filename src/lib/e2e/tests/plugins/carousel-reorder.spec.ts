import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { fingerDrag } from '../../touch';
import { dragBetweenPoints, type PluginsPage } from './helpers';
import { overlayDrift } from '../blocks/image/helpers';
import {
	caretBeside,
	carouselDoc,
	carouselState,
	caretPath,
	expectShown,
	manySlides,
	openCarousel,
	PICTURES
} from './carousel-helpers';

// The carousel moving whole, and its pictures trading places by their dots and the menu
// (`requirements/plugins/carousel-reorder.md`).

const [A, B, C] = PICTURES;
const NOTE = ':::note Beside it\nA note for scale.\n:::';
const box = (...slides: string[]) =>
	`:::carousel Hike, May\n\n${slides.map((s) => `${s}\n\n`).join('')}:::`;
const UP = `${box(A, B, C)}\n\nBefore\n\n${NOTE}\n\nAfter\n`;
const DOWN = `Before\n\n${NOTE}\n\n${box(A, B, C)}\n\nAfter\n`;

/** A point on a top-level block, near its top edge or its foot. */
async function edgeOf(page: Page, path: string, edge: 'top' | 'foot') {
	const r = (await page.locator(`[data-block-path='${path}']`).boundingBox())!;
	return { x: r.x + r.width / 2, y: edge === 'top' ? r.y + 2 : r.y + r.height - 2 };
}

// Narrow enough that the frame and the blocks around it all stand in the window.
test.use({ viewport: { width: 700, height: 900 } });

test.describe('the carousel moves whole', () => {
	// [row, the caret, the key, the document after, the carousel's index then]
	const ROWS: [string, [number[], number], string, string, number][] = [
		['Alt+ArrowDown in the first picture', [[1, 1], A.length], 'Alt+ArrowDown', DOWN, 2],
		['Alt+ArrowUp in the middle picture', [[1, 2], B.length], 'Alt+ArrowUp', UP, 0],
		['Alt+ArrowUp in the last picture', [[1, 3], C.length], 'Alt+ArrowUp', UP, 0],
		['Alt+ArrowDown on the title', [[1, 0], 14], 'Alt+ArrowDown', DOWN, 2],
		['Alt+ArrowUp on the title', [[1, 0], 14], 'Alt+ArrowUp', UP, 0]
	];
	for (const [name, [path, offset], key, after, index] of ROWS)
		test(`${name}, the caret and the shown picture kept, one undo`, async ({ page }) => {
			const source = carouselDoc();
			const editor = await openCarousel(page, source);
			await editor.focusBlockAtPath(path, offset);
			const shown = Math.max(path[1] - 1, 0);
			await expectShown(page, shown);
			await page.keyboard.press(key);
			await editor.bridge.waitForSourceEquals(after);
			expect(await caretPath(editor)).toEqual([index, path[1]]);
			await expectShown(page, shown);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
		});

	test('Alt+Arrow with a picture clicked, or reached by arrows, moves it whole too', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceEquals(UP);
		await editor.loadContent(carouselDoc());
		await editor.focusBlockAtPath([1, 0], 14);
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		await expectShown(page, 1);
		await page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceEquals(DOWN);
		await expectShown(page, 1);
	});

	test('its pictures have no grip, and it keeps its own', async ({ page }) => {
		await openCarousel(page);
		await hoverInPlace(page.locator("[data-block-path='[1,1]']"));
		await expect(page.locator('.carousel .block-drag-handle')).toHaveCount(0);
		const grip = page.locator("[data-block-path='[1]'] > .block-drag-handle");
		await expect.poll(() => grip.evaluate((el) => getComputedStyle(el).opacity)).not.toBe('0');
	});

	for (const [way, target, edge, after] of [
		['down', '[3]', 'top', DOWN],
		['up', '[0]', 'top', UP]
	] as const)
		test(`its grip dragged ${way} over a picture moves it whole, one undo`, async ({ page }) => {
			const source = carouselDoc();
			const editor = await openCarousel(page, source);
			await hoverInPlace(page.locator("[data-block-path='[1,1]']"));
			const grip = page.locator("[data-block-path='[1]'] > .block-drag-handle svg");
			const r = (await grip.boundingBox())!;
			const from = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
			await dragBetweenPoints(page, from, await edgeOf(page, target, edge));
			await editor.bridge.waitForSourceEquals(after);
			expect((await carouselState(page)).dots).toBe(3);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
		});
});

/** Films the strip each frame while `act` runs and for 20 frames after: each place it was seen in, in
 *  slides, with the current dot and the caption. */
async function film(page: Page, act: () => Promise<unknown>): Promise<string[]> {
	await page.evaluate(() => {
		const seen: string[] = [];
		let left = Infinity;
		const frame = () => {
			const box = document.querySelector('.carousel')!;
			const list = box.querySelector('.block-list')!;
			const dot = [...box.querySelectorAll('.carousel-dot')].findIndex(
				(d) => d.getAttribute('aria-current') === 'true'
			);
			const caption = box.querySelector('.carousel-caption')!.textContent!.trim();
			const now = `${(list.scrollLeft / list.clientWidth).toFixed(2)} ${dot} ${caption}`;
			if (seen.at(-1) !== now) seen.push(now);
			if (left-- > 0) requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
		(window as any).__film = async () => {
			left = 20;
			while (left > 0) await new Promise(requestAnimationFrame);
			return seen;
		};
	});
	await act();
	return page.evaluate(() => (window as any).__film());
}

test.describe('the strip stays on its picture as blocks move', () => {
	const THIRD = '2.00 2 Picture 3 of 3, Cloud coming in';
	/** Opens on the third picture, still. */
	async function openOnThird(page: Page): Promise<PluginsPage> {
		const editor = await openCarousel(page);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
		return editor;
	}
	const picture = (page: Page) => page.locator("[data-block-path='[1,3]'] img");
	const select = async (page: Page) => {
		await clickInPlace(picture(page));
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
	};

	// [what moves, what stands ready first, the move, the document after]
	type Ready = (editor: PluginsPage, page: Page) => Promise<unknown>;
	const ROWS: [string, Ready, Ready, string][] = [
		[
			'Alt+ArrowDown, the caret on the title',
			(editor) => editor.focusBlockAtPath([1, 0], 14),
			(_, page) => page.keyboard.press('Alt+ArrowDown'),
			DOWN
		],
		[
			'Alt+ArrowDown, the picture selected',
			(_, page) => select(page),
			(_, page) => page.keyboard.press('Alt+ArrowDown'),
			DOWN
		],
		[
			'Alt+ArrowUp, the picture selected',
			(_, page) => select(page),
			(_, page) => page.keyboard.press('Alt+ArrowUp'),
			UP
		],
		[
			'Move down in the menu',
			(_, page) => clickInPlace(picture(page), { button: 'right' }),
			(_, page) => clickInPlace(page.getByRole('menuitem', { name: 'Move down', exact: true })),
			DOWN
		],
		[
			'its grip dragged down',
			(_, page) => hoverInPlace(picture(page)),
			async (_, page) => {
				const grip = page.locator("[data-block-path='[1]'] > .block-drag-handle svg");
				const r = (await grip.boundingBox())!;
				const from = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
				await dragBetweenPoints(page, from, await edgeOf(page, '[3]', 'top'));
			},
			DOWN
		],
		[
			'the block below moved up past it',
			(editor) => editor.focusBlockAtPath([2, 1], 0),
			(_, page) => page.keyboard.press('Alt+ArrowUp'),
			`Before\n\n${NOTE}\n\n${box(A, B, C)}\n\nAfter\n`
		]
	];
	for (const [name, ready, move, after] of ROWS)
		test(`${name}, then undo and redo: no frame shows another`, async ({ page }) => {
			const editor = await openOnThird(page);
			await ready(editor, page);
			const seen = await film(page, async () => {
				await move(editor, page);
				await editor.bridge.waitForSourceEquals(after);
				await editor.undo();
				await editor.bridge.waitForSourceEquals(carouselDoc());
				await editor.redo();
				await editor.bridge.waitForSourceEquals(after);
			});
			expect(seen).toEqual([THIRD]);
		});

	test('undo of a dragged dot: the strip goes with the picture shown', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([3], 2);
		await holdDot(page, 0, 3);
		await page.mouse.up();
		await editor.bridge.waitForSourceEquals(documentOf(B, C, A));
		await expectShown(page, 2);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(carouselDoc());
		await expectShown(page, 0);
		expect((await carouselState(page)).caption).toBe('Picture 1 of 3, The ridge');
	});

	test('a swipe under way stays where the finger has it as another person writes above', async ({
		page
	}) => {
		const editor = await openOnThird(page);
		const left = await page.locator('.carousel .block-list').evaluate(async (list) => {
			(list as HTMLElement).style.scrollSnapType = 'none';
			list.scrollLeft = 1.4 * list.clientWidth;
			await new Promise(requestAnimationFrame);
			return list.scrollLeft;
		});
		await page.evaluate(() => (window as any).__test.peerWrite(6, 6, ' it\n\nall'));
		await editor.waitForRenderFlush();
		expect((await carouselState(page)).left).toBe(left);
	});
});

/** The middle of dot `at`, and of the gap before dot `slot` (or past the last one). */
async function dotAt(page: Page, at: number) {
	const r = (await page.locator('.carousel-dot').nth(at).boundingBox())!;
	return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width };
}
async function gapAt(page: Page, slot: number) {
	const count = await page.locator('.carousel-dot').count();
	const dot = await dotAt(page, Math.min(slot, count - 1));
	return { x: dot.x + (slot < count ? -dot.width / 2 : dot.width / 2 + 2), y: dot.y };
}

/** Presses dot `from` and moves it to the gap before dot `slot`, still held. */
async function holdDot(page: Page, from: number, slot: number) {
	const [start, end] = [await dotAt(page, from), await gapAt(page, slot)];
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	for (let i = 1; i <= 6; i++)
		await page.mouse.move(start.x + ((end.x - start.x) * i) / 6, start.y + i);
}

const documentOf = (...slides: string[]) => `Before\n\n${box(...slides)}\n\n${NOTE}\n\nAfter\n`;

test.describe('a picture dragged by its dot', () => {
	for (const [name, from, slot, after, index] of [
		['the first dot past the last', 0, 3, documentOf(B, C, A), 2],
		['the first dot past the second', 0, 2, documentOf(B, A, C), 1],
		['the last dot before the first', 2, 0, documentOf(C, A, B), 0]
	] as const)
		test(`${name}: the tick marks the place, one undo step, the picture shown`, async ({
			page
		}) => {
			const source = carouselDoc();
			const editor = await openCarousel(page, source);
			await editor.focusBlockAtPath([3], 2);
			const steps = await editor.bridge.getUndoDepth();
			await holdDot(page, from, slot);
			const tick = (await page.locator('.carousel-tick').boundingBox())!;
			expect(Math.abs(tick.x - (await gapAt(page, slot)).x)).toBeLessThanOrEqual(3);
			expect(await editor.bridge.getSource()).toBe(source);
			await page.mouse.up();
			await editor.bridge.waitForSourceEquals(after);
			await expect(page.locator('.carousel-tick')).toHaveCount(0);
			await expectShown(page, index);
			expect((await carouselState(page)).dot).toBe(index);
			expect(await editor.bridge.getSelection()).toMatchObject({ focus: { path: [3], offset: 2 } });
			expect(await editor.bridge.getUndoDepth()).toBe(steps + 1);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
		});

	test('a caret on a picture goes with the one that moved', async ({ page }) => {
		const editor = await openCarousel(page);
		await caretBeside(editor, 1);
		await holdDot(page, 0, 3);
		await page.mouse.up();
		await editor.bridge.waitForSourceEquals(documentOf(B, C, A));
		expect(await editor.bridge.getSelection()).toMatchObject({
			focus: { path: [1, 3], offset: A.length }
		});
		await expectShown(page, 2);
	});

	test('a selected picture stays the one selected, at its new place', async ({ page }) => {
		const editor = await openCarousel(page);
		await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await holdDot(page, 0, 2);
		await page.mouse.up();
		await editor.bridge.waitForSourceEquals(documentOf(B, A, C));
		await expectShown(page, 1);
		expect(await caretPath(editor)).toEqual([1, 2]);
		await expect
			.poll(() => overlayDrift(page, "[data-block-path='[1,2]'] [data-image-widget]"))
			.toBeLessThan(1);
	});

	test('a press that moves under 4 px is a click, and steps', async ({ page }) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		const dot = await dotAt(page, 2);
		await page.mouse.move(dot.x, dot.y);
		await page.mouse.down();
		await page.mouse.move(dot.x + 3, dot.y);
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		await expectShown(page, 2);
		expect(await editor.bridge.getSource()).toBe(source);
	});

	test('Escape lets go: no tick, and the release writes and steps nothing', async ({ page }) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		await editor.focusBlockAtPath([3], 2);
		await holdDot(page, 2, 0);
		await expect(page.locator('.carousel-tick')).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(source);
		await expectShown(page, 0);
		expect(await editor.bridge.getSelection()).toMatchObject({ focus: { path: [3], offset: 2 } });
	});

	test('dropped where it stood: no tick there, nothing written', async ({ page }) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		const steps = await editor.bridge.getUndoDepth();
		await holdDot(page, 0, 3);
		await expect(page.locator('.carousel-tick')).toHaveCount(1);
		const start = await dotAt(page, 0);
		await page.mouse.move(start.x + 1, start.y);
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(source);
		expect(await editor.bridge.getUndoDepth()).toBe(steps);
		await expectShown(page, 0);
	});

	test('a release the page never heard: the pointer’s next move, no button down, lets go', async ({
		page
	}) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		await holdDot(page, 0, 3);
		const { x: clientX, y: clientY } = await gapAt(page, 3);
		await page
			.locator('.carousel-dots')
			.dispatchEvent('pointermove', { isPrimary: true, buttons: 0, clientX, clientY });
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(source);
	});

	test('a picture taken away while a dot is held past it: the release writes nothing', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await holdDot(page, 0, 3);
		await editor.bridge.page.evaluate((gone) => {
			const at = (window as any).__test.getSource().indexOf(gone);
			(window as any).__test.peerWrite(at, at + gone.length, '');
		}, `${B}\n\n`);
		await editor.bridge.waitForSourceEquals(documentOf(A, C));
		await page.mouse.up();
		await expect(page.locator('.carousel-dots.carrying')).toHaveCount(0);
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(documentOf(A, C));
	});

	test('in a quote, and with CRLF lines, every other byte stands', async ({ page }) => {
		const lines = (...slides: string[]) =>
			[
				'Top',
				'',
				'> :::carousel Trip',
				'>',
				...slides.flatMap((s) => [`> ${s}`, '>']),
				'> :::',
				''
			].join('\r\n');
		const editor = await openCarousel(page, lines(A, B, C));
		await holdDot(page, 0, 3);
		await page.mouse.up();
		await editor.bridge.waitForSourceEquals(lines(B, C, A));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(lines(A, B, C));
	});

	test('reading mode drags nothing, and its dots still step', async ({ page }) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source, 'reading');
		await holdDot(page, 0, 3);
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		expect(await editor.bridge.getSource()).toBe(source);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
	});
});

test.describe('a picture dragged by its dot on touch', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } });

	test('a finger moves it, and the page never scrolls under the drag', async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		skipUnlessSupported(page, 'cdp');
		const after = `${documentOf(B, C, A)}${'\nline\n'.repeat(40)}`;
		const editor = await openCarousel(page, `${documentOf(A, B, C)}${'\nline\n'.repeat(40)}`);
		const top = () => page.locator('.carousel').evaluate((el) => el.getBoundingClientRect().top);
		const before = await top();
		const [from, to] = [await dotAt(page, 0), await gapAt(page, 3)];
		await fingerDrag(
			page,
			from,
			{ x: to.x, y: to.y + 60 },
			{
				held: async () => {
					await expect(page.locator('.carousel-tick')).toHaveCount(1);
					expect(await top()).toBe(before);
				}
			}
		);
		await editor.bridge.waitForSourceEquals(after);
		await expectShown(page, 2);
	});

	test('a touch the browser takes back writes nothing', async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		skipUnlessSupported(page, 'cdp');
		const editor = await openCarousel(page);
		await fingerDrag(page, await dotAt(page, 0), await gapAt(page, 3), {
			held: () => expect(page.locator('.carousel-tick')).toHaveCount(1),
			end: 'touchCancel'
		});
		await expect(page.locator('.carousel-dots.carrying')).toHaveCount(0);
		expect(await editor.bridge.getSource()).toBe(carouselDoc());
	});
});

test.describe('Move picture left and right in the menu', () => {
	const row = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
	const LEFT = 'Move picture left';
	const RIGHT = 'Move picture right';
	/** Right-clicks `target`, and opens the carousel's own rows where they sit in a flyout. */
	async function openRows(page: Page, target: string) {
		await clickInPlace(page.locator(target), { button: 'right' });
		await expect(page.getByRole('menu', { name: 'Block actions' })).toBeVisible();
		const flyout = page.getByRole('menuitem', { name: 'Carousel', exact: true });
		if (await flyout.count()) await hoverInPlace(flyout);
		await expect(row(page, LEFT)).toBeVisible();
	}
	const greyed = async (page: Page) => [
		await row(page, LEFT).isDisabled(),
		await row(page, RIGHT).isDisabled()
	];

	test('on the shown picture: greyed at the ends, a step each way, one undo', async ({ page }) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		await openRows(page, "[data-block-path='[1,1]'] img");
		expect(await greyed(page)).toEqual([true, false]);
		await clickInPlace(row(page, RIGHT));
		await editor.bridge.waitForSourceEquals(documentOf(B, A, C));
		await expectShown(page, 1);
		await openRows(page, "[data-block-path='[1,2]'] img");
		expect(await greyed(page)).toEqual([false, false]);
		await clickInPlace(row(page, RIGHT));
		await editor.bridge.waitForSourceEquals(documentOf(B, C, A));
		await expectShown(page, 2);
		await openRows(page, "[data-block-path='[1,3]'] img");
		expect(await greyed(page)).toEqual([false, true]);
		await page.keyboard.press('Escape');
		await editor.undo();
		await editor.bridge.waitForSourceEquals(documentOf(B, A, C));
	});

	test('on a dot: that dot’s picture, not the one shown; on the title after: the one shown', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await openRows(page, '.carousel-dot >> nth=2');
		expect(await greyed(page)).toEqual([false, true]);
		await expectShown(page, 0);
		await clickInPlace(row(page, LEFT));
		await editor.bridge.waitForSourceEquals(documentOf(A, C, B));
		await expectShown(page, 1);
		await openRows(page, '.carousel-dot >> nth=0');
		await page.keyboard.press('Escape');
		await openRows(page, "[data-block-path='[1,0]'] [contenteditable]");
		expect(await greyed(page)).toEqual([false, false]);
	});

	test('eleven pictures, where a counter stands for the dots: the menu still moves one', async ({
		page
	}) => {
		const slides = manySlides(11);
		const editor = await openCarousel(page, carouselDoc(slides));
		await openRows(page, "[data-block-path='[1,1]'] img");
		await clickInPlace(row(page, RIGHT));
		const [first, second, ...rest] = slides;
		await editor.bridge.waitForSourceEquals(carouselDoc([second, first, ...rest]));
		await expect.poll(async () => (await carouselState(page)).counter).toBe('2 / 11');
	});

	test('one picture alone: both greyed', async ({ page }) => {
		await openCarousel(page, carouselDoc([A]));
		await openRows(page, "[data-block-path='[1,1]'] img");
		expect(await greyed(page)).toEqual([true, true]);
	});

	test('Move up on a selected picture moves the carousel', async ({ page }) => {
		const editor = await openCarousel(page);
		const picture = page.locator("[data-block-path='[1,1]'] img");
		await clickInPlace(picture);
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await clickInPlace(picture, { button: 'right' });
		await clickInPlace(row(page, 'Move up'));
		await editor.bridge.waitForSourceEquals(UP);
	});
});
