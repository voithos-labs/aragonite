import { test, expect } from '../../../fixtures';
import { revealWidget, roundTripStable } from '../../plugins/helpers';
import { CellMathPage } from './helpers';
import { edgeKey } from '../../../platform-keys';

/**
 * Showing an inline `$…$` formula's source to edit it, inside a table cell
 * (`requirements/blocks/table/cell-inline-reveal.md`). A cell runs the same `widgetInteraction`
 * and caret-edge dispatch as a prose block, so clicking a cell's math shows its source, keys write
 * as they land, and Enter, blur or Escape draw the widget again. Only in a cell: a `|` typed into a
 * shown formula is escaped as it is written, so it can never split the row on reparse.
 */

const SEED = '| Formula | Note |\n| --- | --- |\n| $x^2$ | ok |\n\nAfter\n';

test.describe('table cell: inline math reveal-to-edit', () => {
	let editor: CellMathPage;

	test.beforeEach(async ({ page }) => {
		editor = new CellMathPage(page);
		await editor.gotoMathTable();
	});

	test('clicking the cell math reveals its source without touching the CST', async () => {
		await revealWidget(editor.mathWidget);
		await expect(editor.formulaCell).toContainText('$x^2$');
		// Showing the source is a view change only: the bytes are unchanged.
		expect(await editor.bridge.getSource()).toBe(SEED);
	});

	test('editing the source and pressing Enter re-renders and persists in the cell', async ({
		page
	}) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart')); // back to the cell start, wherever the press put the caret
		await page.keyboard.press('ArrowRight'); // past the opening `$`
		await page.keyboard.type('y');
		await page.keyboard.press('Enter');

		await expect(editor.mathWidget).toHaveCount(1);
		await editor.bridge.waitForSourceContains('$yx^2$');
		expect(await editor.bridge.getSource()).toBe(
			'| Formula | Note |\n| --- | --- |\n| $yx^2$ | ok |\n\nAfter\n'
		);
		expect(await roundTripStable(page)).toBe(true);
	});

	test('a pipe typed into the revealed formula escapes: the row never splits', async ({ page }) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart')); // back to the cell start, wherever the press put the caret
		await page.keyboard.press('ArrowRight'); // past the opening `$`
		// The `y` lands after the escape, so the caret counts the `\` the write added.
		await page.keyboard.type('|y');
		await page.keyboard.press('Enter');

		await expect(editor.mathWidget).toHaveCount(1);
		// An unescaped `|` would add a third column and mangle the whole table.
		expect(await editor.bridge.getSource()).toBe(
			'| Formula | Note |\n| --- | --- |\n| $\\|yx^2$ | ok |\n\nAfter\n'
		);
		expect(await roundTripStable(page)).toBe(true);
	});

	test('an edit closed by blur undoes as one entry', async ({ page }) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('ArrowRight');
		await page.keyboard.type('y');
		// Focusing the trailing paragraph closes the shown source.
		await editor.getBlock(1).click();
		await editor.bridge.waitForSourceContains('$yx^2$');
		await expect(editor.mathWidget).toHaveCount(1);

		// One Ctrl+Z reverts the whole edit: a single entry, not one per keystroke.
		await editor.undo();
		await editor.bridge.waitForSourceContains('$x^2$');
		expect(await editor.bridge.getSource()).toBe(SEED);
	});

	test('Escape closes the source and keeps the edit', async ({ page }) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('ArrowRight');
		await page.keyboard.type('y');
		await page.keyboard.press('Escape');

		await expect(editor.mathWidget).toHaveCount(1);
		expect(await editor.bridge.getSource()).toBe(SEED.replace('$x^2$', '$yx^2$'));
	});

	test('Shift+Enter over a selection in the source removes it and breaks the line', async ({
		page
	}) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
		await page.keyboard.type('yz');
		await page.keyboard.press('Shift+ArrowLeft');
		await page.keyboard.press('Shift+ArrowLeft');
		await page.keyboard.press('Shift+Enter');

		await editor.bridge.waitForSourceContains('<br>');
		expect(await editor.bridge.getSource()).toBe(SEED.replace('$x^2$', '$x^2$<br>'));
	});

	test('Shift+Enter at a caret in the source closes it and breaks after the formula', async ({
		page
	}) => {
		await revealWidget(editor.mathWidget);
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Shift+Enter');

		await editor.bridge.waitForSourceContains('<br>');
		expect(await editor.bridge.getSource()).toBe(SEED.replace('$x^2$', '$x^2$<br>'));
		await expect(editor.mathWidget).toHaveCount(1);
	});

	test('Backspace at the cell trailing edge reveals the math, never deletes it', async ({
		page
	}) => {
		// Focuses the formula cell without clicking its widget, which would show its source: from
		// the Note cell, Shift+Tab back to the formula cell's end.
		await editor.noteCell.click();
		await page.keyboard.press('Shift+Tab');
		await expect(editor.formulaCell).toBeFocused();

		// Backspace at the widget's trailing edge enters it: a kind that can show its source does
		// so rather than deleting the widget whole.
		await page.keyboard.press('Backspace');
		await expect(editor.mathWidget).toHaveCount(0);
		await expect(editor.formulaCell).toContainText('$x^2$');
		expect(await editor.bridge.getSource()).toBe(SEED);
	});
});
