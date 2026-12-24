import { test, expect } from '../../fixtures';
import { clickInPlace } from '../../click-in-place';
import { edgeKey } from '../../platform-keys';
import { attachIme } from '../../simulation/ime';
import { PluginsPage } from './helpers';
import type { Page } from '@playwright/test';

// The opening line of a `:::` type with one name, the caret in it
// (`requirements/plugins/one-name-title.md`), on `/test/plugins?seed=carousel`.

const PICTURE = '![The ridge](/test-fixtures/photos/mountain-500x350.png)';
/** `Before`, the box opened by `opener`, `After`. */
const doc = (opener: string) => `Before\n\n${opener}\n\n${PICTURE}\n\n:::\n\nAfter\n`;
const TITLED = ':::carousel Trip';
const BARE = ':::carousel';

const ROW = "[data-block-path='[1,0]'] [contenteditable]";

/** What the title row shows: whether its `:::name` paints, and its text on screen. */
const shows = (page: Page) =>
	page.evaluate((row) => {
		const el = document.querySelector<HTMLElement>(row)!;
		const name = el.querySelector('.md-marker')!;
		return { name: getComputedStyle(name).display !== 'none', text: el.innerText.trim() };
	}, ROW);

async function open(
	page: Page,
	source: string,
	mode: 'live' | 'preview-block' | 'preview-inline' | 'source' = 'live'
): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins(source.includes(':::strip') ? 'strip' : 'carousel');
	await editor.loadContent(source);
	await editor.setPresentationMode(mode);
	await editor.waitForRenderFlush();
	return editor;
}

/** The caret at the title's start, as an arrow from the line above leaves it. */
async function arrive(editor: PluginsPage): Promise<void> {
	await editor.focusBlockAtPath([0], 0);
	await editor.page.keyboard.press('ArrowDown');
	await expect.poll(async () => (await editor.bridge.getSelection())?.focus.path).toEqual([1, 0]);
	await editor.page.keyboard.press(edgeKey('lineStart'));
}

test.describe('a one-name box keeps its title look in live mode', () => {
	for (const [opener, text] of [
		[TITLED, 'Trip'],
		[BARE, ''],
		[':::strip Trip', 'Trip'],
		[':::strip', '']
	])
		test(`${opener}: the caret in the line shows no name`, async ({ page }) => {
			const editor = await open(page, doc(opener));
			await clickInPlace(page.locator(ROW));
			await expect(page.locator(ROW)).toBeFocused();
			expect(await shows(page)).toEqual({ name: false, text });
			await arrive(editor);
			expect(await shows(page)).toEqual({ name: false, text });
		});

	for (const [opener, text] of [
		[':::note Trip', ':::note Trip'],
		[':::foo Trip', ':::foo Trip']
	])
		test(`${opener}: a name there is to type still shows at the caret`, async ({ page }) => {
			const editor = await open(page, doc(opener));
			await arrive(editor);
			expect(await shows(page)).toEqual({ name: true, text });
		});

	for (const mode of ['preview-block', 'preview-inline', 'source'] as const)
		test(`${mode} shows the name at the caret, as before`, async ({ page }) => {
			const editor = await open(page, doc(TITLED), mode);
			await arrive(editor);
			expect(await shows(page)).toEqual({ name: true, text: TITLED });
		});
});

test.describe('typing in a one-name title', () => {
	// [row, the opening line, the keys after the caret arrives, the line then]
	const ROWS: [string, string, string[], string][] = [
		['a letter at the start', TITLED, ['x'], ':::carousel xTrip'],
		['a letter at the end', TITLED, [edgeKey('lineEnd'), 'x'], ':::carousel Tripx'],
		['Backspace at the start keeps the box', TITLED, ['Backspace'], TITLED],
		[
			'the title deleted a letter at a time, then typed',
			TITLED,
			[edgeKey('lineEnd'), ...Array(5).fill('Backspace'), 'x'],
			':::carousel x'
		],
		[
			'the title selected and typed over',
			TITLED,
			['Shift+' + edgeKey('lineEnd'), 'Q'],
			':::carousel Q'
		],
		['the whole title selected and typed over', TITLED, ['ControlOrMeta+a', 'Q'], ':::carousel Q'],
		['Delete along the title and past it', TITLED, Array(6).fill('Delete'), ':::carousel '],
		['a letter in an untitled box', BARE, ['x'], ':::carousel x'],
		['a dash in an untitled box', BARE, ['-'], ':::carousel -'],
		[
			'Backspace in an untitled box keeps it',
			BARE,
			['Backspace', 'Backspace', 'x'],
			':::carousel x'
		]
	];
	for (const [name, opener, keys, line] of ROWS)
		test(`${name}, and undo puts the document back`, async ({ page }) => {
			const source = doc(opener);
			const editor = await open(page, source);
			await arrive(editor);
			for (const key of keys) await page.keyboard.press(key);
			await editor.waitForRenderFlush();
			expect(await editor.bridge.getSource()).toBe(doc(line));
			await editor.endTypingBatch();
			for (let i = 0; i < keys.length && (await editor.bridge.getSource()) !== source; i++)
				await editor.undo();
			expect(await editor.bridge.getSource()).toBe(source);
		});

	test('a composition in an untitled box starts its title', async ({ page }) => {
		const editor = await open(page, doc(BARE));
		await arrive(editor);
		const ime = await attachIme(page);
		await ime.compose('か');
		await ime.commit('か');
		// No letter of a name, so it ends the name where it stands and needs no space.
		await editor.bridge.waitForSourceEquals(doc(':::carouselか'));
		expect(await shows(page)).toEqual({ name: false, text: 'か' });
	});

	test('a press in an untitled box puts the caret where a letter starts the title', async ({
		page
	}) => {
		const editor = await open(page, doc(BARE));
		await clickInPlace(page.locator(ROW));
		expect(await editor.bridge.getSelection()).toMatchObject({
			focus: { path: [1, 0], offset: 11 }
		});
		const hint = () => page.locator(ROW).evaluate((el) => getComputedStyle(el, '::before').content);
		expect(await hint()).toBe('"Title"');
		await page.keyboard.type('x');
		await editor.bridge.waitForSourceEquals(doc(':::carousel x'));
		expect(await hint()).toBe('none');
	});

	for (const opener of [TITLED, BARE])
		test(`${opener}: ArrowLeft at the title's start leaves for the line above`, async ({
			page
		}) => {
			const editor = await open(page, doc(opener));
			await arrive(editor);
			await page.keyboard.press('ArrowLeft');
			expect(await editor.bridge.getSelection()).toMatchObject({ focus: { path: [0], offset: 6 } });
		});
});
