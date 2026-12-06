import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { EDITING_MODES as MODES } from '../../mode-switch';

// A bullet marker typed at the start of a last paragraph with no final line break turns it into
// one list item, and the commit's dev checks stay quiet (the fixture fails on any warning).

const SEEDS = [
	{ shape: 'a lone paragraph', seed: 'para', block: 0, expected: '- xpara' },
	{
		shape: 'a paragraph after a blank line',
		seed: 'a\n\npara',
		block: 1,
		expected: 'a\n\n- xpara'
	},
	{
		shape: 'a CRLF paragraph after a blank line',
		seed: 'a\r\n\r\npara',
		block: 1,
		expected: 'a\r\n\r\n- xpara'
	}
];

// Typing on an unterminated last line adds a line ending, so the checks trim it.
const trimEnding = (source: string) => source.replace(/\r?\n$/, '');

test.describe('text editing, a bullet typed into an unterminated last line', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const mode of MODES) {
		for (const { shape, seed, block, expected } of SEEDS) {
			test(`\`- \` before ${shape} makes one list item (${mode})`, async ({ page }) => {
				await editor.setPresentationMode(mode);
				await editor.loadContent(seed);
				expect(await editor.bridge.getSource()).toBe(seed);
				await editor.focusBlockStart(block);
				await page.keyboard.type('- ');
				await page.keyboard.type('x');

				await expect.poll(async () => trimEnding(await editor.bridge.getSource())).toBe(expected);
				expect(await editor.bridge.getBlockCount()).toBe(block + 1);
				expect(await editor.bridge.getBlockKind(block)).toBe('list');
				expect(await editor.parseConverged()).toBe(true);
			});
		}
	}
});

// An item edit at an unterminated last item leaves the bytes its twin with a final line break
// leaves, less that break: never a line of spaces under the edited item.
test.describe('text editing, a list edit at an unterminated last item', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('Enter at the start of the last item opens an empty item above it', async ({ page }) => {
		await editor.loadContent('1. a\n2. b');
		await editor.focusBlockAtPath([0, 1, 0], 0);
		await page.keyboard.press('Enter');
		await editor.bridge.waitForSourceEquals('1. a\n2. \n3. b');

		await page.keyboard.type('x');
		await editor.bridge.waitForSourceEquals('1. a\n2. \n3. xb');
	});

	test('Tab, then Shift+Tab, on the last item gives back the bytes it had', async ({ page }) => {
		await editor.loadContent('- one\n- two');
		await editor.focusBlockAtPath([0, 1, 0], 0);
		await page.keyboard.press('Tab');
		await editor.bridge.waitForSourceEquals('- one\n  - two');
		await page.keyboard.press('Shift+Tab');
		await editor.bridge.waitForSourceEquals('- one\n- two');
		expect(await editor.parseConverged()).toBe(true);
	});
});
