import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { isChromium } from '../../browser-engine';
import { attachIme } from '../../simulation/ime';
import { DetailsPage, activeBlockPath, capturedErrors } from './details-helpers';

// Sections with no summary, typed by hand and drawn (`requirements/plugins/details-no-summary.md`).

const NONE = '<details open>\n\nbody\n\n</details>\n';
const EMPTY = '<details open>\n<summary></summary>\n\nbody\n\n</details>\n';
const TITLED = '<details open>\n<summary>Sum</summary>\n\nbody\n\n</details>\n';

let editor: DetailsPage;

test.beforeEach(async ({ page }) => {
	editor = new DetailsPage(page);
	await editor.gotoDetails();
});

/** The word painted in front of the summary row, and the row's height. */
async function paintedWord(page: Page): Promise<{ word: string; height: number }> {
	return page.locator('.details-summary').evaluate((el) => ({
		word: getComputedStyle(el, '::before').content,
		height: Math.round(el.getBoundingClientRect().height)
	}));
}

/** Types `lines`, an Enter between each, into an emptied document. */
async function typeLines(page: Page, lines: string[]): Promise<void> {
	await editor.loadContent('\n');
	await editor.clickBlockAtPath([0], 0);
	for (const [i, line] of lines.entries()) {
		if (i > 0) await page.keyboard.press('Enter');
		await page.keyboard.type(line);
		await editor.bridge.waitForSourceContains(line);
	}
}

for (const mode of ['source', 'live'] as const) {
	for (const [name, between] of [
		['nothing between the tags', []],
		['a line between the tags', ['hi']]
	] as const) {
		test(`(${mode}) </details> under <details>, ${name}, forms a closed section`, async ({
			page
		}) => {
			await editor.setPresentationMode(mode);
			await typeLines(page, ['<details>', ...between, '</details>']);
			const body = between.map((line) => `${line}\n\n`).join('');
			await editor.bridge.waitForSourceEquals(`<details>\n\n${body}</details>\n`);
			await expect(page.locator('.details-toggle')).toHaveAttribute('aria-expanded', 'false');
			await expect.poll(() => activeBlockPath(page)).toEqual([0, 0]);

			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(
				`<details>\n<summary>x</summary>\n\n${body}</details>\n`
			);
			expect(await capturedErrors(page)).toEqual([]);
		});
	}

	test(`(${mode}) a section typed without a stop keeps its title and body apart`, async ({
		page
	}) => {
		await editor.setPresentationMode(mode);
		await typeLines(page, ['<details>', '</details>']);
		await page.keyboard.type('Title');
		await page.keyboard.press('Enter');
		await page.keyboard.type('body');
		await editor.bridge.waitForSourceEquals(
			'<details open>\n<summary>Title</summary>\n\nbody\n</details>\n'
		);
		await expect(page.locator('.details-toggle')).toHaveAttribute('aria-expanded', 'true');
		expect(await capturedErrors(page)).toEqual([]);
	});

	test(`(${mode}) </details> under <details open> keeps the caret in the body`, async ({
		page
	}) => {
		await editor.setPresentationMode(mode);
		await typeLines(page, ['<details open>', '</details>']);
		await editor.bridge.waitForSourceEquals('<details open>\n\n</details>\n');
		await expect.poll(() => activeBlockPath(page)).toEqual([0, 1]);
		await page.keyboard.type('x');
		await editor.bridge.waitForSourceEquals('<details open>\n\nx\n</details>\n');
		expect(await capturedErrors(page)).toEqual([]);
	});
}

for (const mode of ['live', 'reading'] as const) {
	test(`(${mode}) an empty summary row shows a dimmed Details, at its own height`, async ({
		page
	}) => {
		await editor.loadContent(TITLED);
		await editor.setPresentationMode(mode);
		const titled = await paintedWord(page);
		expect(titled.word).toBe('none');

		for (const source of [NONE, EMPTY]) {
			await editor.setPresentationMode('live');
			await editor.loadContent(source);
			await editor.setPresentationMode(mode);
			await expect
				.poll(() => paintedWord(page))
				.toEqual({ word: '"Details"', height: titled.height });
		}
	});
}

test('the dimmed word goes while an IME composes over it', async ({ page }) => {
	test.skip(!isChromium(page), 'only Chromium drives a real IME, over CDP');
	await editor.loadContent(NONE);
	await editor.clickBlockAtPath([0, 0], 0);
	const ime = await attachIme(page);
	await ime.compose('か');
	expect((await paintedWord(page)).word).toBe('none');
	await ime.commit('か');
	await editor.bridge.waitForSourceContains('<summary>か</summary>');
	expect((await paintedWord(page)).word).toBe('none');
});

test('the dimmed word goes with the first letter typed over it and comes back', async ({
	page
}) => {
	await editor.loadContent(NONE);
	await editor.clickBlockAtPath([0, 0], 0);
	await page.keyboard.type('T');
	await editor.bridge.waitForSourceContains('<summary>T</summary>');
	expect((await paintedWord(page)).word).toBe('none');
	await page.keyboard.press('Backspace');
	await editor.bridge.waitForSourceContains('<summary></summary>');
	expect((await paintedWord(page)).word).toBe('"Details"');
});
