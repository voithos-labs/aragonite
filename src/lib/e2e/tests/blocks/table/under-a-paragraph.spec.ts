import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';

// A table right under a line of text reads as that paragraph and then the table, as on GitHub,
// whether it was loaded, typed or pasted, and Enter over it opens a line as it would over a heading.
// Requirements: `e2e/requirements/blocks/table/under-a-paragraph.md`.

const TABLE = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';

test.describe('a table under a paragraph', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
	});

	test('text over a table opens as a paragraph, then the table', async ({ page }) => {
		await editor.openDocument(`some text\n${TABLE}`);

		expect(await editor.bridge.getBlockCount()).toBe(2);
		expect(await editor.bridge.getBlockKind(0)).toBe('paragraph');
		expect(await editor.bridge.getBlockKind(1)).toBe('table');
		await expect(page.locator('.table-cell', { hasText: '1' }).first()).toBeVisible();
	});

	test('finishing a delimiter row under text and a header makes the table', async () => {
		const source = 'text\n| a | b |\n| - |\n';
		await editor.openDocument(source);
		await editor.clickBlockAtPath([0], source.length - 1);

		await editor.typeSlowly(' -');

		await editor.bridge.waitForSourceEquals('text\n| a | b |\n| - | -\n');
		expect(await editor.bridge.getBlockKind(0)).toBe('paragraph');
		expect(await editor.bridge.getBlockKind(1)).toBe('table');
	});

	for (const [name, block] of [
		['a table', TABLE],
		['a heading', '# T\n']
	] as const) {
		test(`Enter at the end of text flush over ${name} opens an empty paragraph between`, async ({
			page
		}) => {
			await editor.openDocument(`a\n${block}`);
			await editor.clickBlockAtPath([0], 1);

			await page.keyboard.press('Enter');
			await editor.typeSlowly('x');

			await editor.bridge.waitForSourceEquals(`a\n\nx\n\n${block}`);
		});
	}

	test('text and table lines pasted into an empty line land as a paragraph and a table', async () => {
		await editor.openDocument('\n');
		await editor.clickBlock(0);
		await editor.seedClipboard('text\n| a |\n| - |\n| 1 |\n');

		await editor.paste();

		await editor.bridge.waitForSourceContains('text\n| a |\n| - |\n| 1 |\n');
		expect(await editor.bridge.getBlockKind(0)).toBe('paragraph');
		expect(await editor.bridge.getBlockKind(1)).toBe('table');
	});
});
