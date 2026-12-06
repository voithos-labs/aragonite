import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { skipUnlessSupported } from '../../browser-engine';
import { attachIme } from '../../simulation/ime';
import { wholeBlockInput } from '../../whole-block-input';
import { RULE_DOC, focusTheRule, rule } from './whole-block-rule';

// Requirements: `e2e/requirements/text-editing/whole-block-ime-mint.md`.

/** The shape an AltGr character arrives in: `insertText` on the editing host, with no keydown
 *  branch that would let it through (`e.key` under ctrl+alt). */
async function insertTextViaCdp(editor: EditorPage, text: string): Promise<void> {
	skipUnlessSupported(editor.page, 'cdp');
	const cdp = await editor.page.context().newCDPSession(editor.page);
	await cdp.send('Input.insertText', { text });
}

test.describe('whole-block focus: AltGr and IME input create a paragraph below', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument(RULE_DOC);
	});

	test('an AltGr-shaped insert of `€` creates a paragraph carrying it', async () => {
		await focusTheRule(editor);

		await insertTextViaCdp(editor, '€');

		await editor.bridge.waitForSourceMatches(/---\n\n€\n\nAfter/);
	});

	test('a committed composition creates the composed text, and one undo takes it back', async () => {
		const original = await editor.bridge.getSource();
		await focusTheRule(editor);
		const ime = await attachIme(editor.page);

		await ime.compose('にほん');
		await ime.commit('日本');

		await editor.bridge.waitForSourceMatches(/---\n\n日本\n\nAfter/);

		await editor.page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceEquals(original);
	});

	test('an aborted composition leaves the document byte-unchanged', async () => {
		await focusTheRule(editor);
		const original = await editor.bridge.getSource();
		const ime = await attachIme(editor.page);

		await ime.compose('にほん');
		await ime.abort();

		// A CDP composition, not a keystroke: the abort fires no keydown for the editor to answer.
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(original);
	});

	// A click lands natively on the block's own element, which is not the editing host; without
	// the hand-off, the first character typed after a click is dropped.
	test('a pointer entry reaches the editing host too', async () => {
		await rule(editor).click();
		await expect(wholeBlockInput(rule(editor))).toBeFocused();

		await insertTextViaCdp(editor, '€');

		await editor.bridge.waitForSourceMatches(/---\n\n€\n\nAfter/);
	});
});

test.describe('whole-block focus in reading mode', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument(RULE_DOC, '?presentationMode=reading');
	});

	test('reading mode: an AltGr-shaped insert changes no byte', async () => {
		const original = await editor.bridge.getSource();

		await rule(editor).click();
		await expect(wholeBlockInput(rule(editor))).toBeFocused();
		await insertTextViaCdp(editor, '€');

		await editor.expectSurfaceInert();
		expect(await editor.bridge.getSource()).toBe(original);
	});
});
