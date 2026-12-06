import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import {
	count,
	findInput,
	openFind,
	openReplace,
	overlays,
	replaceInput,
	typeQuery
} from './helpers';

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

/* ---- Kept matches equal a fresh search ---- */

/** Throws unless the tally and the marks equal what the bar finds once closed and opened again,
 *  which matches the whole document afresh. */
async function expectFresh(editor: EditorPage): Promise<void> {
	const { page } = editor;
	await expect(count(page)).toHaveText(/of\s+\d+$|No results/);
	const total = /of\s+(\d+)$/.exec(await count(page).innerText())?.[1];
	const marks = await overlays(page).count();
	await page.keyboard.press('Escape');
	await findInput(page).waitFor({ state: 'hidden' });
	await page.keyboard.press('ControlOrMeta+f');
	await findInput(page).waitFor({ state: 'visible' });
	await expect(count(page)).toHaveText(total ? new RegExp(`of\\s+${total}$`) : 'No results');
	await expect(overlays(page)).toHaveCount(marks);
}

/** Runs `gesture`, then undo and redo, checking the bar against a fresh search after each. */
async function throughUndo(editor: EditorPage, gesture: () => Promise<void>): Promise<void> {
	await gesture();
	await expectFresh(editor);
	for (const key of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
		await editor.focusBlockStart(0);
		await editor.page.keyboard.press(key);
		await expectFresh(editor);
	}
}

interface Row {
	name: string;
	doc: string;
	query: string;
	toggles?: string[];
	gesture: (editor: EditorPage) => Promise<void>;
}

const ROWS: Row[] = [
	{
		name: 'Enter in a block, undone and redone',
		doc: DOC,
		query: 'cat',
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlock(2, 'cat thr'.length);
				await e.page.keyboard.press('Enter');
			})
	},
	{
		name: 'Backspace joining two blocks, undone and redone',
		doc: DOC,
		query: 'cat',
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlockStart(2);
				await e.page.keyboard.press('Backspace');
			})
	},
	{
		name: 'a paste of several blocks, undone and redone',
		doc: DOC,
		query: 'cat',
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlock(1, 1);
				await e.seedClipboard('cat a\n\nb cat\n\ncat c cat\n\nd');
				await e.paste();
			})
	},
	{
		name: 'a cut across blocks, undone and redone',
		doc: DOC,
		query: 'cat',
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlock(0, 2);
				await e.page.keyboard.press('Shift+ArrowDown');
				await e.page.keyboard.press('Shift+ArrowDown');
				await e.page.keyboard.press('ControlOrMeta+x');
			})
	},
	{
		name: 'a block moved down, undone and redone',
		doc: DOC,
		query: 'cat',
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlockEnd(0);
				await e.page.keyboard.press('Alt+ArrowDown');
			})
	},
	{
		name: 'typing in a table cell',
		doc: 'cat\n\n| a | b |\n| --- | --- |\n| one cat | two |\n\ncat\n',
		query: 'cat',
		gesture: async (e) => {
			await e.focusBlockAtPath([1, 1, 1], 3);
			await e.page.keyboard.type(' cat');
			await expectFresh(e);
		}
	},
	{
		name: 'Enter and typing in a quote inside a list',
		doc: 'cat\n\n- item\n  > cat quoted cat\n\ncat\n',
		query: 'cat',
		gesture: async (e) => {
			await e.focusBlockAtPath([1, 0, 1, 0], 'cat quo'.length);
			await e.page.keyboard.press('Enter');
			await e.page.keyboard.type('cat ');
			await expectFresh(e);
		}
	},
	{
		name: 'typing in a document with CRLF line ends',
		doc: 'cat one\r\n\r\ntwo cat\r\n\r\nthree\r\n',
		query: 'cat',
		gesture: async (e) => {
			await e.focusBlockEnd(2);
			await e.page.keyboard.type(' cat');
			await e.page.keyboard.press('Enter');
			await expectFresh(e);
		}
	},
	{
		name: 'case folds that change length or read context',
		doc: 'İstanbul is\n\nStraße STRASSE\n\nΟΔΟΣ οδος\n',
		query: 'i',
		gesture: async (e) => {
			await e.focusBlockEnd(1);
			await e.page.keyboard.type(' İi ß');
			await e.focusBlockEnd(2);
			await e.page.keyboard.type(' ΟΔΟΣ');
			await expectFresh(e);
			await findInput(e.page).fill('οδοσ');
			await expectFresh(e);
			await findInput(e.page).fill('ss');
			await expectFresh(e);
		}
	},
	{
		name: 'whole word, as a word grows past a match',
		doc: 'cat cat\n\nconcat cat\n',
		query: 'cat',
		toggles: ['Whole word'],
		gesture: async (e) => {
			await e.focusBlockEnd(0);
			await e.page.keyboard.type('s');
			await expectFresh(e);
		}
	},
	{
		name: 'a regex anchored at a line start, as Enter splits before a match',
		doc: 'cat a\n\nb cat\n',
		query: '^cat',
		toggles: ['Regex'],
		gesture: (e) =>
			throughUndo(e, async () => {
				await e.focusBlock(1, 2);
				await e.page.keyboard.press('Enter');
			})
	}
];

for (const row of ROWS) {
	test(`the find bar matches as a fresh search does: ${row.name}`, async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(row.doc);
		await openFind(editor);
		for (const toggle of row.toggles ?? []) {
			await page.getByRole('button', { name: toggle }).click();
		}
		await findInput(page).fill(row.query);
		await expectFresh(editor);
		await row.gesture(editor);
	});
}

test('Replace pressed three times in one task rewrites each match once', async ({ page }) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent('cat cat cat\n\ncat\n');
	await openReplace(editor);
	await findInput(page).fill('cat');
	await replaceInput(page).fill('lion');
	const replace = page.getByRole('button', { name: 'Replace', exact: true });
	await expect(count(page)).toHaveText(/1\s+of\s+4/);
	await expect(replace).toBeEnabled();
	// Three clicks in one task, so each Replace reads its match before the last one's flush ends.
	await replace.evaluate((button: HTMLElement) => {
		for (let i = 0; i < 3; i++) button.click();
	});
	await editor.bridge.waitForSourceContains('lion lion lion');
	expect(await editor.bridge.getSource()).toBe('lion lion lion\n\ncat\n');
});

test('Replace All straight after typing a match rewrites it too', async ({ page }) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent('cat one\n\ntwo\n\nthree\n');
	await openReplace(editor);
	await findInput(page).fill('cat');
	await replaceInput(page).fill('lion');
	await editor.focusBlockEnd(1);
	await page.keyboard.type(' cat');
	await page.getByRole('button', { name: 'All', exact: true }).click();
	await editor.bridge.waitForSourceNotContains('cat');
	expect(await editor.bridge.getSource()).toBe('lion one\n\ntwo lion\n\nthree\n');
});
