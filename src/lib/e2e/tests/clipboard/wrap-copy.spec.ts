import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { isChromium } from '../../browser-engine';
import { createClipboardArm } from '../../clipboard-arm';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { dragSelection } from '../../selection-drag';
import { textRunCenter } from '../../text-runs';
import { PluginsPage } from '../plugins/helpers';

/** A wrap whose copy is its content: the words for other apps, every version for the editor. */

const WRAP = '<alt>big</alt><!--1 / quiet / silent -->';
const sides = (text: string) => text.replaceAll('⟨big⟩', WRAP);
const DOC = sides('The ⟨big⟩ dog.\n\nBelow it.\n');
const CUT_BELOW = sides('The dog.\n\nBelow it.⟨big⟩ \n');

test.describe('a wrap that copies as its words', () => {
	let editor: PluginsPage;
	const source = () => editor.bridge.getSource();
	const press = async (...keys: string[]) => {
		for (const key of keys) await editor.page.keyboard.press(key);
	};

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins('versions');
		await editor.setPresentationMode('live');
		await editor.loadContent(DOC);
	});

	/** The words and the space after them, selected by the keyboard. */
	async function selectWords() {
		await editor.focusBlockAtPath([0], 0);
		await press(edgeKey('lineStart'), ...Array<string>(4).fill('ArrowRight'));
		await press(...Array<string>(4).fill('Shift+ArrowRight'));
	}

	async function caretBelow() {
		await editor.focusBlockAtPath([1], 0);
		await press(edgeKey('lineEnd'));
	}

	async function pickRow(at: { x: number; y: number }, name: string | RegExp) {
		await editor.page.mouse.click(at.x, at.y, { button: 'right' });
		await editor.page.getByRole('menuitem', { name, exact: true }).click();
	}

	test('cut and pasted elsewhere, by keys', async () => {
		await selectWords();
		await press('ControlOrMeta+x');
		await expect.poll(source).toBe('The dog.\n\nBelow it.\n');
		expect(await editor.readClipboard()).toBe('big ');
		await caretBelow();
		await editor.paste();
		await expect.poll(source).toBe(CUT_BELOW);
	});

	test('cut and pasted where it was', async () => {
		await selectWords();
		await press('ControlOrMeta+x');
		await expect.poll(source).toBe('The dog.\n\nBelow it.\n');
		await editor.paste();
		await expect.poll(source).toBe(DOC);
	});

	test('cut and pasted by the menu', async ({ page }) => {
		await selectWords();
		await pickRow(await textRunCenter(page, 'big'), 'Cut');
		await expect.poll(source).toBe('The dog.\n\nBelow it.\n');
		expect(await editor.readClipboard()).toBe('big ');
		await caretBelow();
		// A right-click puts the caret where it lands, so the wrap goes in there.
		await pickRow(await textRunCenter(page, 'Below'), 'Paste');
		await expect.poll(async () => (await source()).includes(`${WRAP} `)).toBe(true);
	});

	test('pasted as plain text it is the words', async ({ page }) => {
		await selectWords();
		await press('ControlOrMeta+c');
		await pickRow(await textRunCenter(page, 'Below'), 'Paste as plain text');
		await expect.poll(async () => (await source()).split('big').length).toBe(3);
		expect((await source()).split('<alt>').length).toBe(2);
	});

	test('a block the menu copies, and one it replaces', async ({ page }) => {
		await editor.loadContent(sides('> The ⟨big⟩ dog.\n\n> q\n\nBelow it.\n'));
		const quote = (i: number) => page.locator('[data-block-kind="blockquote"]').nth(i);
		await quote(0).click({ button: 'right', position: { x: 3, y: 5 } });
		await page.getByRole('menuitem', { name: 'Copy quote' }).click();
		await editor.waitForClipboardContains('dog');
		expect(await editor.readClipboard()).toBe('> The big dog.');
		await quote(1).click({ button: 'right', position: { x: 3, y: 5 } });
		await page.getByRole('menuitem', { name: 'Replace with clipboard' }).click();
		await expect.poll(source).toBe(sides('> The ⟨big⟩ dog.\n\n> The ⟨big⟩ dog.\n\nBelow it.\n'));
	});

	test('dragged to another paragraph it moves whole', async ({ page }) => {
		await selectWords();
		await dragSelection(page, await textRunCenter(page, 'big'), await textRunCenter(page, 'Below'));
		await expect.poll(async () => (await source()).startsWith('The dog.')).toBe(true);
		expect((await source()).split(`${WRAP} `).length).toBe(2);
	});

	for (const [mode, text] of [
		['preview-block', 'The big dog.'],
		['preview-inline', 'The big dog.'],
		['source', DOC.split('\n')[0]]
	] as const) {
		test(`copied in ${mode}`, async () => {
			await editor.setPresentationMode(mode);
			await editor.focusBlockAtPath([0], 0);
			await press(edgeKey('lineStart'), `Shift+${edgeKey('lineEnd')}`, 'ControlOrMeta+c');
			await editor.waitForClipboardContains('dog.');
			expect(await editor.readClipboard()).toBe(text);
		});
	}

	for (const [name, below, steps, after] of [
		[
			'between another’s words',
			'A <alt>hello</alt><!--1 / hi --> b.',
			6,
			'A <alt>helbig lo</alt><!--1 / hi --> b.'
		],
		[
			'at the end of another’s words',
			'A <alt>hello</alt><!--1 / hi --> b.',
			8,
			`A <alt>hello</alt><!--1 / hi -->${WRAP}  b.`
		],
		[
			'in an empty one',
			'A <alt></alt><!--1 / hi --> b.',
			3,
			`A ${WRAP} <alt></alt><!--1 / hi --> b.`
		]
	] as const) {
		test(`pasted ${name}`, async () => {
			await editor.loadContent(`${DOC.split('\n')[0]}\n\n${below}\n`);
			await selectWords();
			await press('ControlOrMeta+c');
			await editor.focusBlockAtPath([1], 0);
			await press(edgeKey('lineStart'), ...Array<string>(steps).fill('ArrowRight'));
			await editor.paste();
			await expect.poll(async () => (await source()).split('\n')[2]).toBe(after);
		});
	}

	test('pasted in a table cell, and put there by insertMarkdown, it is the words', async ({
		page
	}) => {
		await editor.loadContent(`${DOC.split('\n')[0]}\n\n| a |\n| --- |\n| cee |\n`);
		await selectWords();
		await press('ControlOrMeta+c');
		await page.locator('.table-cell').nth(1).click();
		await press(edgeKey('lineEnd'));
		await editor.paste();
		await expect.poll(source).toContain('| ceebig |');
		await page.evaluate((md) => (window as any).__test.insertMarkdown(md), WRAP);
		await expect.poll(source).toMatch(/\| ceebig ?big \|/);
	});

	test('pasted in a code block it is the words', async ({ page }) => {
		await editor.loadContent(`${DOC.split('\n')[0]}\n\n\`\`\`\ncode\n\`\`\`\n`);
		await selectWords();
		await press('ControlOrMeta+c');
		const code = await textRunCenter(page, 'code');
		await page.mouse.click(code.x, code.y);
		await press(edgeKey('lineEnd'));
		await editor.paste();
		await expect.poll(source).toContain('\ncodebig \n');
	});

	test('an empty one alone is neither copied nor cut', async () => {
		const empty = '<alt></alt><!--1 / two -->\n\nBelow it.\n';
		await editor.loadContent(empty);
		await editor.seedClipboard('before');
		await editor.focusBlockAtPath([0], 0);
		await press(`Shift+${edgeKey('lineEnd')}`, 'ControlOrMeta+x');
		await caretBelow();
		await editor.paste();
		await expect.poll(source).toBe(empty.replace('it.', 'it.before'));
	});

	test.describe('after a reload', () => {
		test.beforeEach(async ({ page }) => {
			test.skip(!isChromium(page), 'the in-page clipboard store ends with the page');
			await selectWords();
			await press('ControlOrMeta+x');
			await expect.poll(source).toBe('The dog.\n\nBelow it.\n');
			await editor.gotoPlugins('versions');
			await editor.setPresentationMode('live');
			await editor.loadContent('One.\n\nTwo.\n');
		});

		test('a key pastes it whole', async () => {
			await editor.focusBlockAtPath([0], 0);
			await press(edgeKey('lineEnd'));
			await editor.paste();
			await expect.poll(source).toBe(`One.${WRAP} \n\nTwo.\n`);
		});

		test('the menu pastes its words', async ({ page }) => {
			await pickRow(await textRunCenter(page, 'Two'), 'Paste');
			await expect.poll(source).toContain('big ');
			expect(await source()).not.toContain('<alt>');
		});
	});
});

test.describe('a wrap taken to a second editor on the page', () => {
	/** Each editor's last block, its paragraph, as its bytes. */
	const paragraphs = (page: Page) =>
		page.evaluate(() =>
			(window as any).__parityDocuments.map(
				(read: () => { children: { raw: string }[] }) => read().children.at(-1)!.raw
			)
		);
	const moved = ['The dog.\n', `Beta paragraph${WRAP} \n`];

	// This page has no test bridge to aim with.
	async function onWords(page: Page) {
		const box = (await page.locator('.versions-set').first().boundingBox())!;
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	}
	async function pastBeta(page: Page) {
		const box = (await page.getByText('Beta paragraph').boundingBox())!;
		return { x: box.x + box.width - 20, y: box.y + box.height / 2 };
	}

	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/multi-editor?versions');
		const words = await onWords(page);
		await page.mouse.click(words.x, words.y);
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
	});

	test('by the clipboard', async ({ page }) => {
		await page.keyboard.press('ControlOrMeta+x');
		await expect.poll(() => paragraphs(page)).toEqual(['The dog.\n', 'Beta paragraph\n']);
		const end = await pastBeta(page);
		await page.mouse.click(end.x, end.y);
		await createClipboardArm(page).paste();
		await expect.poll(() => paragraphs(page)).toEqual(moved);
	});

	test('by a drag', async ({ page }) => {
		await dragSelection(page, await onWords(page), await pastBeta(page));
		await expect.poll(() => paragraphs(page)).toEqual(moved);
	});
});
