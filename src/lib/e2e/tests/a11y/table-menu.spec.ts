import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { skipUnlessSupported } from '../../browser-engine';
import { edgeKey, listEdgeKey } from '../../platform-keys';
import { runColumnCommand } from '../../table-columns';
import { TABLE_2X2 as TABLE } from '../../test-content';
import { boxesOf, dragBetweenBoxes } from '../blocks/table/helpers';

test.describe('table action menu: keyboard + announcements', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument(TABLE);
	});

	test('Shift+F10 opens the menu at the focused cell and focuses an enabled item', async ({
		page
	}) => {
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press('Shift+F10');

		await expect(page.getByRole('menu')).toBeVisible();
		await expect(page.locator('[role="menu"] :focus')).toHaveCount(1);
		await expect(page.locator('[role="menuitem"]:focus')).not.toBeDisabled();
	});

	test('the ContextMenu key opens the menu at the focused cell', async ({ page }) => {
		skipUnlessSupported(page, 'contextMenuKey');
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press('ContextMenu');

		await expect(page.getByRole('menu')).toBeVisible();
		await expect(page.locator('[role="menuitem"]:focus')).not.toBeDisabled();
	});

	test('arrow keys move between items and Enter invokes; the menu closes after', async ({
		page
	}) => {
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press('Shift+F10');
		// Paste (the first enabled stop) → Paste as plain text → Row → Column → Delete row.
		for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');

		await expect(page.getByRole('menu')).toHaveCount(0);
	});

	test('Escape closes the menu and returns focus to the cell', async ({ page }) => {
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press('Shift+F10');
		await expect(page.getByRole('menu')).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);

		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('Z');
	});

	test('Escape keeps the selection the menu opened over, so typing replaces it', async ({
		page
	}) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| hello | x |\n');
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('Shift+F10');
		await expect(page.getByRole('menu')).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('| heZo | x |');
	});

	// Pressed before the first cell's text, the drag leaves that cell's own range over all of it,
	// which is not the selection the rectangle holds.
	test('Escape over a cell rectangle lands a caret, leaving the first cell its text', async ({
		page
	}) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n');
		const cells = page.locator('.table-cell');
		const [first, last] = await boxesOf(cells.nth(2), cells.nth(5));
		const press = { x: first.x + 4, y: first.y + first.height / 2, width: 0, height: 0 };
		await dragBetweenBoxes(page, press, last);
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('Shift+F10');
		await expect(page.getByRole('menu')).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('| Zone | two |');
	});

	// Each step opens the menu fresh from the same cell: Escape returns to the cell, so the next
	// Shift+F10 opens it again on its first enabled item.
	test('Tab and Shift+Tab stay within the open menu, and ArrowUp from the first item wraps', async ({
		page
	}) => {
		const cell = page.locator('.table-cell').nth(2);
		const inMenu = page.locator('[role="menu"] :focus');

		await test.step('Tab keeps focus within the open menu', async () => {
			await cell.click();
			await page.keyboard.press('Shift+F10');

			await page.keyboard.press('Tab');
			await page.keyboard.press('Tab');
			await expect(inMenu).toHaveCount(1);
		});

		await test.step('Shift+Tab keeps focus within the open menu', async () => {
			await page.keyboard.press('Escape');
			await cell.click();
			await page.keyboard.press('Shift+F10');

			await page.keyboard.press('Shift+Tab');
			await page.keyboard.press('Shift+Tab');
			await expect(inMenu).toHaveCount(1);
		});

		await test.step('ArrowUp from the first item wraps to the last stop', async () => {
			await page.keyboard.press('Escape');
			await cell.click();
			await page.keyboard.press('Shift+F10');

			// Roving focus opens on the first enabled item; ArrowUp wraps to the last
			// stop, which is the right segment of the alignment trio.
			await page.keyboard.press('ArrowUp');
			await expect(inMenu).toHaveAttribute('aria-label', 'Right');
		});
	});

	test('Row flyout opens with Right, skips a disabled item, closes with Left', async ({ page }) => {
		// First body row: "Move row up" is disabled (a body row can't cross the fixed
		// header) yet sits between two enabled items, so arrow nav must step over it.
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press('Shift+F10');

		const focused = page.locator('[role="menu"] :focus');
		await page.keyboard.press('ArrowDown'); // Paste → Paste as plain text
		await page.keyboard.press('ArrowDown'); // → Row
		await expect(focused).toHaveText('Row');
		await page.keyboard.press('ArrowRight'); // opens the Row flyout on its first item
		await expect(page.getByRole('menuitem', { name: 'Move row up' })).toBeDisabled();
		await expect(focused).toHaveText('Insert row above');
		await page.keyboard.press('ArrowDown');
		await expect(focused).toHaveText('Insert row below');
		await page.keyboard.press('ArrowDown'); // skips the disabled "Move row up"
		await expect(focused).toHaveText('Move row down');
		await page.keyboard.press('ArrowLeft'); // back to the group row, flyout gone
		await expect(focused).toHaveText('Row');
		await expect(page.getByRole('menuitem', { name: 'Insert row above' })).toHaveCount(0);
	});

	test('Left/Right arrows move focus within the alignment trio', async ({ page }) => {
		await page.locator('.table-cell').nth(3).click({ button: 'right' }); // body cell, column B
		await expect(page.getByRole('menu')).toBeVisible();

		const focused = page.locator('[role="menu"] :focus');
		await page.keyboard.press(listEdgeKey('last')); // last stop = the right alignment segment
		await expect(focused).toHaveAttribute('aria-label', 'Right');
		await page.keyboard.press('ArrowLeft');
		await expect(focused).toHaveAttribute('aria-label', 'Center');
		await page.keyboard.press('ArrowLeft');
		await expect(focused).toHaveAttribute('aria-label', 'Left');
		await page.keyboard.press('ArrowRight');
		await expect(focused).toHaveAttribute('aria-label', 'Center');
	});

	test('inserting a column announces it in the live region', async ({ page }) => {
		await page.locator('.table-cell').nth(0).click();
		await runColumnCommand(page, 'Insert column right');

		await expect(page.locator('.editor-sr-live-reorder')).toHaveText(/insert/i);
	});

	test('a Row flyout move announces the new position in the live region', async ({ page }) => {
		await page.locator('.table-cell').nth(2).click({ button: 'right' }); // first body row
		await page.getByRole('menuitem', { name: 'Row', exact: true }).hover();
		await page.getByRole('menuitem', { name: 'Move row down' }).click();

		await expect(page.locator('.editor-sr-live-reorder')).toHaveText(
			'Moved row to position 2 of 2'
		);
	});

	test('deleting a row announces it in the live region', async ({ page }) => {
		await page.locator('.table-cell').nth(2).click(); // first body row
		await page.keyboard.press('ControlOrMeta+Shift+Backspace');

		await expect(page.locator('.editor-sr-live-reorder')).toHaveText(/delet/i);
	});
});
