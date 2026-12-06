import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { wholeBlockInput } from '../../whole-block-input';
import { findInput } from './helpers';

// Closing the find bar puts the selection back, whichever way it closes
// (requirements/search/close-keeps-the-hold.md).

const DOC = 'above\n\n---\n\nbelow\n';

async function closeBar(editor: EditorPage, how: string): Promise<void> {
	if (how === 'Escape') await editor.page.keyboard.press('Escape');
	else await editor.page.getByRole('button', { name: 'Close search' }).click();
	await expect(findInput(editor.page)).toHaveCount(0);
}

test.describe('the find bar over a block with no text', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(DOC);
	});

	for (const how of ['Escape', 'the close button']) {
		test(`a rule held whole comes back held after ${how}`, async ({ page }) => {
			await editor.holdBlockWhole('.thematic-break-block');
			await page.keyboard.press('ControlOrMeta+f');
			await expect(findInput(page)).toBeFocused();

			await closeBar(editor, how);
			await editor.waitForCrossBlock(true);
			await expect(page.locator('.editor > [data-whole-block-input]')).toBeFocused();
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals('above\n\nm\n\nbelow\n');
		});
	}

	test('a focused rule has focus again after Escape', async ({ page }) => {
		await page.locator('.thematic-break-rule').click();
		await page.keyboard.press('ControlOrMeta+f');
		await expect(findInput(page)).toBeFocused();

		await closeBar(editor, 'Escape');
		await expect(wholeBlockInput(page.locator('.thematic-break-block'))).toBeFocused();
		await editor.typeSlowly('m');
		await editor.bridge.waitForSourceEquals('above\n\n---\n\nm\n\nbelow\n');
	});
});
