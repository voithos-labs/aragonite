import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { clickInPlace } from '../../click-in-place';
import { gotoPageScroll, settleFrames } from './vr-helpers';

// The block holding focus stays mounted while it's scrolled away, and lets go once a click moves
// focus to another block (requirements/perf/vr-focus-pin.md).

const FAR = 60;
const NEAR = 2;
const words = (i: number) => 'lorem ipsum dolor sit amet '.repeat(1 + (i % 5) * 3) + 'end';

const SHAPES = {
	'the top level': {
		doc: Array.from({ length: 300 }, (_, i) => `Paragraph ${i} ${words(i)}`).join('\n\n') + '\n',
		leaf: (i: number) => [i]
	},
	'a list': {
		doc:
			['Lead paragraph.', ...Array.from({ length: 200 }, (_, i) => `- Item ${i} ${words(i)}`)].join(
				'\n'
			) + '\n',
		leaf: (i: number) => [1, i, 0]
	}
};

const host = (page: Page, path: number[]) =>
	page.locator(`.editor [data-block-path='${JSON.stringify(path)}']`);

const mounted = (page: Page, path: number[]) =>
	host(page, path)
		.count()
		.then((n) => n > 0);

function holdsFocus(page: Page, path: number[]): Promise<boolean> {
	return page.evaluate(
		(path) =>
			document.activeElement?.closest('[data-block-path]')?.getAttribute('data-block-path') ===
			JSON.stringify(path),
		path
	);
}

function scrollToTop(page: Page): Promise<void> {
	return page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		if (root.dataset.scrollMode === 'host') window.scrollTo(0, 0);
		else root.scrollTop = 0;
	});
}

for (const scroll of ['self', 'host'] as const) {
	for (const [name, shape] of Object.entries(SHAPES)) {
		test(`a click back near the top lets go of a far block in ${name}, ${scroll}`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			if (scroll === 'host') await gotoPageScroll(page);
			else await editor.goto();
			await editor.loadContent(shape.doc);
			const far = shape.leaf(FAR);
			const revealed = await page.evaluate(
				(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
				far
			);
			expect(revealed).toBe(true);
			await clickInPlace(host(page, far));
			await expect.poll(() => holdsFocus(page, far)).toBe(true);

			await scrollToTop(page);
			await expect(host(page, shape.leaf(0))).toBeInViewport();
			await settleFrames(page);
			// Kept for focus: without the pin it would be gone by now.
			expect(await mounted(page, far)).toBe(true);
			await expect(host(page, far)).not.toBeInViewport();

			await clickInPlace(host(page, shape.leaf(NEAR)));
			await expect.poll(() => holdsFocus(page, shape.leaf(NEAR))).toBe(true);
			await expect.poll(() => mounted(page, far)).toBe(false);
		});
	}
}
