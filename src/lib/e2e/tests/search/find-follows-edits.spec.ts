import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { count, openFind, overlays, typeQuery } from './helpers';

const DOC = ['cat one', 'two', 'cat three cat', 'four'].join('\n\n') + '\n';

/** How many times `cat` stands in the document's text now, matched as the bar matches it. */
const catsInSource = (page: Page): Promise<number> =>
	page.evaluate(() => ((window as any).__test.getSource() as string).match(/cat/gi)?.length ?? 0);

/** Throws unless the tally and the painted marks both count every `cat` in the document. */
async function expectEveryCat(page: Page): Promise<void> {
	const cats = await catsInSource(page);
	await expect(count(page)).toHaveText(new RegExp(`of\\s+${cats}$`));
	await expect(overlays(page)).toHaveCount(cats);
}

async function openOnCat(page: Page): Promise<EditorPage> {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent(DOC);
	await openFind(editor);
	await typeQuery(editor, 'cat');
	await expectEveryCat(page);
	return editor;
}

test('the find bar counts and marks every match through typing, splits, joins and undo', async ({
	page
}) => {
	const editor = await openOnCat(page);
	await editor.focusBlockEnd(1);
	await page.keyboard.type(' cat');
	await expectEveryCat(page);
	await editor.focusBlock(2, 'cat three'.length);
	await page.keyboard.press('Enter');
	await expectEveryCat(page);
	await page.keyboard.press('Backspace');
	await expectEveryCat(page);
	await editor.undo();
	await expectEveryCat(page);
	await editor.undo();
	await expectEveryCat(page);
});

test('the find bar counts and marks every match through a paste of blocks and a move', async ({
	page
}) => {
	const editor = await openOnCat(page);
	await editor.focusBlockEnd(3);
	await editor.seedClipboard('cat a\n\nb cat cat');
	await editor.paste();
	await expectEveryCat(page);
	await editor.focusBlockEnd(0);
	await page.keyboard.press('Alt+ArrowDown');
	await expectEveryCat(page);
});
