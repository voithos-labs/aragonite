import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { edgeKey } from '../../../platform-keys';
import { clickInPlace } from '../../../click-in-place';

const FIXTURE = `Above paragraph.

| A | B | C |
| --- | --- | --- |
| 1 | 2 | 3 |
| 4 | 5 | 6 |

Below paragraph.
`;

test.describe('table block: delete + undo + arrow navigation', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(FIXTURE);
	});

	test('after delete-table-then-undo, ArrowDown from above can enter the table', async ({
		page
	}) => {
		// Ctrl+A steps from cell to table to document; the second gives the table-wide selection
		// that Backspace deletes.
		await page.locator('.table-cell').nth(4).click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('ControlOrMeta+a');
		expect(await editor.bridge.ownsRange()).toBe(true);

		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceNotContains('| A | B | C |');

		await editor.undo();
		await editor.bridge.waitForSourceContains('| A | B | C |');

		// The undo puts the document-wide range back, whose paint takes the click.
		await clickInPlace(page.locator('[contenteditable="true"]', { hasText: 'Above paragraph' }));
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('ArrowDown');
		await page.keyboard.type('X');

		const after = await editor.bridge.getSource();
		// X must land somewhere inside the table, header or body. ArrowDown from
		// above with a sticky x lands at row 0, the header, per `focusAtColumn`.
		const cells = ['A', 'B', 'C', '1', '2', '3', '4', '5', '6'];
		const hitTable = cells.some((c) => after.includes(`| X${c}`) || after.includes(`| ${c}X`));
		expect(hitTable, `Expected X in some table cell. Got source:\n${after}`).toBe(true);
	});
});
