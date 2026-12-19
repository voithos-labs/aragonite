import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';

// A card or menu open over part of the document keeps that part while another editor writes
// elsewhere, and closes or refuses only once a write lands inside it (`/test/collab`).

const editorB = (page: Page) => page.getByTestId('editor-b');
const text = (page: Page) => page.evaluate(() => (window as any).__test.text('b') as string);
const peer = (page: Page, at: number, insert: string) =>
	page.evaluate(([a, i]) => (window as any).__test.peer('b', [{ from: a, to: a, insert: i }]), [
		at,
		insert
	] as const);
const URL_FIELD = '[data-link-card] input[aria-label="Link URL"]';

/** Both editors hold `source`, the second in live mode where `live`. */
async function begin(page: Page, source: string, live = false): Promise<void> {
	await page.evaluate((s) => (window as any).__test.source(s), source);
	if (live) await page.evaluate(() => (window as any).__test.setMode('b', 'live'));
	await expect.poll(() => text(page)).toBe(source);
}

/** The block menu open over `block` by a right-click. */
async function rightClick(page: Page, block: string): Promise<void> {
	await editorB(page).locator(`[data-block-path="[${block}]"]`).click({ button: 'right' });
	await expect(page.getByRole('menu').first()).toBeVisible();
}

test.describe('a card or menu over part of the document', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/collab');
	});

	test('the link card saves into its own link after a block is written above it', async ({
		page
	}) => {
		const source = '# T\n\nx [one](https://a.test/)\n\nx [two](https://b.test/)\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('two', { exact: true }));
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://b.test/');
		await peer(page, source.indexOf('x [one]'), 'x [three](https://c.test/)\n\n');
		await expect.poll(() => text(page)).toContain('three');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://b.test/');
		await page.locator(URL_FIELD).fill('https://new.test/');
		await page.keyboard.press('Enter');
		await expect
			.poll(() => text(page))
			.toBe(
				'# T\n\nx [three](https://c.test/)\n\nx [one](https://a.test/)\n\nx [two](https://new.test/)\n'
			);
	});

	test('a new link card keeps its half-typed address through writes beside its text', async ({
		page
	}) => {
		const source = '# T\n\nalpha beta gamma\n\nother\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('alpha beta gamma', { exact: true }));
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeFocused();
		await page.keyboard.type('https://half');
		await peer(page, source.indexOf('other'), 'X');
		await peer(page, source.indexOf('alpha'), 'Y');
		await peer(page, 0, 'Z\n\n');
		await expect.poll(() => text(page)).toContain('Xother');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://half');
		await page.keyboard.type('.test/');
		await page.keyboard.press('Enter');
		await expect
			.poll(() => text(page))
			.toBe('Z\n\n# T\n\nYalpha [beta](https://half.test/) gamma\n\nXother\n');
	});

	test('a new link card closes when a write lands inside its text', async ({ page }) => {
		const source = '# T\n\nalpha beta gamma\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('alpha beta gamma', { exact: true }));
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeVisible();
		await peer(page, source.indexOf('beta') + 2, 'Q');
		await expect(page.locator(URL_FIELD)).toHaveCount(0);
		expect(await text(page)).toBe('# T\n\nalpha beQta gamma\n');
	});

	test("a block's menu removes its own block after a block is written above it", async ({
		page
	}) => {
		const source = '# T\n\nalpha\n\n```\ncode\n```\n\nbeta\n';
		await begin(page, source);
		await rightClick(page, '2');
		await peer(page, source.indexOf('alpha'), '```\nnew\n```\n\n');
		await expect.poll(() => text(page)).toContain('new');
		await page.getByRole('menuitem', { name: 'Remove code block' }).click();
		await expect.poll(() => text(page)).toBe('# T\n\n```\nnew\n```\n\nalpha\n\nbeta\n');
	});

	test("a paragraph's Move up moves its own paragraph after a block is written above it", async ({
		page
	}) => {
		const source = '# T\n\nalpha\n\nbeta\n\ngamma\n';
		await begin(page, source);
		await rightClick(page, '3');
		await peer(page, source.indexOf('alpha'), 'new\n\n');
		await expect.poll(() => text(page)).toContain('new');
		await page.getByRole('menuitem', { name: 'Move up' }).click();
		await expect.poll(() => text(page)).toBe('# T\n\nnew\n\nalpha\n\ngamma\n\nbeta\n');
	});

	test("a block's menu writes nothing once a write lands inside its block", async ({ page }) => {
		const source = '# T\n\nalpha\n\n```\ncode\n```\n\nbeta\n';
		await begin(page, source);
		await rightClick(page, '2');
		await peer(page, source.indexOf('code'), 'more ');
		await expect.poll(() => text(page)).toContain('more code');
		await page.getByRole('menuitem', { name: 'Remove code block' }).click();
		await expect(page.getByRole('menu')).toHaveCount(0);
		expect(await text(page)).toBe('# T\n\nalpha\n\n```\nmore code\n```\n\nbeta\n');
	});
});
