import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { hoverInPlace } from '../../click-in-place';
import { dragBetweenPoints } from './helpers';
import {
	carouselDoc,
	carouselState,
	caretPath,
	expectShown,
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

test.describe('the carousel moves whole', () => {
	// Narrow enough that the frame and the blocks around it all stand in the window.
	test.use({ viewport: { width: 700, height: 900 } });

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
