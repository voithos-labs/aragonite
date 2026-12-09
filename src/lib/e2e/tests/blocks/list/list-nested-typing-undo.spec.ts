import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { edgeKey } from '../../../platform-keys';

test.describe('nested list item, typing + undo', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument('- item one\n- item two\n');
	});

	test('type into a list item → Ctrl+Z reverts the batch exactly', async () => {
		const before = await editor.bridge.getSource();

		const firstItem = editor.page.locator('[contenteditable="true"]', { hasText: 'item one' });
		await firstItem.click();
		await editor.page.keyboard.press(edgeKey('lineEnd'));

		await editor.typeSlowly(' extra');
		await editor.bridge.waitForSourceContains('item one extra');

		expect(await editor.bridge.getSource()).toContain('item one extra');

		await editor.undo();
		await editor.bridge.waitForSourceEquals(before);
	});

	// A focus change between sibling items must end the typing batch before the 250ms pause, or the
	// batch keyed on the outer container's index spans both leaves.
	test('focus change between sibling items inside debounce window still breaks the batch', async () => {
		const before = await editor.bridge.getSource();

		const firstItem = editor.page.locator('[contenteditable="true"]', { hasText: 'item one' });
		await firstItem.click();
		await editor.page.keyboard.press(edgeKey('lineEnd'));
		await editor.typeSlowly(' A');

		// The pause is held, so only the focus change can end the first batch.
		const secondItem = editor.page.locator('[contenteditable="true"]', { hasText: 'item two' });
		await secondItem.click();
		await editor.page.keyboard.press(edgeKey('lineEnd'));
		await editor.typeSlowly(' B');
		await editor.bridge.waitForSourceContains('item two B');

		await editor.undo();
		await editor.bridge.waitForSourceNotContains(' B');
		expect((await editor.bridge.getSource()).includes(' B')).toBe(false);
		expect((await editor.bridge.getSource()).includes(' A')).toBe(true);

		await editor.undo();
		await editor.bridge.waitForSourceEquals(before);
	});
});
