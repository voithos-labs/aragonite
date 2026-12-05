import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { keylessEdit } from '../../insert-text';

/**
 * Backspace in an empty first paragraph removes it and lands where Delete would, by key and by a
 * soft keyboard (`requirements/text-editing/backspace-empty-first-line.md`).
 */

interface Row {
	name: string;
	source: string;
	after: string;
	caret: { path: number[]; offset: number };
	/** The bytes once `Q` is typed at the caret. */
	typed: string;
}

const ROWS: Row[] = [
	{
		name: 'above a paragraph',
		source: '\nnext\n',
		after: 'next\n',
		caret: { path: [0], offset: 0 },
		typed: 'Qnext\n'
	},
	{
		name: 'above a heading, past its marker',
		source: '\n# Head\n',
		after: '# Head\n',
		caret: { path: [0], offset: 2 },
		typed: '# QHead\n'
	},
	{
		name: 'above a list',
		source: '\n- a\n- b\n',
		after: '- a\n- b\n',
		caret: { path: [0, 0, 0], offset: 0 },
		typed: '- Qa\n- b\n'
	},
	{
		name: 'above a task list',
		source: '\n- [ ] a\n',
		after: '- [ ] a\n',
		caret: { path: [0, 0, 0], offset: 0 },
		typed: '- [ ] Qa\n'
	},
	{
		name: 'above a table',
		source: '\n| a | b |\n| - | - |\n| c | d |\n',
		after: '| a | b |\n| - | - |\n| c | d |\n',
		caret: { path: [0, 0, 0], offset: 0 },
		typed: '| Qa | b |\n| - | - |\n| c | d |\n'
	},
	{
		name: 'above a code block',
		source: '\n```\ncode\n```\n',
		after: '```\ncode\n```\n',
		caret: { path: [0], offset: 4 },
		typed: '```\nQcode\n```\n'
	},
	{
		name: 'above a quote',
		source: '\n> quote\n',
		after: '> quote\n',
		caret: { path: [0, 0], offset: 0 },
		typed: '> Qquote\n'
	},
	{
		name: 'above a divider, which Delete focuses whole',
		source: '\n---\n\nafter\n',
		after: '---\n\nafter\n',
		caret: { path: [0], offset: 0 },
		typed: '---\n\nQ\n\nafter\n'
	},
	{
		name: 'the first of two empty lines',
		source: '\n\nnext\n',
		after: '\nnext\n',
		caret: { path: [0], offset: 0 },
		typed: 'Q\n\nnext\n'
	},
	{
		name: 'a line of spaces above a paragraph',
		source: '   \nnext\n',
		after: 'next\n',
		caret: { path: [0], offset: 0 },
		typed: 'Qnext\n'
	},
	{
		name: 'a line of four spaces, whose join would indent the paragraph into code',
		source: '    \nnext\n',
		after: 'next\n',
		caret: { path: [0], offset: 0 },
		typed: 'Qnext\n'
	},
	{
		name: 'a line holding a tab',
		source: '\t\nnext\n',
		after: 'next\n',
		caret: { path: [0], offset: 0 },
		typed: 'Qnext\n'
	},
	{
		name: 'a line of spaces above an empty line',
		source: ' \n\nnext\n',
		after: '\nnext\n',
		caret: { path: [0], offset: 0 },
		typed: 'Q\n\nnext\n'
	},
	{
		name: 'a CRLF line above a paragraph',
		source: '\r\nnext\r\n',
		after: 'next\r\n',
		caret: { path: [0], offset: 0 },
		typed: 'Qnext\r\n'
	},
	{
		name: 'a CRLF line above a heading',
		source: '\r\n# Head\r\n',
		after: '# Head\r\n',
		caret: { path: [0], offset: 2 },
		typed: '# QHead\r\n'
	}
];

type Route = 'key' | 'soft keyboard' | 'android';

/** Backspace as `route` sends it: the key, the `beforeinput` alone, or after the keydown naming no
 *  key Android's keyboards send first. */
async function backspace(page: Page, route: Route): Promise<void> {
	if (route === 'key') return page.keyboard.press('Backspace');
	if (route === 'android')
		await page.evaluate(() => {
			const init = { key: 'Unidentified', keyCode: 229, bubbles: true, cancelable: true };
			document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', init));
		});
	await keylessEdit(page, 'delete');
}

const escaped = (source: string) => JSON.stringify(source);

async function expectSource(editor: EditorPage, source: string): Promise<void> {
	await expect.poll(async () => escaped(await editor.bridge.getSource())).toBe(escaped(source));
}

async function expectCaret(editor: EditorPage, caret: Row['caret']): Promise<void> {
	await expect.poll(async () => (await editor.bridge.getSelectionPaths())?.focus).toEqual(caret);
}

for (const mode of ['live', 'source'] as const) {
	test.describe(`Backspace in an empty first line, ${mode} mode`, () => {
		let editor: EditorPage;

		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto();
			await editor.setPresentationMode(mode);
		});

		for (const route of ['key', 'soft keyboard', 'android'] as const) {
			for (const row of ROWS) {
				test(`${row.name}, by ${route}`, async ({ page }) => {
					await editor.loadContent(row.source);
					await editor.focusBlockAtPath([0], 0);
					await backspace(page, route);
					await expectSource(editor, row.after);
					await expectCaret(editor, row.caret);
					await page.keyboard.type('Q');
					await expectSource(editor, row.typed);

					await editor.loadContent(row.source);
					await editor.focusBlockAtPath([0], 0);
					await backspace(page, route);
					await expectSource(editor, row.after);
					await editor.undo();
					await expectSource(editor, row.source);
					await expectCaret(editor, { path: [0], offset: 0 });
					await editor.redo();
					await expectSource(editor, row.after);
					await expectCaret(editor, row.caret);
				});
			}
		}

		// Miss-analysis: every row was a few lines long, so the first line never went with the blocks
		// below it windowed out.
		test('in a windowed document, the line goes and comes back by undo and redo', async ({
			page
		}) => {
			const body = Array.from({ length: 400 }, (_, i) => `p${i}\n`).join('\n');
			await editor.loadContent(`\n${body}`);
			await expect(page.locator('.vr-spacer').first()).toBeAttached();
			await editor.focusBlockAtPath([0], 0);
			await page.keyboard.press('Backspace');
			await expectSource(editor, body);
			await expectCaret(editor, { path: [0], offset: 0 });
			await editor.undo();
			await expectSource(editor, `\n${body}`);
			await editor.redo();
			await expectSource(editor, body);
			await expectCaret(editor, { path: [0], offset: 0 });
			await page.keyboard.type('Q');
			await expectSource(editor, `Q${body}`);
		});

		test('the only block stays', async ({ page }) => {
			await editor.loadContent('');
			await editor.focusBlockAtPath([0], 0);
			await page.keyboard.press('Backspace');
			await editor.waitForRenderFlush();
			expect(await editor.bridge.getBlockCount()).toBe(1);
			expect(await editor.bridge.getSource()).toMatch(/^\n?$/);
		});

		test('a first paragraph with text keeps its text', async ({ page }) => {
			await editor.loadContent('only\n\ntail\n');
			await editor.focusBlockAtPath([0], 0);
			await page.keyboard.press('Backspace');
			await editor.waitForRenderFlush();
			expect(await editor.bridge.getSource()).toBe('only\n\ntail\n');
		});
	});
}
