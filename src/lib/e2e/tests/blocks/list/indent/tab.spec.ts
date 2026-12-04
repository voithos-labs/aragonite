import { test, expect } from '../../../../fixtures';
import { EditorPage } from '../../../../editor-page';
import { edgeKey } from '../../../../platform-keys';

test.describe('list Tab', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('Tab over a selection inside an item nests the item', async () => {
		await editor.loadContent('- Item 1\n- Item 2\n');
		await editor.focusBlockAtPath([0, 1, 0], 1);
		await editor.page.keyboard.press('Shift+ArrowRight');
		await editor.page.keyboard.press('Shift+ArrowRight');
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceContains('- Item 1\n  - Item 2\n');
	});

	test('Tab appends to existing nested list', async () => {
		await editor.loadContent('- Item 1\n  - Nested\n- Item 2\n');
		const item2 = editor.page.locator('[contenteditable="true"]', { hasText: 'Item 2' });
		await item2.click();
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceContains('  - Nested\n  - Item 2');
	});

	test('ordered: Tab resets nested marker to 1', async () => {
		await editor.loadContent('1. First\n2. Second\n3. Third\n');
		const second = editor.page.locator('[contenteditable="true"]', { hasText: 'Second' });
		await second.click();
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceMatches(/\s+1\.\s*Second/);
		expect(await editor.bridge.getSource()).toMatch(/^2\.\s*Third/m);
	});

	test('ordered: Tab appending to existing ordered nested list continues the sequence', async () => {
		await editor.loadContent('1. A\n   1. AA\n   2. AB\n2. B\n');
		const b = editor.page.locator('[contenteditable="true"]', { hasText: /^B$/ });
		await b.click();
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceMatches(/^\s+3\. B$/m);
		const source = await editor.bridge.getSource();
		expect(source).toMatch(/^\s+1\. AA$/m);
		expect(source).toMatch(/^\s+2\. AB$/m);
		expect(source).not.toMatch(/^\s+1\. B$/m);
	});

	// A leaf handing `indentItem`'s `focus(-1)` straight to `cursor.setRaw` throws; only a target
	// that is not its item's first child reaches that, hence the extra paragraph.
	test('Tab cascades cursor to start of moved item continuation paragraph', async () => {
		await editor.loadContent('- Item 1\n- Item 2\n\n  continuation\n');
		// Item 2 is the second listItem at path [0, 1]; its first paragraph is the "Item 2" line,
		// so Tab there nests the whole multi-paragraph item under Item 1.
		await editor.focusBlockAtPath([0, 1, 0], 0);
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceMatches(/^\s+- Item 2/m);
		await editor.typeText('!');
		await editor.bridge.waitForSourceContains('!continuation');
		expect(await editor.bridge.getSource()).not.toContain('continuation!');
	});

	// Focus must follow the item through the container's change: `indentItem` focuses the moved
	// item's ref, and typing is the only way to tell that from a stale pre-move ref.
	test('Tab into an existing nested list focuses the moved item', async () => {
		await editor.loadContent('- one\n- two\n  - nested under two\n- three\n');

		const three = editor.page.locator('[contenteditable="true"]', { hasText: 'three' });
		await three.click();
		await editor.page.keyboard.press(edgeKey('lineStart'));
		await editor.page.keyboard.press('Tab');

		await editor.typeText('X');
		await editor.bridge.waitForSourceContains('Xthree');

		const src = await editor.bridge.getSource();
		expect(src).toContain('- nested under two');
		// Nesting, not just the typed char: bare 'Xthree' also passes when Tab
		// no-ops and only the typing lands.
		expect(src).toMatch(/^ {2}- Xthree$/m);
	});

	test('Tab on an item ending in a table lands at the start of its last cell', async () => {
		await editor.loadContent('- a\n- b\n\n  | h1 | h2 |\n  | -- | -- |\n  | c1 | c2 |\n');
		await editor.focusBlockAtPath([0, 1, 0], 0);
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceMatches(/^ {2}- b$/m);

		await editor.typeText('x');
		await editor.bridge.waitForSourceContains('x');
		expect(await editor.bridge.getSource()).toContain('| c1 | xc2 |');
	});

	test('Tab into a fresh nested list focuses the moved item', async () => {
		await editor.loadContent('- one\n- two\n- three\n');

		const two = editor.page.locator('[contenteditable="true"]', { hasText: /two$/ });
		await two.click();
		await editor.page.keyboard.press(edgeKey('lineStart'));
		await editor.page.keyboard.press('Tab');

		await editor.typeText('X');
		await editor.bridge.waitForSourceMatches(/- one\n {2}- Xtwo/);
	});

	// A blank line between items starts a list node of its own in the tree, so the item heading
	// that run has no sibling above it there, only the run above's last item.
	test('Tab on the first item of a loose list’s run nests it under the run above', async () => {
		await editor.loadContent('- a\n\n- b\n- c\n');
		await editor.focusBlockAtPath([1, 0, 0], 0);
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceEquals('- a\n\n  - b\n- c\n');

		await editor.typeText('X');
		await editor.bridge.waitForSourceEquals('- a\n\n  - Xb\n- c\n');
		await editor.undo();
		await editor.bridge.waitForSourceEquals('- a\n\n  - b\n- c\n');
		await editor.undo();
		await editor.bridge.waitForSourceEquals('- a\n\n- b\n- c\n');
	});
});

test.describe('list Tab in live mode', () => {
	test('Tab on an ordered run’s first item nests it, and the runs below count on', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await editor.loadContent('1. a\n\n2. b\n\n3. c\n');
		await editor.focusBlockAtPath([1, 0, 0], 0);
		await editor.page.keyboard.press('Tab');
		await editor.bridge.waitForSourceEquals('1. a\n\n   1. b\n\n2. c\n');

		await editor.typeText('X');
		await editor.bridge.waitForSourceEquals('1. a\n\n   1. Xb\n\n2. c\n');
	});
});
