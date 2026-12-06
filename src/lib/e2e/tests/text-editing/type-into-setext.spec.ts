import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { attachIme } from '../../simulation/ime';
import { edgeKey } from '../../platform-keys';

// Typing into a setext heading keeps its underline. The page draws the underline as a marker, so
// the text the block reads back from its DOM carries it once
// (`requirements/text-editing/type-into-setext.md`).

async function open(page: Page, mode: 'source' | 'live', doc: string): Promise<EditorPage> {
	const ep = new EditorPage(page);
	await ep.goto(mode === 'live' ? '?presentationMode=live' : '');
	await ep.loadContent(doc);
	return ep;
}

const kindAt = (page: Page, path: number[]) =>
	page.locator(`[data-block-path='${JSON.stringify(path)}']`).getAttribute('data-block-kind');

// Polled rather than waited on, so a red prints the bytes the editor wrote.
for (const mode of ['source', 'live'] as const) {
	test.describe(`${mode} mode: typing into a setext heading`, () => {
		// Only the source row: the live End row below the larger document walks the same keys, and the
		// other underlines are pinned in `setext-dom-read.test.ts`.
		if (mode === 'source') {
			test('End then a character keeps a --- underline', async ({ page }) => {
				const ep = await open(page, mode, 'Plan\n---\n');
				await ep.clickBlockAtPath([0], 1);
				await page.keyboard.press(edgeKey('lineEnd'));
				await page.keyboard.type('s');

				await ep.bridge.expectSource('Plans\n---\n');
				expect(await ep.bridge.getBlockKind(0)).toBe('setextHeading');
			});
		}

		test('Home then a character keeps the underline', async ({ page }) => {
			const ep = await open(page, mode, 'Plan\n---\n');
			await ep.clickBlockAtPath([0], 1);
			await page.keyboard.press(edgeKey('lineStart'));
			await page.keyboard.type('s');

			await ep.bridge.expectSource('sPlan\n---\n');
		});

		test('a heading inside a larger document keeps its underline and its neighbours', async ({
			page
		}) => {
			const ep = await open(page, mode, 'intro\n\nPlan\n===\n\nafter\n');
			await ep.clickBlockAtPath([1], 1);
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.type('s');

			await ep.bridge.expectSource('intro\n\nPlans\n===\n\nafter\n');
		});
	});
}

test.describe('typing into a setext heading: other shapes and routes', () => {
	for (const [label, doc, path, typed] of [
		['a list item', '- Plan\n  ---\n', [0, 0, 0], '- Plans\n  ---\n'],
		['a quote', '> Plan\n> ===\n', [0, 0], '> Plans\n> ===\n']
	] as const) {
		test(`a heading inside ${label} keeps its underline`, async ({ page }) => {
			const ep = await open(page, 'live', doc);
			expect(await kindAt(page, [...path])).toBe('setextHeading');
			await ep.clickBlockAtPath([...path], 2);
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.type('s');

			await ep.bridge.expectSource(typed);
		});
	}

	test('a paste at the title end keeps the underline', async ({ page }) => {
		const ep = await open(page, 'live', 'Plan\n---\n');
		await ep.seedClipboard('ned');
		await ep.clickBlockAtPath([0], 1);
		await page.keyboard.press(edgeKey('lineEnd'));
		await ep.paste();

		await ep.bridge.expectSource('Planned\n---\n');
	});

	test('an IME composition at the title end keeps the underline', async ({ page }) => {
		const ep = await open(page, 'live', 'Plan\n---\n');
		await ep.clickBlockAtPath([0], 1);
		await page.keyboard.press(edgeKey('lineEnd'));
		const ime = await attachIme(page);
		await ime.compose('か');
		await ime.commit('か');

		await ep.bridge.expectSource('Planか\n---\n');
	});

	test('one undo after typing puts the title back and keeps the underline', async ({ page }) => {
		const ep = await open(page, 'live', 'Plan\n---\n');
		await ep.clickBlockAtPath([0], 1);
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.type('s');
		await ep.bridge.expectSource('Plans\n---\n');

		await ep.undo();
		await ep.bridge.expectSource('Plan\n---\n');
	});
});
