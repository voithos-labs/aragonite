import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { edgeKey, extendKey } from '../../platform-keys';
import { asLf } from '../../test-content';

for (const mode of ['source', 'live'] as const) {
	test.describe(`an empty heading in a paste, ${mode} mode`, () => {
		let editor: EditorPage;

		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto();
			await editor.setPresentationMode(mode);
		});

		const source = async () => asLf(await editor.bridge.getSource());

		test('stays above the text the caret lands in, and one undo takes the paste back', async () => {
			await editor.loadContent('one\n\ntwo\n');
			await editor.focusBlockStart(1);
			await editor.seedClipboard('#\n\nx');
			await editor.paste();
			await editor.bridge.waitForSourceContains('xtwo');
			await editor.waitForNoSourceMutation();
			expect(await source()).toBe('one\n\n#\n\nxtwo\n');

			await editor.typeText('Z');
			await editor.bridge.waitForSourceContains('Z');
			expect(await source()).toBe('one\n\n#\n\nxZtwo\n');

			await editor.undo();
			await editor.undo();
			await editor.bridge.waitForSourceEquals('one\n\ntwo\n');
		});

		test('comes back where it was cut from', async () => {
			await editor.loadContent('#\n\ntwo\n');
			await editor.focusBlockStart(1);
			await editor.page.keyboard.press(extendKey('docStart'));
			await editor.page.keyboard.press('ControlOrMeta+x');
			await editor.bridge.waitForSourceEquals('two\n');
			await editor.paste();
			await editor.bridge.waitForSourceContains('#');
			await editor.waitForNoSourceMutation();
			expect(await source()).toBe('#\n\ntwo\n');
		});

		test('turns into a paragraph once the caret goes in and leaves', async () => {
			await editor.loadContent('one\n\ntwo\n');
			await editor.focusBlockStart(1);
			await editor.seedClipboard('#\n\nx');
			await editor.paste();
			await editor.bridge.waitForSourceContains('#');
			await editor.clickBlock(1);
			await editor.page.keyboard.press(edgeKey('lineEnd'));
			await editor.clickBlock(0);
			await editor.bridge.waitForSourceEquals('one\n\n\nxtwo\n');
		});
	});
}
