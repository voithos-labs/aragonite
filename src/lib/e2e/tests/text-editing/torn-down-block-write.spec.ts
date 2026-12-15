import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { edgeKey } from '../../platform-keys';
import { EDITING_MODES as MODES } from '../../mode-switch';
import { PluginsPage, revealWidget } from '../plugins/helpers';
import { CellMathPage } from '../blocks/table/helpers';

// A block the typing folds into its neighbour blurs as it is removed, and whatever it writes then
// must land nowhere. Requirements: e2e/requirements/text-editing/torn-down-block-write.md.

const TAGS = 'Tags:\n\nNext paragraph here.\n';
const TAGS_TYPED = ['#', '#t', '#to', '#tod', '#todo'].map(
	(line) => `Tags:\\\n${line}\n\nNext paragraph here.\n`
);

/** Ctrl+Z until `start` comes back, each step one of `had`; the first press leaves the last. */
async function undoThroughHad(page: Page, ep: EditorPage, start: string, had: string[]) {
	const seen: string[] = [];
	for (let i = 0; i < had.length + 1 && seen.at(-1) !== start; i++) {
		const before = await ep.bridge.getSource();
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => ep.bridge.getSource()).not.toBe(before);
		seen.push(await ep.bridge.getSource());
	}
	expect(seen.at(-1)).toBe(start);
	for (const doc of seen) expect([start, ...had.slice(0, -1)]).toContain(doc);
}

for (const mode of MODES) {
	test.describe(`${mode} mode: a heading the typing folds into its neighbour`, () => {
		let ep: EditorPage;

		test.beforeEach(async ({ page }) => {
			ep = new EditorPage(page);
			await ep.goto(`?presentationMode=${mode}`);
		});

		test('a tag typed on an open line leaves the paragraph below alone', async ({ page }) => {
			await ep.loadContent(TAGS);
			await ep.focusBlockStart(0);
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('Shift+Enter');
			await ep.typeSlowly('#todo');
			await expect.poll(() => ep.bridge.getSource()).toBe(TAGS_TYPED.at(-1));

			await undoThroughHad(page, ep, TAGS, TAGS_TYPED);
		});

		for (const [where, doc, path, typed] of [
			['the document', 'first\n#\nlast\n', [1], 'first\n#y\nlast\n'],
			['a blockquote', '> first\n> #\n> last\n', [0, 1], '> first\n> #y\n> last\n'],
			['a list item', '- first\n  #\n  last\n', [0, 0, 1], '- first\n  #y\n  last\n']
		] as const) {
			test(`a letter after an empty heading's marker in ${where} writes only itself`, async ({
				page
			}) => {
				await ep.loadContent(doc);
				await ep.focusBlockAtPath([...path], 1);
				await ep.typeSlowly('y');
				await expect.poll(() => ep.bridge.getSource()).toBe(typed);

				await undoThroughHad(page, ep, doc, [typed]);
			});
		}

		test('an empty heading the caret leaves by a click still turns into a paragraph', async () => {
			await ep.loadContent('first\n#\nlast\n');
			await ep.focusBlockAtPath([1], 1);
			await ep.clickBlock(0);
			await expect.poll(() => ep.bridge.getSource()).toBe('first\n\n\nlast\n');
		});
	});
}

for (const mode of MODES) {
	test(`a letter after an empty heading inside a :::foo container writes only itself, ${mode} mode`, async ({
		page
	}) => {
		const ep = new PluginsPage(page);
		await ep.gotoPlugins();
		await ep.setPresentationMode(mode);
		await ep.loadContent(':::foo\nfirst\n#\nlast\n:::\n');
		await ep.focusBlockAtPath([0, 2], 1);
		await ep.typeSlowly('y');
		await expect.poll(() => ep.bridge.getSource()).toBe(':::foo\nfirst\n#y\nlast\n:::\n');
	});
}

// Source mode only: the keys below delete the marker where it shows.
test('Enter in a shown source its commit folds into the paragraph above splits nothing', async ({
	page
}) => {
	const START = 'Before\n%%parrot hi\n\nTail text here\n';
	const ep = new PluginsPage(page);
	await ep.gotoPlugins('parrot');
	await ep.loadContent(START);
	await ep.focusBlockAtPath([0], 'Before'.length);
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('.parrot-source')).toBeFocused();
	await page.keyboard.press(edgeKey('lineStart'));
	for (let i = 0; i < '%%parrot '.length; i++) await page.keyboard.press('Delete');
	await page.keyboard.press(edgeKey('lineEnd'));
	await page.keyboard.press('Enter');
	await expect.poll(() => ep.bridge.getSource()).toBe('Before\nhi\n\nTail text here\n');

	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => ep.bridge.getSource()).toBe(START);
});

test.describe('a table cell whose shown formula closes on blur', () => {
	const SEED = '| Formula | Note |\n| --- | --- |\n| $x^2$ | ok |\n\nAfter\n';
	let ep: CellMathPage;

	test.beforeEach(async ({ page }) => {
		ep = new CellMathPage(page);
		await ep.gotoMathTable();
		await revealWidget(ep.mathWidget);
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('ArrowRight');
		await page.keyboard.type('y');
		await ep.bridge.waitForSourceContains('$yx^2$');
	});

	test('keeps the edit when nothing changed the table first', async () => {
		await ep.getBlock(1).click();
		await expect(ep.mathWidget).toHaveCount(1);
		expect(await ep.bridge.getSource()).toBe(SEED.replace('$x^2$', '$yx^2$'));
	});

	test('writes nothing over a neighbour when an undo rebuilt the table first', async ({ page }) => {
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => ep.bridge.getSource()).toBe(SEED);
		await ep.getBlock(1).click();
		await expect(ep.mathWidget).toHaveCount(1);
		expect(await ep.bridge.getSource()).toBe(SEED);
	});
});
