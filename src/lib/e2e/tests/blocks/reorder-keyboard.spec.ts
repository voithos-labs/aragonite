import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { edgeKey } from '../../platform-keys';

// Reorder finds the block from the caret path and moves it among its siblings, or the nearest
// block around it that has one. The caret keeps its place in its own text, so a character typed
// after the move goes where it would have gone before it.
test.describe('keyboard reorder', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('Alt+ArrowDown moves a top-level block down, the caret kept in its text', async () => {
		await editor.loadContent('A\n\nBcd\n\nC\n');
		await editor.focusBlockAtPath([1], 1);
		await editor.page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceEquals('A\n\nC\n\nBcd\n');
		await editor.page.keyboard.type('X');
		await editor.bridge.waitForSourceEquals('A\n\nC\n\nBXcd\n');
	});

	test('Alt+ArrowUp moves the third list item up (index >= 2)', async () => {
		await editor.loadContent('- one\n- two\n- three\n');
		await editor.page.locator('[contenteditable="true"]', { hasText: 'three' }).click();
		await editor.page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceMatches(/- one[\s\S]*- three[\s\S]*- two/);
	});

	test('Alt+ArrowDown moves the first list item down', async () => {
		await editor.loadContent('- one\n- two\n- three\n');
		await editor.page.locator('[contenteditable="true"]', { hasText: 'one' }).click();
		await editor.page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceMatches(/- two[\s\S]*- one[\s\S]*- three/);
	});

	// "9. " and "10. " differ in length, so the caret's place in the text must not shift with it.
	for (const { chord, from, expected } of [
		{ chord: 'Alt+ArrowDown', from: 8, expected: '10. iteXm9\n' },
		{ chord: 'Alt+ArrowUp', from: 9, expected: '9. iteXm10\n' }
	]) {
		test(`${chord} across 9 and 10 keeps the caret's place past the new marker`, async () => {
			const doc = Array.from({ length: 10 }, (_, i) => `${i + 1}. item${i + 1}`).join('\n');
			await editor.loadContent(doc + '\n');
			await editor.focusBlockAtPath([0, from, 0], 3);
			await editor.page.keyboard.press(chord);
			await editor.waitForRenderFlush();
			await editor.page.keyboard.type('X');
			await editor.bridge.waitForSourceContains(expected);
		});
	}

	for (const { item, expected } of [
		{ item: 2, expected: '8. a\n9. c\n10. b\n' },
		{ item: 1, expected: '8. b\n9. a\n10. c\n' }
	]) {
		test(`Alt+ArrowUp on item ${item} keeps a list that starts at 8 starting at 8`, async () => {
			await editor.loadContent('8. a\n9. b\n10. c\n');
			await editor.focusBlockAtPath([0, item, 0], 1);
			await editor.page.keyboard.press('Alt+ArrowUp');
			await editor.bridge.waitForSourceEquals(expected);
		});
	}

	test('Alt+ArrowUp moves a blockquote child up; single undo restores', async () => {
		await editor.loadContent('> a\n>\n> b\n');
		await editor.page.locator('[contenteditable="true"]', { hasText: 'b' }).click();
		await editor.page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceMatches(/> b[\s\S]*> a/);
		await editor.page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceEquals('> a\n>\n> b\n');
	});

	// Any top-level block can be reordered, not only prose: a leaf kind takes the chord through
	// its own `runCommand` and reorder context, not through `TextEditableBlock`.
	test('Alt+ArrowDown moves a fenced code block below its sibling; single undo restores', async () => {
		await editor.loadContent('```\ncode\n```\n\ntail\n');
		await editor.getBlock(0).click(); // caret inside the code block
		await editor.page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceMatches(/tail[\s\S]*```[\s\S]*code[\s\S]*```/);
		await editor.page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceEquals('```\ncode\n```\n\ntail\n');
	});

	test('Alt+ArrowUp moves a thematic break above its sibling', async () => {
		await editor.loadContent('lead\n\n---\n');
		await editor.getBlock(1).click(); // focus the divider, which lands on its editing host
		await editor.page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceMatches(/---[\s\S]*lead/);
	});

	test('Alt+ArrowUp on a heading flush between a paragraph and a table keeps the table', async () => {
		await editor.loadContent('a\n# h\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		await editor.page.locator('[contenteditable="true"]', { hasText: 'h' }).first().click();
		await editor.page.keyboard.press('Alt+ArrowUp');

		await expect
			.poll(() => editor.bridge.getSource())
			.toBe('# h\na\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		expect(await editor.bridge.getBlockKind(2)).toBe('table');
		expect(await editor.parseConverged()).toBe(true);
	});

	// A block with nothing to trade places with moves the nearest block around it that has one, and
	// the caret keeps its place in its own text; one undo after the typed letter's puts it all back.
	for (const { name, doc, path, chord, expected } of [
		{
			name: "a quote's only child moves the quote down",
			doc: '> abc\n\npara\n',
			path: [0, 0],
			chord: 'Alt+ArrowDown',
			expected: 'para\n\n> aXbc\n'
		},
		{
			name: "a quote's only child moves the quote up",
			doc: 'para\n\n> abc\n',
			path: [1, 0],
			chord: 'Alt+ArrowUp',
			expected: '> aXbc\n\npara\n'
		},
		{
			name: "a quote's last child moves the quote",
			doc: '> one\n>\n> abc\n\npara\n',
			path: [0, 1],
			chord: 'Alt+ArrowDown',
			expected: 'para\n\n> one\n>\n> aXbc\n'
		},
		{
			name: 'a lone list item moves its list',
			doc: '- abc\n\npara\n',
			path: [0, 0, 0],
			chord: 'Alt+ArrowDown',
			expected: 'para\n\n- aXbc\n'
		},
		{
			name: "a list's last item moves the list",
			doc: '- one\n- abc\n\npara\n',
			path: [0, 1, 0],
			chord: 'Alt+ArrowDown',
			expected: 'para\n\n- one\n- aXbc\n'
		},
		{
			name: 'a nested lone item moves the item holding it',
			doc: '- one\n  - abc\n- two\n',
			path: [0, 0, 1, 0, 0],
			chord: 'Alt+ArrowDown',
			expected: '- two\n- one\n  - aXbc\n'
		},
		{
			name: 'a loose list item trades places across the blank line',
			doc: '1. one\n\n2. abc\n\n3. two\n',
			path: [1, 0, 0],
			chord: 'Alt+ArrowDown',
			expected: '1. one\n\n2. two\n\n3. aXbc\n'
		},
		{
			name: "a tight pair's last item trades with the loose run below",
			doc: '- one\n- abc\n\n- two\n',
			path: [0, 1, 0],
			chord: 'Alt+ArrowDown',
			expected: '- one\n- two\n\n- aXbc\n'
		},
		{
			name: "a loose list's last item takes every run past the block below",
			doc: '- one\n\n- abc\n\npara\n',
			path: [1, 0, 0],
			chord: 'Alt+ArrowDown',
			expected: 'para\n\n- one\n\n- aXbc\n'
		}
	]) {
		test(`${name}, the caret kept in its text`, async () => {
			await editor.loadContent(doc);
			await editor.focusBlockAtPath(path, 1);
			await editor.page.keyboard.press(chord);
			await editor.waitForRenderFlush();
			await editor.page.keyboard.type('X');
			await editor.bridge.waitForSourceEquals(expected);

			await editor.undo();
			await editor.undo();
			await editor.bridge.waitForSourceEquals(doc);
		});
	}

	// A move with no sibling in that direction must change nothing and add no undo entry, or it
	// silently eats a Ctrl+Z; the clamp's unit test skips the keymap dispatch.
	test('Alt+Arrow at a boundary is a no-op and creates no undo entry', async () => {
		await editor.loadContent('A\n\nB\n');
		await editor.page.locator('[contenteditable="true"]', { hasText: 'A' }).click();
		await editor.page.keyboard.press(edgeKey('lineStart'));
		await editor.page.keyboard.type('X');
		await editor.bridge.waitForSourceEquals('XA\n\nB\n');

		await editor.pressDeclined('Alt+ArrowUp'); // first block — nothing above
		expect(await editor.bridge.getSource()).toBe('XA\n\nB\n');

		await editor.page.keyboard.press('ControlOrMeta+z'); // undoes the typing, not a stray reorder
		await editor.bridge.waitForSourceEquals('A\n\nB\n');
	});
});
