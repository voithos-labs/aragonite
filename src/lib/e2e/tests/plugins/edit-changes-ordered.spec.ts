import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { edgeKey } from '../../platform-keys';

/**
 * What a host relaying `edit` reads after an Enter in an ordered list
 * (requirements/plugins/edit-changes-ordered.md): the renumbered markers and the new item, never
 * the text of an item the Enter only renumbered.
 */

type Heard = { before: string; changes: { from: number; to: number; insert: string }[] };

test.describe('edit changes in an ordered list', () => {
	test('an Enter after the first item and its undo leave the items below untouched', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent('1. a\n2. b\n3. c\n');
		await editor.clickBlockAtPath([0, 0, 0], 0);
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.evaluate(() => (window as any).__test.edits.start());

		await page.keyboard.press('Enter');
		await editor.waitForRenderFlush();
		await editor.undo();
		await editor.waitForRenderFlush();

		const heard: Heard[] = await page.evaluate(() => (window as any).__test.edits.stop());
		expect(heard).toHaveLength(2);
		for (const { before, changes } of heard) {
			const b = before.indexOf('b');
			expect(changes.filter((c) => c.from <= b && b < c.to)).toEqual([]);
		}
		expect(heard[0].changes).toEqual([
			{ from: 5, to: 5, insert: '2. \n' },
			{ from: 5, to: 6, insert: '3' },
			{ from: 10, to: 11, insert: '4' }
		]);
	});
});
