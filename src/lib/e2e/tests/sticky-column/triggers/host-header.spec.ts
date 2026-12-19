import { type Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { gotoReady } from '../../../goto-ready';
import { edgeKey, focusWalkKey } from '../../../platform-keys';

// `/test/host-theme` mounts the editor with a host header inside its root, which is the only
// place focus can leave the blocks without leaving the editor. Requirements:
// e2e/requirements/sticky-column/triggers/host-header.md.

// A fresh column lands a glyph or two off on the next line; the column the run held, ~190px off.
const PIXEL_TOLERANCE = 40;

function caretX(page: Page): Promise<number> {
	return page.evaluate(() => {
		const range = window.getSelection()?.getRangeAt(0);
		if (!range) return NaN;
		return (range.getClientRects()[0] ?? range.getBoundingClientRect()).left;
	});
}

function focusInBlock(page: Page): Promise<boolean> {
	return page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLElement && active.isContentEditable && !!active.closest('.editor');
	});
}

/** The focused block's path once the caret stands in its text; null until then, since a caret
 *  on the element itself measures no box. */
function caretBlock(page: Page): Promise<string | null> {
	return page.evaluate(() => {
		const active = document.activeElement;
		const caret = window.getSelection()?.focusNode ?? null;
		if (!(active instanceof HTMLElement) || !(caret instanceof Text) || !active.contains(caret))
			return null;
		return active.closest('[data-block-path]')?.getAttribute('data-block-path') ?? null;
	});
}

/** Clicks `target` in the header, then Tabs to the first block. Each step waits for its own
 *  landing, so a trip that went elsewhere fails at the step that diverged. */
async function tripThroughHeader(page: Page, target: string): Promise<void> {
	await page.locator(target).click();
	await expect.poll(() => focusInBlock(page), { message: 'the click left the blocks' }).toBe(false);
	for (let i = 0; i < 5 && !(await focusInBlock(page)); i++) {
		await page.keyboard.press(focusWalkKey());
	}
	await expect.poll(() => caretBlock(page), { message: 'Tab landed in block 0' }).toBe('[0]');
}

const LEAVES = [
	{ name: 'a click on a header button', target: '.mode-toggle button.active' },
	{ name: "a click on the header's text", target: '.hero-title' }
];

test.describe('sticky column: a trip through the host header', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/host-theme');
	});

	for (const { name, target } of LEAVES) {
		test(`${name} drops the column an arrow run held`, async ({ page }) => {
			await page.locator('.editor [contenteditable="true"]').first().click();
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('ArrowDown');
			await page.keyboard.press('ArrowDown');

			await tripThroughHeader(page, target);
			const enteredX = await caretX(page);

			await page.keyboard.press('ArrowDown');
			expect(Math.abs((await caretX(page)) - enteredX)).toBeLessThan(PIXEL_TOLERANCE);
		});
	}
});
