import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';

// Requirements: `e2e/requirements/selection/range-from-atom.md`.

interface Row {
	name: string;
	source: string;
	/** Where the Shift+click puts the range's end: a block's path and a raw offset in it. */
	end: [number[], number];
	keys: string[];
	/** The bytes after the keys and then `x`. */
	lettered: string;
}

const LIST = '- a\n- ***\n- # head\n- last\n';
const ROWS: Row[] = [
	{
		name: 'a letter over a divider item and the next item',
		source: LIST,
		end: [[0, 2, 0], 6],
		keys: ['Q'],
		lettered: '- a\n- Qx\n- last\n'
	},
	{
		name: 'Enter over a divider item and the next item',
		source: LIST,
		end: [[0, 2, 0], 6],
		keys: ['Enter'],
		lettered: '- a\n- \n- x\n- last\n'
	},
	{
		name: 'a letter from a divider into a list item',
		source: 'before\n\n***\n\n- first\n- second\n',
		end: [[2, 0, 0], 2],
		keys: ['Q'],
		lettered: 'before\n\n- Qxrst\n- second\n'
	},
	{
		name: 'Delete from a divider into a quote',
		source: 'before\n\n***\n\n> first\n\nafter\n',
		end: [[2, 0], 2],
		keys: ['Delete'],
		lettered: 'before\n\n> xrst\n\nafter\n'
	}
];

test.describe('a range from a divider keeps the item it starts in and the container it enters', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const row of ROWS)
		for (const mode of ['source', 'live'] as const) {
			test(`${row.name} (${mode})`, async ({ page }) => {
				await editor.setPresentationMode(mode);
				await editor.loadContent(row.source);
				await editor.holdBlockWhole('.thematic-break-block');
				await editor.shiftClickBlock(...row.end);

				for (const key of row.keys)
					if (key.length === 1) await editor.typeSlowly(key);
					else await page.keyboard.press(key);
				await editor.typeSlowly('x');

				await expect.poll(() => editor.bridge.getSource()).toBe(row.lettered);
				expect(await editor.parseConverged()).toBe(true);
			});
		}
});
