// Exactly one edit event per structural list-context op (Tab / Shift+Tab / Enter mid-item / Enter at
// end), and per Tab or Shift+Tab over a range of items, however many it moves.
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { countEditEvents } from './helpers';
import { nextRow } from '../../presentation/helpers';
import { edgeKey, extendKey } from '../../../platform-keys';

test.describe('one edit event per structural list op', () => {
	test('Tab, Shift+Tab, Enter mid-item and Enter at the end each emit exactly one edit event', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto();

		await test.step('Tab on list item (indentItem)', async () => {
			await nextRow(editor, '- Item 1\n- Item 2\n');
			const items = editor.page.locator('.list-item-block [contenteditable="true"]');
			await items.nth(1).click();

			const count = await countEditEvents(editor, async () => {
				await editor.page.keyboard.press('Tab');
				await editor.bridge.waitForSourceMatches(/^\s+- Item 2$/m);
			});

			expect(count).toBe(1);
		});

		await test.step('Shift+Tab on nested item (unindentItem)', async () => {
			await nextRow(editor, '- Item 1\n  - Nested\n- Item 2\n');
			const nested = editor.page.locator(
				'.list-item-content .list-block .list-item-block [contenteditable="true"]'
			);
			await nested.first().click();

			const count = await countEditEvents(editor, async () => {
				await editor.page.keyboard.press('Shift+Tab');
				await editor.bridge.waitForSourceMatches(/^- Nested$/m);
			});

			expect(count).toBe(1);
		});

		await test.step('Enter mid-item (splitItemAtOffset)', async () => {
			await nextRow(editor, '- HelloWorld\n');
			const item = editor.page.locator('[contenteditable="true"]', { hasText: 'HelloWorld' });
			await item.click();
			await editor.page.keyboard.press(edgeKey('lineStart'));
			for (let i = 0; i < 5; i++) await editor.page.keyboard.press('ArrowRight');

			const count = await countEditEvents(editor, async () => {
				await editor.page.keyboard.press('Enter');
				await editor.bridge.waitForSourceContains('- World');
			});

			expect(count).toBe(1);
		});

		await test.step('Enter at end of item (insertItemAfter)', async () => {
			await nextRow(editor, '- Alpha\n- Beta\n');
			const first = editor.page.locator('[contenteditable="true"]', { hasText: 'Alpha' });
			await first.click();
			await editor.page.keyboard.press(edgeKey('lineEnd'));

			const count = await countEditEvents(editor, async () => {
				await editor.page.keyboard.press('Enter');
				await editor.bridge.waitForSourceMatches(/- Alpha\n[\s\S]+?- Beta/);
			});

			expect(count).toBe(1);
		});
	});

	for (const count of [3, 20]) {
		test(`Tab and Shift+Tab over ${count} selected items each emit exactly one edit event`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			await editor.goto();
			const flat = Array.from({ length: count + 1 }, (_, i) => `- i${i}\n`).join('');
			const nested = flat.replace(/\n- (?!i0\b)/g, '\n  - ');
			await editor.loadContent(flat);

			await test.step('Tab nests every item to the end of the document', async () => {
				await editor.focusBlockAtPath([0, 1, 0], 0);
				await editor.page.keyboard.press(extendKey('docEnd'));
				await editor.waitForCrossBlock(true);
				const edits = await countEditEvents(editor, async () => {
					await editor.page.keyboard.press('Tab');
					await editor.bridge.waitForSourceEquals(nested, 10_000);
				});
				expect(edits).toBe(1);
			});

			await test.step('Shift+Tab over the same range lifts every item back', async () => {
				const edits = await countEditEvents(editor, async () => {
					await editor.page.keyboard.press('Shift+Tab');
					await editor.bridge.waitForSourceEquals(flat, 10_000);
				});
				expect(edits).toBe(1);
			});
		});
	}
});
