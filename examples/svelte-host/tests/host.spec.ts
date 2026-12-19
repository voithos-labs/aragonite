// Miss: every suite ran the repo's one pinned Svelte, so a newer one the peer range admits went unseen.
import { expect, test } from '@playwright/test';

for (const mode of ['reading', 'live']) {
	test(`the host's own {#if} draws beside a drawn block, in ${mode} mode`, async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		await page.goto(`/${mode}`);

		await expect.soft(page.locator('.footnote-def')).toHaveCount(2);
		expect(errors, 'the page threw').toEqual([]);
		await expect(page.locator('header')).toHaveAttribute('data-stage', 'mounted');
		const toggle = page.getByTestId('toggle');
		await expect(toggle).toHaveText('off');
		await toggle.click();
		await expect(toggle).toHaveText('on');
	});
}
