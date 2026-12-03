import { test, expect } from '../../fixtures';
import { roundTripStable } from './helpers';
import { BlockMathPage } from './latex-reveal-helpers';
import { edgeKey } from '../../platform-keys';
import { insertText } from '../../insert-text';

// Editing keys at the edges of an open `$$` source whose fence lines live mode hides: the ends of
// the line, Enter and Backspace stay inside the body, and Tab leaves the block.
// Requirements: e2e/requirements/plugins/latex-block-live-editing.md.

const BODY = '\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}';
const DOC = `Before\n\n$$\n${BODY}\n$$\n\nAfter\n`;

const FAMILY = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);

test.describe('block math editing edges (live)', () => {
	let editor: BlockMathPage;

	test.beforeEach(async ({ page }) => {
		editor = new BlockMathPage(page);
		await editor.gotoMathSeed('mathblock-multiline');
		await editor.setPresentationMode('live');
	});

	const enterFromAbove = async (page: BlockMathPage['page']) => {
		await editor.getBlock(0).click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('ArrowRight');
		await expect(editor.source).toBeFocused();
	};

	const enterFromBelow = async (page: BlockMathPage['page']) => {
		await editor.getBlock(2).click();
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('ArrowLeft');
		await expect(editor.source).toBeFocused();
	};

	test('Home on the first body line puts the caret at its column 0, not before the hidden opener', async ({
		page
	}) => {
		await enterFromAbove(page);
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.type('X');
		await expect.poll(() => editor.sourceText()).toBe(`$$\nX${BODY}\n$$`);
	});

	test('End on the last body line puts the caret after its last byte, not past the hidden closer', async ({
		page
	}) => {
		await enterFromBelow(page);
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.type('X');
		await expect.poll(() => editor.sourceText()).toBe(`$$\n${BODY}X\n$$`);
	});

	test('Enter at the body end opens a line inside the fence, and the blur commits it', async ({
		page
	}) => {
		await enterFromBelow(page);
		await page.keyboard.press('Enter');
		await page.keyboard.type('X');
		await expect.poll(() => editor.sourceText()).toBe(`$$\n${BODY}\nX\n$$`);

		await editor.getBlock(2).click();
		await editor.bridge.waitForSourceEquals(`Before\n\n$$\n${BODY}\nX\n$$\n\nAfter\n`);
	});

	test('Backspace at the body start deletes nothing and keeps the fence', async ({ page }) => {
		await enterFromAbove(page);
		await page.keyboard.press('Backspace');
		await expect.poll(() => editor.sourceText()).toBe(`$$\n${BODY}\n$$`);

		await editor.getBlock(2).click();
		await expect(editor.source).toHaveCount(0);
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	// The shown source reaches the tree only on blur, so the delete reads the text on screen.
	test('Backspace after text typed into the shown source takes what was typed, one undo after the blur', async ({
		page
	}) => {
		await enterFromAbove(page);
		await insertText(page, `XY${FAMILY}`);
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await expect.poll(() => editor.sourceText()).toBe(`$$\nX${BODY}\n$$`);

		await editor.getBlock(2).click();
		await editor.bridge.waitForSourceEquals(`Before\n\n$$\nX${BODY}\n$$\n\nAfter\n`);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(DOC);
	});

	test('Delete at the body end deletes nothing and keeps the fence', async ({ page }) => {
		await enterFromBelow(page);
		await page.keyboard.press('Delete');
		await expect.poll(() => editor.sourceText()).toBe(`$$\n${BODY}\n$$`);

		await editor.getBlock(0).click();
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	// A drawn block's text runs no tab command, so Tab is the browser's focus step out of the block,
	// and the block closes on the blur that causes, committing the draft whole.
	test('Tab leaves the block, and the draft commits whole', async ({ page }) => {
		await enterFromAbove(page);
		await page.keyboard.type('X');
		await page.keyboard.press('Tab');

		await expect(editor.source).toHaveCount(0);
		await editor.bridge.waitForSourceEquals(`Before\n\n$$\nX${BODY}\n$$\n\nAfter\n`);
	});

	// Select-all inside the source reaches the hidden fence lines, which a cut removes with the body.
	test('Ctrl+A then Ctrl+C copies what Ctrl+X cuts, the hidden fence lines included', async ({
		page
	}) => {
		await editor.seedClipboard('');
		await enterFromAbove(page);
		await page.keyboard.press('ControlOrMeta+a');

		await page.keyboard.press('ControlOrMeta+c');
		await expect.poll(() => editor.readClipboard()).toBe(`$$\n${BODY}\n$$`);
		await page.keyboard.press('ControlOrMeta+x');
		await expect.poll(() => editor.sourceText()).toBe('');
		expect(await editor.readClipboard()).toBe(`$$\n${BODY}\n$$`);
	});
});

// A one-line `$$x^2$$` keeps its closer on the body's line; a range from the body to the first byte
/** The top-level block the range's moving end is in. */
async function focusBlock(editor: BlockMathPage): Promise<number | undefined> {
	return (await editor.bridge.getSelectionPaths())?.focus.path[0];
}

// of the paragraph below stops at the body's end, since a math block takes no joined text.
test.describe('a range out of the body keeps the block (live)', () => {
	let editor: BlockMathPage;

	test.beforeEach(async ({ page }) => {
		editor = new BlockMathPage(page);
		await editor.gotoMathSeed('mathblock');
		await editor.setPresentationMode('live');
		await editor.revealByClick();
		// Real steps out of the body until the end reaches the paragraph below, so the range ends
		// where keyboard extension actually put it rather than at a computed offset.
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 10 && (await focusBlock(editor)) !== 2; i++)
			await page.keyboard.press('Shift+ArrowRight');
		expect(await editor.bridge.getSelectionPaths()).toMatchObject({
			focus: { path: [2], offset: 0 }
		});
	});

	// Both fences stay on the body’s line around an empty body, and the paragraph keeps its blank line.
	const EMPTIED = 'Before\n\n$$$$\n\nAfter\n';

	test('Backspace empties the body, the block stays math and the paragraph stays', async ({
		page
	}) => {
		await page.keyboard.press('Backspace');

		await editor.bridge.waitForSourceEquals(EMPTIED);
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');
		const last = (await editor.bridge.getBlockCount()) - 1;
		expect(await editor.bridge.getBlockKind(last)).toBe('paragraph');
		expect(await roundTripStable(page)).toBe(true);
	});

	test('undo puts the paragraph back in one step', async ({ page }) => {
		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceEquals(EMPTIED);

		await editor.undo();
		await editor.bridge.waitForSourceEquals('Before\n\n$$x^2$$\n\nAfter\n');
	});
});
