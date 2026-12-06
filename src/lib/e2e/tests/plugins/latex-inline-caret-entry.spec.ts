import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';
import { edgeKey } from '../../platform-keys';

/**
 * Stepping the caret left or right into an inline-math widget opens its source, and the caret
 * never rests in the invisible selected-widget state. widget-entry-dispatch.test.ts checks which
 * the dispatch picks; this drives the real keys and reads the caret's side by typing a marker. An
 * image selects instead: blocks/image/{caret-arrows-horizontal,backspace-delete}.spec.ts.
 */

class MathEntryPage extends PluginsPage {
	get mathWidget() {
		return this.page.locator('.math-inline-widget');
	}

	async gotoMath(): Promise<void> {
		await this.gotoPlugins('math');
		await expect(this.mathWidget).toHaveCount(1);
	}

	/** Land the caret immediately right of `$x^2$`, raw offset 12, in the seed
	 *  `Before $x^2$ after`: End, then ArrowLeft through the 6 characters of " after". */
	async caretRightOfWidget(): Promise<void> {
		await this.getBlock(0).click();
		await this.page.keyboard.press(edgeKey('lineEnd'));
		for (let i = 0; i < 6; i++) await this.page.keyboard.press('ArrowLeft');
	}

	/** Land the caret immediately left of `$x^2$`, raw offset 7: Home, then ArrowRight through
	 *  the 7 characters of "Before ". */
	async caretLeftOfWidget(): Promise<void> {
		await this.getBlock(0).click();
		await this.page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 7; i++) await this.page.keyboard.press('ArrowRight');
	}
}

test.describe('inline math: horizontal caret entry reveals the source', () => {
	let editor: MathEntryPage;

	test.beforeEach(async ({ page }) => {
		editor = new MathEntryPage(page);
		await editor.gotoMath();
	});

	test('ArrowLeft right of the widget reveals at the trailing edge, zero byte change', async ({
		page
	}) => {
		await editor.caretRightOfWidget();
		// The caret sits right of the widget; it is still rendered and unedited.
		await expect(editor.mathWidget).toHaveCount(1);

		await page.keyboard.press('ArrowLeft');

		await expect(editor.mathWidget).toHaveCount(0);
		// Entering only changes the view: no edit to the CST, no undo entry.
		expect(await editor.bridge.getSource()).toContain('Before $x^2$ after');
		// Caret at the trailing edge: a typed character lands after the closing `$`, past the
		// formula, which draws again.
		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('Before $x^2$Z after');
		await expect(editor.mathWidget).toHaveCount(1);
	});

	test('ArrowRight left of the widget reveals at the leading edge', async ({ page }) => {
		await editor.caretLeftOfWidget();
		await page.keyboard.press('ArrowRight');

		await expect(editor.mathWidget).toHaveCount(0);
		expect(await editor.bridge.getSource()).toContain('Before $x^2$ after');
		await page.keyboard.type('Z');
		const revealed = await editor.getBlockText(0);
		expect(revealed).toContain('Z$x^2$');
		expect(revealed).not.toContain('$x^2$Z');
	});

	test('walking the caret left out of the revealed source folds it back', async ({ page }) => {
		await editor.caretRightOfWidget();
		await page.keyboard.press('ArrowLeft'); // reveal at trailing edge
		await expect(editor.mathWidget).toHaveCount(0);

		// "$x^2$" is 5 characters: 5 steps reach the leading edge, still inside, and the sixth
		// moves left of the source and closes it again.
		for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');

		await expect(editor.mathWidget).toHaveCount(1);
		expect(await editor.bridge.getSource()).toContain('Before $x^2$ after');
	});

	test('Backspace right of the widget reveals; the next Backspace eats the closing delimiter', async ({
		page
	}) => {
		await editor.caretRightOfWidget();
		await page.keyboard.press('Backspace');

		// The first Backspace opens the source and changes no byte: it is not a silent delete of
		// the whole widget.
		await expect(editor.mathWidget).toHaveCount(0);
		expect(await editor.getBlockText(0)).toContain('$x^2$');
		expect(await editor.bridge.getSource()).toContain('Before $x^2$ after');

		// The second Backspace visibly removes the trailing `$` from the open source.
		await page.keyboard.press('Backspace');
		const revealed = await editor.getBlockText(0);
		expect(revealed).toContain('$x^2 ');
		expect(revealed).not.toContain('$x^2$');
	});

	test('Delete left of the widget reveals at the leading edge; the next Delete eats the opening delimiter', async ({
		page
	}) => {
		await editor.caretLeftOfWidget();
		await page.keyboard.press('Delete');

		await expect(editor.mathWidget).toHaveCount(0);
		expect(await editor.getBlockText(0)).toContain('$x^2$');
		expect(await editor.bridge.getSource()).toContain('Before $x^2$ after');

		await page.keyboard.press('Delete');
		const revealed = await editor.getBlockText(0);
		expect(revealed).toContain('x^2$');
		expect(revealed).not.toContain('$x^2$');
	});

	test('Shift+ArrowLeft over the widget extends the selection without revealing', async ({
		page
	}) => {
		await editor.caretRightOfWidget();
		await page.keyboard.press('Shift+ArrowLeft');

		// Selecting across never opens the source: the widget stays rendered and a real,
		// uncollapsed selection spans it.
		await expect(editor.mathWidget).toHaveCount(1);
		expect(await page.evaluate(() => window.getSelection()?.isCollapsed)).toBe(false);
	});
});

test.describe('inline math: cross-block edge entry reveals the near-edge widget', () => {
	let editor: MathEntryPage;

	test.beforeEach(async ({ page }) => {
		editor = new MathEntryPage(page);
		await editor.gotoMath();
	});

	test('ArrowRight from the block above onto a block that starts with math reveals at the leading edge', async ({
		page
	}) => {
		await editor.loadContent('above para\n\n$x^2$ tail\n');
		await editor.focusBlockEnd(0);
		await page.keyboard.press('ArrowRight');

		await expect(editor.mathWidget).toHaveCount(0);
		await page.keyboard.type('Z');
		expect(await editor.getBlockText(1)).toContain('Z$x^2$');
	});

	test('ArrowLeft from the block below onto a block that ends with math reveals at the trailing edge', async ({
		page
	}) => {
		await editor.loadContent('lead $x^2$\n\nbelow para\n');
		await editor.focusBlockStart(1);
		await page.keyboard.press('ArrowLeft');

		await expect(editor.mathWidget).toHaveCount(0);
		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('lead $x^2$Z');
	});
});
