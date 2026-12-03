import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { wholeBlockInput } from '../../whole-block-input';
import { pointAtRaw } from '../../text-runs';

// A caret put back on a block with no text lands as that block's own focus
// (requirements/selection/caret-put-back.md).

const DOC = 'above\n\n---\n\nbelow\n';
const BELOW_THE_RULE = (letter: string) => `above\n\n---\n\n${letter}\n\nbelow\n`;

for (const mode of ['source', 'live'] as const) {
	test.describe(`${mode} mode`, () => {
		let editor: EditorPage;
		const ruleHasFocus = () =>
			expect(wholeBlockInput(editor.page.locator('.thematic-break-block'))).toBeFocused();

		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto(mode === 'live' ? '?presentationMode=live' : '');
			await editor.loadContent(DOC);
		});

		for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Escape']) {
			test(`a rule held whole, then ${key}: the rule has focus and takes the next key`, async () => {
				await editor.holdBlockWhole('.thematic-break-block');
				await editor.page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				await ruleHasFocus();

				await editor.typeSlowly('m');
				await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('m'));
			});
		}

		test('a range from text onto the rule, then ArrowDown: the rule has focus', async ({
			page
		}) => {
			const at = await pointAtRaw(page, [0], 2);
			await page.mouse.click(at.x, at.y);
			await page.keyboard.press('Shift+ArrowDown');
			await page.keyboard.press('Shift+ArrowDown');
			await editor.waitForCrossBlock(true);

			await page.keyboard.press('ArrowDown');
			await ruleHasFocus();
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('m'));
		});

		test('an undo back to a focused rule gives the rule focus again', async () => {
			await editor.page.locator('.thematic-break-rule').click();
			await ruleHasFocus();
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('m'));

			// The `n` below the rule, not beside an `m`, shows the undo took the `m` out.
			await editor.undo();
			await ruleHasFocus();
			await editor.typeSlowly('n');
			await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('n'));
		});

		test("the host's select with a caret on the rule gives the rule focus", async () => {
			const caret = { path: [1], offset: 0 };
			expect(await editor.bridge.setSelection({ anchor: caret, focus: caret })).toBe(true);
			await ruleHasFocus();
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('m'));
		});
	});
}
