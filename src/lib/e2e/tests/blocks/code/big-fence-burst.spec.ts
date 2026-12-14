import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { attachIme } from '../../../simulation/ime';
import { endTypingBatch } from '../../../typing-batch';

// A fence too big to colour within half a frame. Every page holds its typing bursts open until
// `endTypingBatch`, so a key's moved colours stay on screen until the spec ends the burst.
const LINES = 2000;
const line = (i: number) => `const value${i} = compute(${i}, "row");`;
const SOURCE =
	'```js\n' + Array.from({ length: LINES }, (_, i) => line(i)).join('\n') + '\n```\n\nafter\n';
const FIRST_LINE = SOURCE.indexOf(line(0));

const park = (page: Page, offset: number) =>
	page.evaluate((at) => (window as any).__test.parkCaretInBlockComponent([0], at), offset);

test.describe('colours in a big fence while typing', () => {
	let editor: EditorPage;
	// The first run of lines; once `/*` opens line 1, the exact colours hold no keyword there.
	const keywords = () =>
		editor
			.getBlock(0)
			.locator(':scope > span:not([class]) > span')
			.first()
			.locator('.code-tok-keyword');

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await editor.loadContent(SOURCE);
		await park(page, FIRST_LINE);
	});

	test('a burst draws the moved colours, and the exact ones when it ends', async ({ page }) => {
		await editor.typeSlowly('/* ');
		await editor.bridge.waitForSourceContains(`/* ${line(0)}`);
		expect(await keywords().count()).toBeGreaterThan(10);
		await endTypingBatch(page);
		await expect(keywords()).toHaveCount(0);
	});

	test('a paste colours exactly at once', async () => {
		await editor.seedClipboard('/* ');
		await editor.paste();
		await editor.bridge.waitForSourceContains(`/* ${line(0)}`);
		await expect(keywords()).toHaveCount(0);
	});

	test('an undo colours exactly at once', async ({ page }) => {
		await editor.typeSlowly('/* ');
		await endTypingBatch(page);
		await expect(keywords()).toHaveCount(0);
		await editor.undo();
		await editor.bridge.waitForSourceContains(`\`\`\`js\n${line(0)}`);
		await expect(keywords().first()).toBeVisible();
	});

	test('a burst ending after focus has left lands the exact colours', async ({ page }) => {
		await editor.typeSlowly('/* ');
		await editor.focusBlockEnd(1);
		await endTypingBatch(page);
		await expect(keywords()).toHaveCount(0);
	});

	test('a burst ending mid-composition lands after the commit', async ({ page }) => {
		const ime = await attachIme(page);
		await editor.typeSlowly('/* ');
		await ime.compose('か');
		await endTypingBatch(page);
		await ime.commit('漢');
		await editor.bridge.waitForSourceContains(`/* 漢${line(0)}`);
		await endTypingBatch(page);
		await expect(keywords()).toHaveCount(0);
	});
});
