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

		for (const key of ['ArrowLeft', 'ArrowRight', 'Escape']) {
			test(`a rule held whole, then ${key}: the rule has focus and takes the next key`, async () => {
				await editor.holdBlockWhole('.thematic-break-block');
				await editor.page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				await ruleHasFocus();

				await editor.typeSlowly('m');
				await editor.bridge.waitForSourceEquals(BELOW_THE_RULE('m'));
			});
		}

		// Up and Down move a line from the rule, as they do from the rule focused. The hold is set
		// up with no column kept, which a drag's pointer would leave the key to follow.
		for (const [key, bytes] of [
			['ArrowDown', 'above\n\n---\n\nmbelow\n'],
			['ArrowUp', 'abovem\n\n---\n\nbelow\n']
		] as const) {
			test(`a rule held whole, then ${key}: the caret moves as from the rule focused`, async () => {
				const rule = (offset: number) => ({ path: [1], offset });
				expect(await editor.bridge.setSelection({ anchor: rule(0), focus: rule(3) })).toBe(true);
				await editor.waitForCrossBlock(true);
				await editor.page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				await editor.typeSlowly('m');
				await editor.bridge.waitForSourceEquals(bytes);
			});
		}

		// The expected bytes are a caret's from the same click, ArrowDown onto the rule and past it.
		test('a range from text onto the rule, then ArrowDown: the caret moves past the rule', async ({
			page
		}) => {
			const keys = async (key: string) => {
				const at = await pointAtRaw(page, [0], 2);
				await page.mouse.click(at.x, at.y);
				await page.keyboard.press(key);
				await page.keyboard.press(key);
			};
			await keys('ArrowDown');
			await editor.typeSlowly('m');
			await expect.poll(() => editor.bridge.getSource()).toMatch(/^above\n\n---\n\n.*m/);
			const caretBytes = await editor.bridge.getSource();

			await editor.loadContent(DOC);
			await keys('Shift+ArrowDown');
			await editor.waitForCrossBlock(true);
			await page.keyboard.press('ArrowDown');
			await editor.waitForCrossBlock(false);
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals(caretBytes);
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
