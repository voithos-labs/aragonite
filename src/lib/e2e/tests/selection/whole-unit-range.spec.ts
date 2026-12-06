import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { nextRow } from '../presentation/helpers';
import { pointAtRaw } from '../../text-runs';
import { insertText } from '../../insert-text';

/**
 * A drag inside a block with no character position selects it whole, and every destructive
 * gesture over that range goes through the range command. Focus rests on the editor's hidden
 * input, outside every block, so keys and clipboard events reach the root's own handlers and text
 * that comes with no key reaches the range.
 * Miss-analysis: nothing typed a character over such a range or checked where a paste landed.
 */

/** The editor's hidden input, a child of the root and of no block, holds focus. */
async function inputHoldsFocus(editor: EditorPage): Promise<void> {
	await expect(editor.page.locator('.editor > [data-whole-block-input]')).toBeFocused();
}

const DOC = 'above\n\n---\n\nbelow\n';

test.describe('a whole-unit range: thematic break', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(DOC);
	});

	test('a printable key replaces the rule with a paragraph holding the character', async () => {
		await editor.holdBlockWhole('.thematic-break-block');

		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('above\n\nx\n\nbelow\n');

		expect(await editor.bridge.getBlockKind(1)).toBe('paragraph');
		expect(await editor.bridge.ownsRange()).toBe(false);

		// The caret sits after the character that landed, not at the block's start.
		await editor.typeSlowly('y');
		await editor.bridge.waitForSourceEquals('above\n\nxy\n\nbelow\n');
	});

	test('the undo puts the rule back held whole, so the next key replaces it again', async () => {
		await editor.holdBlockWhole('.thematic-break-block');
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceContains('\nx\n');

		await editor.undo();
		await editor.bridge.waitForSourceEquals(DOC);
		await editor.waitForCrossBlock(true);
		expect(await editor.bridge.getSelection()).toEqual({
			anchor: { path: [1], offset: 0 },
			focus: { path: [1], offset: 3 }
		});

		await editor.typeSlowly('y');
		await editor.bridge.waitForSourceEquals('above\n\ny\n\nbelow\n');
	});

	// Miss-analysis: every row here typed a key, which the root takes; a soft keyboard's letter
	// comes with no key, and with focus on the root it went nowhere.
	test('a letter with no key replaces the rule, one undo step', async () => {
		await editor.holdBlockWhole('.thematic-break-block');
		await inputHoldsFocus(editor);

		await insertText(editor.page, 'Q');
		await editor.bridge.waitForSourceEquals('above\n\nQ\n\nbelow\n');

		await editor.undo();
		await editor.bridge.waitForSourceEquals(DOC);
		await editor.waitForCrossBlock(true);
		await inputHoldsFocus(editor);
	});

	test('a paste replaces the rule with the clipboard', async () => {
		await editor.seedClipboard('pasted');
		await editor.holdBlockWhole('.thematic-break-block');

		await editor.paste();
		await editor.bridge.waitForSourceEquals('above\n\npasted\n\nbelow\n');
		expect(await editor.bridge.getBlockCount()).toBe(3);
	});

	// Miss-analysis: the undo rows started from a fresh document, where a second undo had nothing
	// left to take, so the root running the block's undo again went unseen.
	test('the undo that puts the rule back held takes back the cut alone', async () => {
		await editor.focusBlockEnd(0);
		await editor.typeSlowly('X');
		await editor.holdBlockWhole('.thematic-break-block');
		await editor.page.keyboard.press('ControlOrMeta+x');
		await editor.bridge.waitForSourceEquals('aboveX\n\nbelow\n');

		await editor.undo();
		await editor.waitForCrossBlock(true);
		await editor.bridge.waitForSourceEquals('aboveX\n\n---\n\nbelow\n');
	});

	test('a cut writes the rule to the clipboard and takes it out of the document', async () => {
		await editor.holdBlockWhole('.thematic-break-block');

		await editor.page.keyboard.press('ControlOrMeta+x');
		await editor.bridge.waitForSourceEquals('above\n\nbelow\n');
		expect(await editor.readClipboard()).toBe('---');

		await editor.undo();
		await editor.bridge.waitForSourceEquals(DOC);
	});
});

test.describe('a whole-unit range: where each key leaves the caret', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	const SIDES = [
		{ key: 'Backspace', lands: 'at the end of the block above', typed: 'abovex\n\nbelow\n' },
		{ key: 'Delete', lands: 'at the start of the block below', typed: 'above\n\nxbelow\n' },
		{ key: 'ControlOrMeta+x', lands: 'at the start of the block below', typed: 'above\n\nxbelow\n' }
	];
	test('each key leaves the caret on the side it points', async () => {
		for (const { key, lands, typed } of SIDES) {
			await test.step(`${key} ${lands}`, async () => {
				await nextRow(editor, DOC);
				await editor.holdBlockWhole('.thematic-break-block');
				await editor.page.keyboard.press(key);
				await editor.bridge.waitForSourceEquals('above\n\nbelow\n');

				await editor.typeSlowly('x');
				await editor.bridge.waitForSourceEquals(typed);
			});
		}

		await test.step('in the first item of a list below, with nothing above', async () => {
			await nextRow(editor, '---\n\n- a\n');
			await editor.holdBlockWhole('.thematic-break-block');
			await editor.page.keyboard.press('Backspace');
			await editor.bridge.waitForSourceEquals('- a\n');

			await editor.typeSlowly('x');
			await editor.bridge.waitForSourceEquals('- xa\n');
		});
	});
});

test.describe('a whole-unit range: the only block', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	// A quote the range only empties stays, its line kept.
	for (const [doc, removed, typed] of [
		['---\n', '\n', 'x\n'],
		['> ---\n', '> \n', '> x\n']
	]) {
		test(`Backspace over ${JSON.stringify(doc)} leaves one empty paragraph to type into`, async () => {
			await editor.loadContent(doc);
			await editor.holdBlockWhole('.thematic-break-block');
			await editor.page.keyboard.press('Backspace');
			await editor.bridge.waitForSourceEquals(removed);

			await editor.typeSlowly('x');
			await editor.bridge.waitForSourceEquals(typed);
		});
	}

	test('one undo brings the rule back', async () => {
		await editor.loadContent('---\n');
		await editor.holdBlockWhole('.thematic-break-block');
		await editor.page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceEquals('\n');

		await editor.undo();
		await editor.bridge.waitForSourceEquals('---\n');
	});
});

test.describe('a whole-unit range: block math', () => {
	test('a cut writes the equation to the clipboard and takes it out', async ({ page }) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('mathblock');
		await editor.loadContent('above\n\n$$x^2$$\n\nbelow\n');

		await editor.holdBlockWhole('.math-block-render');

		await editor.page.keyboard.press('ControlOrMeta+x');
		await editor.bridge.waitForSourceEquals('above\n\nbelow\n');
		expect(await editor.readClipboard()).toBe('$$x^2$$');
	});

	test('a letter with no key replaces the equation', async ({ page }) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('mathblock');
		await editor.loadContent('above\n\n$$x^2$$\n\nbelow\n');
		await editor.holdBlockWhole('.math-block-render');
		await inputHoldsFocus(editor);

		await insertText(page, 'Q');
		await editor.bridge.waitForSourceEquals('above\n\nQ\n\nbelow\n');
	});
});

// A range that ends where a rule starts takes nothing of the rule, so the rule stays a rule.
test.describe('a range that ends where a rule starts', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent('alpha\n\n---\n\nomega\n');
		const at = await pointAtRaw(page, [0], 2);
		await page.mouse.click(at.x, at.y);
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		expect(await editor.bridge.getSelection()).toEqual({
			anchor: { path: [0], offset: 2 },
			focus: { path: [1], offset: 0 }
		});
	});

	test('Backspace leaves the rule standing', async ({ page }) => {
		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceEquals('al\n\n---\n\nomega\n');
		expect(await editor.bridge.getBlockKind(1)).toBe('thematicBreak');
	});

	test('a key typed over it lands before the rule', async () => {
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('alx\n\n---\n\nomega\n');
		expect(await editor.bridge.getBlockKind(1)).toBe('thematicBreak');
	});
});
