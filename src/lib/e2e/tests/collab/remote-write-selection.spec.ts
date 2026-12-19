import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';
import { EditorPage } from '../../editor-page';

// A write the person didn't make keeps their selection (`/test/collab`, and `/test/editor` for a
// host draft at the gap caret). Requirements: `requirements/collab/remote-write-selection.md`.

type Change = { from: number; to: number; insert: string };

const text = (page: Page) => page.evaluate(() => (window as any).__test.text('a') as string);
const peer = (page: Page, ...writes: Change[][]) =>
	page.evaluate(
		(all) => all.forEach((changes) => (window as any).__test.peer('a', changes)),
		writes
	);

test.describe('a peer write', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/collab');
	});

	for (const [name, keys] of [
		[
			'forward',
			['ArrowLeft', 'ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight']
		],
		['backward', ['ArrowRight', 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowLeft']]
	] as const) {
		test(`keeps a range held ${name} across paragraphs`, async ({ page }) => {
			await clickInPlace(page.getByTestId('editor-a').getByText('Alpha paragraph'));
			await page.keyboard.press(edgeKey('lineEnd'));
			for (const key of keys) await page.keyboard.press(key);
			await peer(page, [{ from: 0, to: 0, insert: 'Peer\n\n' }]);
			await page.keyboard.type('Z');
			await expect.poll(() => text(page)).toBe('Peer\n\n# Notes\n\nAlpha paragraZBeta paragraph\n');
		});
	}

	test('in a table cell, twice in one task, keeps the caret after both', async ({ page }) => {
		const source = 'x\n\n| a | two |\n| - | - |\n| c | d |\n';
		await page.evaluate((t) => (window as any).__test.source(t), source);
		await clickInPlace(page.getByTestId('editor-a').getByText('two'));
		await page.keyboard.press(edgeKey('lineEnd'));
		const at = source.indexOf('two');
		await peer(
			page,
			[{ from: at, to: at, insert: 'A' }],
			[{ from: at + 1, to: at + 1, insert: 'B' }]
		);
		await page.keyboard.type('Q');
		await expect.poll(() => text(page)).toBe(source.replace('two', 'ABtwoQ'));
	});
});

test('a host draft with no caret keeps the gap caret between two code blocks', async ({ page }) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent('```\na\n```\n\n```\nb\n```\n');
	await page.locator('[data-block-path="[1]"] [contenteditable]').first().click();
	await page.keyboard.press(edgeKey('blockStart'));
	await page.keyboard.press('ArrowLeft');
	await expect.poll(() => editor.bridge.getGapCaret()).toEqual({ parentPath: [], index: 1 });
	await page.evaluate(() => (window as any).__test.hostReplace(0, 0, '---\n\n'));
	await expect.poll(() => editor.bridge.getGapCaret()).toEqual({ parentPath: [], index: 2 });
});
