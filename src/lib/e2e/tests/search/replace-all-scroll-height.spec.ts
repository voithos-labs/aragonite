import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { clickInPlace } from '../../click-in-place';
import { findInput, openReplace, replaceInput } from './helpers';

// A bounded editor, so its scroll height is the height table's sum.
test.use({ viewport: { width: 1000, height: 700 } });

const LONG = 'a much longer replacement phrase that keeps on going '.repeat(5).trim();
const item = (i: number) => `foo item ${i} with a few words`;
const tail = Array.from({ length: 30 }, (_, i) => `Tail paragraph ${i} after the text.`);
const doc = (blocks: string[]) => [...blocks, ...tail].join('\n\n') + '\n';
const items = Array.from({ length: 300 }, (_, i) => item(i));

const ROWS: Record<string, string> = {
	'a list of 300 items': doc([items.map((line) => `- ${line}`).join('\n')]),
	'a list of 300 items nested in one item': doc([
		['- top', ...items.map((line) => `  - ${line}`)].join('\n')
	]),
	'300 flat paragraphs': doc(items)
};

const scrollHeight = (page: Page) =>
	page.evaluate(() => (document.querySelector('.editor') as HTMLElement).scrollHeight);

for (const [name, source] of Object.entries(ROWS)) {
	test(`Replace All over ${name} below the view leaves the scroll height a fresh load has`, async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.openDocument(source);
		await openReplace(editor);
		await clickInPlace(findInput(page));
		await page.keyboard.type('foo');
		await expect(page.locator('.search-count')).toHaveText(/1\s+of\s+\d+/);
		await replaceInput(page).fill(LONG);
		await clickInPlace(page.getByRole('button', { name: 'All', exact: true }));
		await editor.bridge.waitForSourceNotContains('foo');
		const after = await editor.bridge.getSource();

		const fresh = new EditorPage(await page.context().newPage());
		await fresh.openDocument(after);
		const want = await scrollHeight(fresh.page);
		// Both sides estimate the blocks below the view alike; only the mounted window differs, by
		// measured against estimated heights, which stays well under 2% of a document this long.
		await expect
			.poll(async () => Math.abs((await scrollHeight(page)) - want))
			.toBeLessThanOrEqual(want * 0.02);
	});
}
