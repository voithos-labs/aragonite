import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';

test.describe('typing a divider', () => {
	let editor: EditorPage;

	test.beforeEach(({ page }) => {
		editor = new EditorPage(page);
	});

	for (const { name, source, path, typed, expected } of [
		{ name: 'alone', source: 'x\n', path: [0], typed: '---', expected: '---\n\nhi\n' },
		{
			name: 'between two paragraphs',
			source: 'Before\n\nx\n\nAfter\n',
			path: [1],
			typed: '---',
			expected: 'Before\n\n---\n\nhi\n\nAfter\n'
		},
		{ name: 'as stars', source: 'x\n', path: [0], typed: '***', expected: '***\n\nhi\n' },
		{
			name: 'in a quote',
			source: '> x\n',
			path: [0, 0],
			typed: '---',
			expected: '> ---\n>\n> hi\n'
		},
		{
			name: 'in a list item',
			source: '* a\n* x\n',
			path: [0, 1, 0],
			typed: '---',
			expected: '* a\n* ---\n\n  hi\n'
		},
		{
			name: 'as the text of a to-do, where it stays text',
			source: '- [ ] x\n',
			path: [0, 0, 0],
			typed: '---',
			expected: '- [ ] ---hi\n'
		}
	]) {
		test(`${name}: what is typed next lands after it`, async ({ page }) => {
			await editor.openDocument(source);
			await editor.focusBlockAtPath(path, 1);
			await page.keyboard.press('Backspace');
			await editor.typeSlowly(`${typed}hi`);
			await editor.bridge.waitForSourceEquals(expected);
		});
	}

	test('no divider is highlighted once it forms', async ({ page }) => {
		await editor.openDocument('x\n');
		await editor.focusBlockEnd(0);
		await page.keyboard.press('Backspace');
		await editor.typeSlowly('---');
		await expect(page.locator('.thematic-break-block')).toHaveCount(1);
		await expect(page.locator('.thematic-break-block:focus-within')).toHaveCount(0);
	});
});
