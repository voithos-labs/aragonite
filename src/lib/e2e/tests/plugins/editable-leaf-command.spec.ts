import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { capturedErrors } from './helpers';
import { MemoPage } from './memo-helpers';
import { edgeKey } from '../../platform-keys';

/**
 * A plugin text leaf's chords (requirements/plugins/editable-leaf-command.md): the `%%` memo type
 * binds `memo/tag` (Mod+Shift+K, rewrites `%%` to `%%!`) and `memo/boom` (Mod+Shift+J, throws), and
 * a throwing command is reported as one plugin error.
 */

const memoTagged = (page: Page) =>
	page.evaluate(() => (window as any).__test.getDocument().children[1]?.metadata?.tagged);

test.describe("a plugin text leaf's chords: the %% memo type", () => {
	let editor: MemoPage;

	test.beforeEach(async ({ page }) => {
		editor = new MemoPage(page);
		await editor.gotoSeed();
	});

	test('a bound plugin command tags the memo through its bytes, and a reload keeps the tag', async ({
		page
	}) => {
		await editor.memo.click();
		await page.keyboard.press('ControlOrMeta+Shift+K');

		await editor.bridge.waitForSourceContains('%%! memo text');
		expect(await memoTagged(page)).toBe(true);

		const source = await editor.bridge.getSource();
		await editor.loadContent(source);
		expect(await memoTagged(page)).toBe(true);
	});

	test('one undo after typing then the command takes back only the tag', async ({ page }) => {
		await editor.memo.click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await editor.typeSlowly('!');
		await editor.bridge.waitForSourceContains('%% memo text!');

		await page.keyboard.press('ControlOrMeta+Shift+K');
		await editor.bridge.waitForSourceContains('%%! memo text!');

		await page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceContains('%% memo text!');
		expect(await memoTagged(page)).toBe(false);
	});

	test('the caret stays on the text it was in, so the next letter lands there', async ({
		page
	}) => {
		await editor.memo.click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('ArrowLeft');

		await page.keyboard.press('ControlOrMeta+Shift+K');
		await editor.bridge.waitForSourceContains('%%! memo tex');
		await page.keyboard.type('!');
		await editor.bridge.waitForSourceContains('%%! memo tex!t');
	});

	test('a throwing command is contained: one plugin error, no uncaught pageerror', async ({
		page
	}) => {
		await page.evaluate(() => (window as any).__test.startErrorCapture());

		await editor.memo.click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('ControlOrMeta+Shift+J');

		await page.waitForFunction(
			() => (window as any).__test.getCapturedErrors().includes('subscriber'),
			null,
			{ timeout: 5000 }
		);
		const origins = await capturedErrors(page);
		expect(origins.filter((o) => o === 'subscriber')).toHaveLength(1);

		// The gesture did nothing but consume the key, and the editor stays interactive.
		await page.keyboard.type('!');
		await editor.bridge.waitForSourceContains('%% memo text!');
	});

	// A delete at the leaf's edge runs what plain Backspace binds there, by key or soft keyboard.
	test("a soft keyboard's Backspace at the memo's start runs the leaf's Backspace binding", async ({
		page
	}) => {
		await page.evaluate(() =>
			(window as any).__test.setKeybindings([
				{ chord: 'Backspace', command: 'memo/tag', kind: 'memo/memo' }
			])
		);
		await editor.memo.click();
		await page.keyboard.press(edgeKey('lineStart'));
		await page.evaluate(() => {
			const init = { inputType: 'deleteContentBackward', bubbles: true, cancelable: true };
			document.activeElement!.dispatchEvent(new InputEvent('beforeinput', init));
		});
		await editor.bridge.waitForSourceContains('%%! memo text');
		expect(await memoTagged(page)).toBe(true);
	});
});
