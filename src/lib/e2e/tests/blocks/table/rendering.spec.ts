import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';

test.describe('table block: rendering', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('renders a simple table as a grid with role attributes', async ({ page }) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		await expect(page.locator('[role="table"]')).toBeVisible();
		const rows = page.locator('[role="row"]');
		await expect(rows).toHaveCount(2);
		const cells = page.locator('.table-cell');
		await expect(cells).toHaveCount(4);
	});

	test('header-only table renders with one row', async ({ page }) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n');
		const rows = page.locator('[role="row"]');
		await expect(rows).toHaveCount(1);
	});

	test('column alignment metadata applies as text-align even when cell has no padding whitespace', async ({
		page
	}) => {
		// Source intentionally omits the visual cell padding so any rendered
		// alignment must come from metadata, not from preserved leading spaces.
		await editor.loadContent('|L|C|R|\n|:---|:---:|---:|\n|a|b|c|\n');
		const cells = page.locator('.table-cell');
		await expect(cells.nth(0)).toHaveCSS('text-align', 'left');
		await expect(cells.nth(1)).toHaveCSS('text-align', 'center');
		await expect(cells.nth(2)).toHaveCSS('text-align', 'right');
		await expect(cells.nth(3)).toHaveCSS('text-align', 'left');
		await expect(cells.nth(4)).toHaveCSS('text-align', 'center');
		await expect(cells.nth(5)).toHaveCSS('text-align', 'right');
	});

	test('default alignment leaves text-align at the inherited start value', async ({ page }) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		const cells = page.locator('.table-cell');
		// 'none' alignment sets no inline `text-align`: it falls through to the
		// document default (left to right gives 'start').
		await expect(cells.nth(0)).toHaveCSS('text-align', 'start');
		await expect(cells.nth(1)).toHaveCSS('text-align', 'start');
	});

	test('hand-padded source renders cells with whitespace stripped', async ({ page }) => {
		// Cosmetic cell padding is non-semantic content: it would interact awkwardly with
		// text-align: center, distort cursor placement, and pollute clipboard payloads.
		await editor.loadContent(
			'| Left     | Center   |    Right |\n| :------- | :------: | -------: |\n| Column A | Column B | Column C |\n| Row two  | data     |     $100 |\n'
		);
		const cells = page.locator('.table-cell');
		await expect(cells.nth(0)).toHaveText('Left');
		await expect(cells.nth(1)).toHaveText('Center');
		await expect(cells.nth(2)).toHaveText('Right');
		await expect(cells.nth(3)).toHaveText('Column A');
		await expect(cells.nth(5)).toHaveText('Column C');
		await expect(cells.nth(8)).toHaveText('$100');
	});

	// A whitespace-only text node under one of these containers joins the raw-offset count
	// (`browser/offsets.ts` counts every text node) and shifts a resting cross-block caret.
	test('no whitespace-only direct text nodes under the table containers (raw-offset-walk contract)', async ({
		page
	}) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n');
		await expect(page.locator('.table-row').first()).toBeVisible();

		const offenders = await page.evaluate(() => {
			const out: string[] = [];
			document.querySelectorAll('.table-block, .table-row').forEach((el) => {
				el.childNodes.forEach((n) => {
					const text = n.textContent ?? '';
					if (n.nodeType === Node.TEXT_NODE && text.length > 0 && text.trim() === '') {
						out.push((el as HTMLElement).className);
					}
				});
			});
			return out;
		});

		expect(offenders).toEqual([]);
	});
});

// The header reads at the theme's heading weight, a token a host may change, and body rows don't.
for (const mode of ['source', 'live'] as const) {
	test.describe(`table block: the header row in ${mode} mode`, () => {
		let editor: EditorPage;
		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto(`?presentationMode=${mode}`);
		});

		test('draws at the heading weight', async ({ page }) => {
			await editor.loadContent('# H\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
			const header = page.locator('[role="columnheader"]').first();
			const body = page.locator('.table-cell[role="cell"]').first();
			const headingWeight = await page
				.locator(`[data-block-path='[0]'] [contenteditable]`)
				.evaluate((el) => getComputedStyle(el).fontWeight);
			expect(headingWeight).not.toBe('400');
			await expect(header).toHaveCSS('font-weight', headingWeight);
			await expect(body).toHaveCSS('font-weight', '400');

			await editor.editorContainer.evaluate((el) =>
				el.style.setProperty('--md-heading-weight', '600')
			);
			await expect(header).toHaveCSS('font-weight', '600');
		});
	});
}
