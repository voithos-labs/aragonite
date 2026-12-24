import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { isChromium, skipUnlessSupported } from '../../browser-engine';
import {
	clipboardReads,
	dropClipboardRead,
	refuseClipboardReads,
	type ClipboardPayload
} from '../../clipboard-arm';
import { edgeKey, extendKey, isMacOS } from '../../platform-keys';
import { textRunCenter } from '../../text-runs';
import { wholeBlockInput } from '../../whole-block-input';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';
import { getCalls, gotoWithHook, releaseImport, setResponses } from './image-paste-harness';

// A menu's Paste is Ctrl+V's paste: the same clipboard lands the same bytes and hands the host the
// same pictures, from the prose menu, a table cell's menu and a finger's selection toolbar. macOS
// selects the word under a right-click, so there both pastes go over that word, not at a caret in it.
// Requirements: `requirements/clipboard/menu-paste.md`.

// A 1x1 PNG, which the system clipboard decodes on its way in.
const PNG =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHOT = '![[shot.png]]';

/** A place a paste is made, the document it is made in, and its two ways in: Ctrl+V and a menu. */
interface Place {
	name: string;
	doc: string;
	arrive(editor: EditorPage): Promise<void>;
	menu(editor: EditorPage, row: string): Promise<void>;
	/** The document once `text` landed at the place. */
	with(text: string): string;
}

const pickRow = (page: Page, row: string) =>
	page.getByRole('menuitem', { name: row, exact: true }).click();

const PROSE: Place = {
	name: 'the prose menu',
	doc: 'AB\n',
	async arrive(editor) {
		await editor.focusBlockAtPath([0], isMacOS ? 0 : 1);
		if (isMacOS) await editor.page.keyboard.press(extendKey('lineEnd'));
	},
	async menu(editor, row) {
		await editor.openBlockMenuAtSelection();
		await pickRow(editor.page, row);
	},
	with: (text) => (isMacOS ? `${text}\n` : `A${text}B\n`)
};

const CELL: Place = {
	name: 'a table cell’s menu',
	doc: '| A |\n| --- |\n| 12 |\n',
	async arrive(editor) {
		await editor.page.locator('.table-cell').nth(1).click();
		await editor.page.keyboard.press(edgeKey('lineStart'));
		await editor.page.keyboard.press(isMacOS ? extendKey('lineEnd') : 'ArrowRight');
	},
	async menu(editor, row) {
		await editor.rightClickAtSelection();
		await pickRow(editor.page, row);
	},
	with: (text) => `| A |\n| --- |\n| ${isMacOS ? text : `1${text}2`} |\n`
};

const TOOLBAR: Place = {
	name: 'a finger’s selection toolbar',
	doc: 'AB cd\n',
	async arrive(editor) {
		// A tap elsewhere first, so the last run's taps never count toward this double tap.
		const away = await textRunCenter(editor.page, 'AB');
		await editor.page.touchscreen.tap(away.x, away.y);
		const at = await textRunCenter(editor.page, 'cd');
		await editor.page.touchscreen.tap(at.x, at.y);
		await editor.page.touchscreen.tap(at.x, at.y);
		await expect
			.poll(() => editor.bridge.getSelectionPaths())
			.toEqual({ anchor: { path: [0], offset: 3 }, focus: { path: [0], offset: 5 } });
	},
	async menu(editor) {
		const box = (await editor.page.locator('[data-testid="toolbar-paste"]').boundingBox())!;
		await editor.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
	},
	with: (text) => `AB ${text}\n`
};

/** The document and the host's imports once `paste` took `clip` at `place`. */
async function pasted(
	editor: EditorPage,
	place: Place,
	clip: ClipboardPayload,
	paste: () => Promise<void>,
	expected: string
): Promise<{ source: string; imports: number }> {
	const { page } = editor;
	await editor.loadContent(place.doc);
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await setResponses(page, [{ markdown: SHOT }]);
	await editor.seedClipboard(clip);
	await place.arrive(editor);
	await paste();
	if (expected === place.doc) await editor.waitForNoSourceMutation();
	else await editor.bridge.waitForSourceEquals(expected);
	return { source: await editor.bridge.getSource(), imports: (await getCalls(page)).length };
}

/** Ctrl+V and the menu's `row` at `place` with `clip`, each landing `expected`. */
async function twins(
	editor: EditorPage,
	place: Place,
	clip: ClipboardPayload,
	expected: string,
	imports: number
): Promise<void> {
	const byKey = await pasted(editor, place, clip, () => editor.paste(), expected);
	const byMenu = await pasted(editor, place, clip, () => place.menu(editor, 'Paste'), expected);
	expect(byKey).toEqual({ source: expected, imports });
	expect(byMenu).toEqual(byKey);
}

const PICTURE = { 'image/png': PNG };

test.describe('a menu’s Paste of a picture, beside Ctrl+V', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	for (const place of [PROSE, CELL]) {
		test(`a picture alone, from ${place.name}`, async () => {
			await twins(editor, place, PICTURE, place.with(SHOT), 1);
		});
	}

	test('a picture with text and HTML beside it, as an office app copies one', async () => {
		const clip = { ...PICTURE, 'text/plain': 'cell', 'text/html': '<table><td>cell</td></table>' };
		await twins(editor, PROSE, clip, PROSE.with(SHOT), 1);
	});

	test('a slow import lands where it was aimed, after the caret moved', async ({ page }) => {
		for (const paste of [() => editor.paste(), () => PROSE.menu(editor, 'Paste')]) {
			await editor.loadContent('AB\n\nmore\n');
			await page.evaluate(() => (window as any).__test.imagePaste.reset());
			await setResponses(page, [{ markdown: SHOT, hold: true }]);
			await editor.seedClipboard(PICTURE);
			await PROSE.arrive(editor);
			await paste();
			await expect.poll(async () => (await getCalls(page)).length).toBe(1);
			await editor.focusBlockAtPath([0], 2);
			await releaseImport(page);
			await editor.bridge.waitForSourceEquals(`${PROSE.with(SHOT)}\nmore\n`);
		}
	});

	test('Paste as plain text takes the text and leaves the picture', async () => {
		const byMenu = await pasted(
			editor,
			PROSE,
			{ ...PICTURE, 'text/plain': 'a*b' },
			() => PROSE.menu(editor, 'Paste as plain text'),
			PROSE.with('a\\*b')
		);
		expect(byMenu.imports).toBe(0);
	});

	test('the editor’s own copy of a picture pastes its Markdown', async ({ page }) => {
		test.skip(!isChromium(page), 'the real copy of a real PNG needs the system clipboard');
		const IMAGE = '![pic|40x30](/test-fixtures/sample.png)';
		for (const paste of [() => editor.paste(), () => PROSE.menu(editor, 'Paste')]) {
			await editor.loadContent(`AB\n\n${IMAGE}\n`);
			await page.evaluate(() => (window as any).__test.imagePaste.reset());
			await waitForAllImagesLoaded(page);
			await page.locator('[data-image-widget] img').click();
			await page.keyboard.press('ControlOrMeta+c');
			await expect.poll(() => editor.clipboard.types()).toContain('image/png');
			await PROSE.arrive(editor);
			await paste();
			await editor.bridge.waitForSourceEquals(`${PROSE.with(IMAGE)}\n${IMAGE}\n`);
			expect(await getCalls(page)).toEqual([]);
		}
	});

	test('the editor’s own copy of a range pastes as that copy', async ({ page }) => {
		const landed: string[] = [];
		for (const paste of [() => editor.paste(), () => PROSE.menu(editor, 'Paste')]) {
			await editor.loadContent('AB\n\n- one\n- two\n');
			await editor.seedClipboard('before the copy');
			await editor.focusBlockAtPath([1, 0, 0], 0);
			await page.keyboard.press(extendKey('docEnd'));
			await editor.waitForCrossBlock(true);
			await page.keyboard.press('ControlOrMeta+c');
			await editor.waitForClipboardContains('- one\n- two');
			await PROSE.arrive(editor);
			await paste();
			await editor.bridge.waitForSourceContains(isMacOS ? 'two\n\n- one' : 'twoB');
			landed.push(await editor.bridge.getSource());
		}
		expect(landed[1]).toBe(landed[0]);
	});

	test('Replace with clipboard takes the text and leaves the picture', async ({ page }) => {
		const doc = 'above\n\n---\n\nbelow\n';
		await editor.loadContent(doc);
		await editor.seedClipboard({ ...PICTURE, 'text/plain': 'NEW' });
		await editor.focusBlockEnd(0);
		await page.keyboard.press('ArrowDown');
		await expect(wholeBlockInput(page.locator('.thematic-break-block'))).toBeFocused();
		await editor.openBlockMenuAtSelection();
		await pickRow(page, 'Replace with clipboard');
		await editor.bridge.waitForSourceEquals('above\n\nNEW\n\nbelow\n');
		expect(await getCalls(page)).toEqual([]);
	});
});

test.describe('a menu’s Paste of a picture from a finger’s toolbar, beside Ctrl+V', () => {
	test.use({ hasTouch: true });

	test('a picture alone', async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		skipUnlessSupported(page, 'doubleTap');
		const editor = await gotoWithHook(page);
		await twins(editor, TOOLBAR, PICTURE, TOOLBAR.with(SHOT), 1);
	});
});

test.describe('a menu’s Paste of text, beside Ctrl+V', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	const TEXTS = [
		{ name: 'text alone', clip: 'xy', landed: PROSE.with('xy') },
		{ name: 'empty text', clip: '', landed: PROSE.doc },
		{ name: 'CRLF text', clip: 'x\r\ny', landed: PROSE.with('x\ny') }
	];
	for (const row of TEXTS) {
		test(row.name, async () => {
			await twins(editor, PROSE, row.clip, row.landed, 0);
		});
	}

	test('a refused read asks once and writes nothing', async ({ page }) => {
		await editor.loadContent(PROSE.doc);
		await PROSE.arrive(editor);
		await refuseClipboardReads(page);
		await PROSE.menu(editor, 'Paste');
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(PROSE.doc);
		expect(await clipboardReads(page)).toBe(1);
		expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
	});

	test('a browser with no read() pastes the text alone', async ({ page }) => {
		await editor.loadContent(PROSE.doc);
		await editor.seedClipboard({ ...PICTURE, 'text/plain': 'words' });
		await PROSE.arrive(editor);
		await dropClipboardRead(page);
		await PROSE.menu(editor, 'Paste');
		await editor.bridge.waitForSourceEquals(PROSE.with('words'));
		expect(await getCalls(page)).toEqual([]);
	});
});

test.describe('a menu’s Paste of a picture on a host that imports none, beside Ctrl+V', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('the text beside the picture lands, and a picture alone lands nothing', async () => {
		await twins(editor, PROSE, { ...PICTURE, 'text/plain': 'PLAIN' }, PROSE.with('PLAIN'), 0);
		await twins(editor, PROSE, PICTURE, PROSE.doc, 0);
	});
});
