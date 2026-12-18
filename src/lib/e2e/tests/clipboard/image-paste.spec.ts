import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import {
	PARAGRAPH,
	PNG,
	getCalls,
	gotoWithHook,
	pasteFiles,
	releaseImport,
	setResponses
} from './image-paste-harness';
import { edgeKey, extendKey } from '../../platform-keys';
import { wholeBlockInput } from '../../whole-block-input';
import { TABLE_THEN_FENCE, arriveAtBoundary } from '../selection/gap-caret-fixtures';

// The `onPasteImage` host hook where the paste lands inside one block: placement, undo, the
// cases it declines, and the same behavior on every editable element. Cross-block replacement
// lives in `image-paste-cross-block.spec.ts`. See `requirements/clipboard/image-paste.md`.

/** Caret between `A` and `B` of the first paragraph, placed by click + keys. */
async function caretMidParagraph(editor: EditorPage, page: Page): Promise<void> {
	await editor.getBlock(0).click();
	await page.keyboard.press(edgeKey('lineStart'));
	await page.keyboard.press('ArrowRight');
}

test.describe('image paste: host hook installed', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	test('the returned markdown lands at the caret and undoes in one step', async ({ page }) => {
		await editor.loadContent(PARAGRAPH);
		await setResponses(page, [{ markdown: '![[shot.png]]' }]);
		await caretMidParagraph(editor, page);
		await pasteFiles(page, [PNG]);

		await editor.bridge.waitForSourceContains('A![[shot.png]]B');
		expect(await getCalls(page)).toEqual([
			{ mimeType: 'image/png', suggestedName: 'shot.png', bytes: 4 }
		]);

		await page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceNotContains('shot.png');
		expect(await editor.bridge.getSource()).toContain('AB');
	});

	// Every other paste route replaces the selection, and this one is another way in that
	// has to follow the same rule.
	test('an image pasted over a selection replaces it', async ({ page }) => {
		await editor.loadContent(PARAGRAPH);
		await setResponses(page, [{ markdown: '![[shot.png]]' }]);
		await editor.getBlock(0).click();
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press(extendKey('lineEnd'));
		await pasteFiles(page, [PNG]);

		await editor.bridge.waitForSourceContains('![[shot.png]]');
		expect((await editor.bridge.getSource()).trim()).toBe('![[shot.png]]');
	});

	test('a rejected import reports an error, its sibling still lands, editing continues', async ({
		page
	}) => {
		await editor.loadContent(PARAGRAPH);
		await page.evaluate(() => (window as any).__test.startErrorCapture());
		await setResponses(page, [{ reject: true }, { markdown: '![[two.png]]' }]);
		await caretMidParagraph(editor, page);
		await pasteFiles(page, [
			{ name: 'one.png', type: 'image/png' },
			{ name: 'two.png', type: 'image/png' }
		]);

		await editor.bridge.waitForSourceContains('A![[two.png]]B');
		expect(await page.evaluate(() => (window as any).__test.getCapturedErrors())).toContain(
			'clipboard'
		);

		await page.keyboard.type('X');
		await editor.bridge.waitForSourceContains('![[two.png]]XB');
	});

	// Each editable element finishes the shared insertion its own way (a raw traversal plus escaping
	// for a cell, `currentRange()` for code), so a passing paragraph proves neither.
	test('an image pasted into a table cell lands in that cell', async ({ page }) => {
		await editor.loadContent('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		await setResponses(page, [{ markdown: '![[cell.png]]' }]);
		// nth(2): .table-cell covers the header row too, so the body cells start at 2.
		await page.locator('.table-cell').nth(2).click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await pasteFiles(page, [PNG]);

		await editor.bridge.waitForSourceContains('1![[cell.png]]');
		expect(await editor.parseConverged()).toBe(true);
	});

	test('an image pasted into a code block lands as literal source', async ({ page }) => {
		await editor.loadContent('```\ncode\n```\n');
		await setResponses(page, [{ markdown: '![[fenced.png]]' }]);
		await editor.getBlock(0).click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await pasteFiles(page, [PNG]);

		await editor.bridge.waitForSourceContains('code![[fenced.png]]');
		expect(await editor.parseConverged()).toBe(true);
	});
});

test.describe('image paste: no host hook', () => {
	test('an image-bearing paste pastes the clipboard text, as before the hook existed', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.openDocument(PARAGRAPH);
		await caretMidParagraph(editor, page);
		await pasteFiles(page, [PNG], 'PLAIN');

		await editor.bridge.waitForSourceContains('APLAINB');
	});
});

// Several pictures in one paste are a block each where the place takes blocks of its own (a gap,
// under a block focused whole, an empty line), and one insertion in text, as one undo step.
test.describe('image paste: several pictures', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	const FILES = ['a', 'b', 'c'].map((name) => ({ name: `${name}.png`, type: 'image/png' }));
	const ANSWERS = ['a', 'b', 'c'].map((name) => ({ markdown: `![${name}](${name}.png)` }));
	const BLOCKS = '![a](a.png)\n\n![b](b.png)\n\n![c](c.png)';

	/** The bytes `count` pictures leave once pasted at the place `arrive` puts down in `doc`. */
	async function pasted(doc: string, arrive: () => Promise<void>, count = 3): Promise<string> {
		await editor.loadContent(doc);
		await setResponses(editor.page, ANSWERS);
		await arrive();
		await pasteFiles(editor.page, FILES.slice(0, count));
		await editor.bridge.waitForSourceContains(count > 1 ? 'b.png' : 'a.png');
		await editor.waitForNoSourceMutation();
		return editor.bridge.getSource();
	}

	test('at a gap caret, land as a block each, in order, and undo in one step', async ({ page }) => {
		const landed = await pasted(TABLE_THEN_FENCE, () => arriveAtBoundary(editor));
		expect(landed).toBe(TABLE_THEN_FENCE.replace('```', `${BLOCKS}\n\n\`\`\``));
		await page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceNotContains('a.png');
		expect(await editor.bridge.getSource()).toBe(TABLE_THEN_FENCE);
	});

	test('on an empty line, land as a block each', async ({ page }) => {
		const empty = async () => {
			await editor.focusBlockEnd(0);
			await page.keyboard.press('Enter');
		};
		expect(await pasted('above\n', empty)).toBe(`above\n\n${BLOCKS}\n`);
	});

	test('on an empty line typed into while an import waits, land as one insertion', async ({
		page
	}) => {
		await editor.loadContent('above\n');
		await setResponses(page, [{ ...ANSWERS[0], hold: true }, ...ANSWERS.slice(1)]);
		await editor.focusBlockEnd(0);
		await page.keyboard.press('Enter');
		await pasteFiles(page, FILES);
		await expect.poll(async () => (await getCalls(page)).length).toBe(1);
		await page.keyboard.type('x');
		await releaseImport(page);
		await editor.bridge.waitForSourceContains('c.png');
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe('above\n\nx![a](a.png)![b](b.png)![c](c.png)\n');
	});

	test('under a block focused whole, land as a block each', async ({ page }) => {
		const whole = async () => {
			await editor.focusBlockEnd(0);
			await page.keyboard.press('ArrowDown');
			await expect(wholeBlockInput(page.locator('.thematic-break-block'))).toBeFocused();
		};
		expect(await pasted('above\n\n---\n\nbelow\n', whole)).toBe(
			`above\n\n---\n\n${BLOCKS}\n\nbelow\n`
		);
	});

	test('mid-paragraph, land as one insertion', async ({ page }) => {
		const mid = async () => caretMidParagraph(editor, page);
		expect(await pasted(PARAGRAPH, mid, 2)).toBe('A![a](a.png)![b](b.png)B\n');
	});

	test('in a table cell, land as one insertion the cell keeps', async ({ page }) => {
		const cell = async () => {
			await page.locator('.table-cell').nth(2).click();
			await page.keyboard.press(edgeKey('lineEnd'));
		};
		const landed = await pasted('| A | B |\n| --- | --- |\n| 1 | 2 |\n', cell, 2);
		expect(landed).toContain('1![a](a.png)![b](b.png)');
		expect(await editor.parseConverged()).toBe(true);
	});

	test('the first import failing, the others land as a block each and one error is reported', async ({
		page
	}) => {
		await page.evaluate(() => (window as any).__test.startErrorCapture());
		await editor.loadContent(TABLE_THEN_FENCE);
		await setResponses(page, [{ reject: true }, ...ANSWERS.slice(1)]);
		await arriveAtBoundary(editor);
		await pasteFiles(page, FILES);
		await editor.bridge.waitForSourceContains('c.png');
		expect(await editor.bridge.getSource()).toBe(
			TABLE_THEN_FENCE.replace('```', '![b](b.png)\n\n![c](c.png)\n\n```')
		);
		expect(await page.evaluate(() => (window as any).__test.getCapturedErrors())).toEqual([
			'clipboard'
		]);
	});
});
