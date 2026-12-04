import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import type { PresentationMode } from '../../../../presentation-mode';

// Enter before a lazy line moves that line out of the quote; the next letter lands at its start.

const ROWS: [name: string, source: string, leaf: number[], after: string][] = [
	['a lazy line leaves the quote', '> text\nlazy\n', [0, 0], '> text\n>\nqlazy\n'],
	['two quotes deep', '> > text\n> lazy\n', [0, 0, 0], '> > text\n> >\n> qlazy\n'],
	['the line carrying its marker stays', '> text\n> lazy\n', [0, 0], '> text\n>\n> qlazy\n']
];

for (const mode of ['live', 'source'] as PresentationMode[]) {
	test.describe(`Enter before a lazy line, ${mode}`, () => {
		for (const [name, source, leaf, after] of ROWS) {
			test(name, async ({ page }) => {
				const editor = new EditorPage(page);
				await editor.goto();
				await editor.setPresentationMode(mode);
				await editor.loadContent(source);
				await editor.focusBlockAtPath(leaf, 4);

				await page.keyboard.press('Enter');
				await page.keyboard.type('q');

				await expect.poll(() => editor.bridge.getSource()).toBe(after);
			});
		}
	});
}
