import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { DetailsPage, activeBlockPath, capturedErrors } from './details-helpers';

// Sections with no summary, typed by hand (`requirements/plugins/details-no-summary.md`).

let editor: DetailsPage;

test.beforeEach(async ({ page }) => {
	editor = new DetailsPage(page);
	await editor.gotoDetails();
});

/** Types `lines`, an Enter between each, into an emptied document. */
async function typeLines(page: Page, lines: string[]): Promise<void> {
	await editor.loadContent('\n');
	await editor.clickBlockAtPath([0], 0);
	for (const [i, line] of lines.entries()) {
		if (i > 0) await page.keyboard.press('Enter');
		await page.keyboard.type(line);
		await editor.bridge.waitForSourceContains(line);
	}
}

for (const mode of ['source', 'live'] as const) {
	for (const [name, between] of [
		['nothing between the tags', []],
		['a line between the tags', ['hi']]
	] as const) {
		test(`(${mode}) </details> under <details>, ${name}, forms a closed section`, async ({
			page
		}) => {
			await editor.setPresentationMode(mode);
			await typeLines(page, ['<details>', ...between, '</details>']);
			const body = between.map((line) => `${line}\n\n`).join('');
			await editor.bridge.waitForSourceEquals(`<details>\n\n${body}</details>\n`);
			await expect(page.locator('.details-toggle')).toHaveAttribute('aria-expanded', 'false');
			await expect.poll(() => activeBlockPath(page)).toEqual([0, 0]);

			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(
				`<details>\n<summary>x</summary>\n\n${body}</details>\n`
			);
			expect(await capturedErrors(page)).toEqual([]);
		});
	}

	test(`(${mode}) </details> under <details open> keeps the caret in the body`, async ({
		page
	}) => {
		await editor.setPresentationMode(mode);
		await typeLines(page, ['<details open>', '</details>']);
		await editor.bridge.waitForSourceEquals('<details open>\n\n</details>\n');
		await expect.poll(() => activeBlockPath(page)).toEqual([0, 1]);
		await page.keyboard.type('x');
		await editor.bridge.waitForSourceEquals('<details open>\n\nx\n</details>\n');
		expect(await capturedErrors(page)).toEqual([]);
	});
}
