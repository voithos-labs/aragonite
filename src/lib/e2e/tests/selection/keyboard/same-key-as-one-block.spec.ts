import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { PluginsPage } from '../../plugins/helpers';
import { WORD_MODIFIER, extendKey } from '../../../platform-keys';
import type { EditorSelection, SelectionPoint } from '../../../../selection/primitives';

// A key over a range across blocks does what it does inside one block
// (requirements/selection/keyboard/same-key-as-one-block.md).

const DOC = 'one\n\ntwo words\n\nthree\n';
const at = (block: number, offset: number): SelectionPoint => ({ path: [block], offset });
const ON_E = at(0, 2);
const THR_EE = at(2, 3);
const WORD_LEFT = `${WORD_MODIFIER}+Shift+ArrowLeft`;
const WORD_RIGHT = `${WORD_MODIFIER}+Shift+ArrowRight`;

interface Row {
	name: string;
	anchor: SelectionPoint;
	focus: SelectionPoint;
	/** Each Shift key and where the end goes. */
	ends: [string, SelectionPoint][];
	/** Each plain key and the document after a typed `x`. */
	carets: [string, string][];
}

const ROWS: Row[] = [
	{
		name: 'mid-text `two |words`',
		anchor: ON_E,
		focus: at(1, 4),
		ends: [
			['Shift+ArrowLeft', at(1, 3)],
			['Shift+ArrowRight', at(1, 5)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', at(2, 4)],
			[WORD_LEFT, at(1, 0)],
			[WORD_RIGHT, at(1, 9)]
		],
		carets: [
			['ArrowUp', 'onex\n\ntwo words\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nthrexe\n']
		]
	},
	{
		name: 'a block start `|two`',
		anchor: ON_E,
		focus: at(1, 0),
		ends: [
			['Shift+ArrowRight', at(1, 1)],
			[WORD_RIGHT, at(1, 4)],
			[extendKey('lineEnd'), at(1, 9)]
		],
		carets: [
			['ArrowUp', 'xone\n\ntwo words\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nxthree\n']
		]
	},
	{
		name: 'a block end `words|`',
		anchor: ON_E,
		focus: at(1, 9),
		ends: [
			['Shift+ArrowLeft', at(1, 8)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', at(2, 5)],
			[WORD_LEFT, at(1, 4)]
		],
		carets: []
	},
	{
		name: 'the last block start `|three`',
		anchor: ON_E,
		focus: at(2, 0),
		ends: [
			['Shift+ArrowRight', at(2, 1)],
			['Shift+ArrowDown', at(2, 5)],
			[WORD_RIGHT, at(2, 5)],
			[extendKey('lineEnd'), at(2, 5)]
		],
		carets: [
			['ArrowUp', 'one\n\nxtwo words\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nthree\n\nx\n']
		]
	},
	{
		name: 'the document end',
		anchor: ON_E,
		focus: at(2, 5),
		ends: [
			['Shift+ArrowLeft', at(2, 4)],
			['Shift+ArrowUp', at(1, 5)],
			[WORD_LEFT, at(2, 0)]
		],
		carets: [
			['ArrowUp', 'one\n\ntwo wxords\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nthree\n\nx\n']
		]
	},
	{
		name: 'upward, `two |words`',
		anchor: THR_EE,
		focus: at(1, 4),
		ends: [
			['Shift+ArrowLeft', at(1, 3)],
			['Shift+ArrowRight', at(1, 5)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', at(2, 4)]
		],
		carets: [['ArrowDown', 'one\n\ntwo words\n\nthrexe\n']]
	},
	{
		name: 'upward to the document start',
		anchor: THR_EE,
		focus: at(0, 0),
		ends: [
			['Shift+ArrowRight', at(0, 1)],
			[WORD_RIGHT, at(0, 3)]
		],
		carets: [
			['ArrowUp', 'xone\n\ntwo words\n\nthree\n'],
			['ArrowDown', 'one\n\nxtwo words\n\nthree\n']
		]
	},
	{
		name: 'upward, on the first line `o|ne`',
		anchor: THR_EE,
		focus: at(0, 1),
		ends: [],
		carets: [['ArrowUp', 'oxne\n\ntwo words\n\nthree\n']]
	}
];

async function select(editor: EditorPage, anchor: SelectionPoint, focus: SelectionPoint) {
	expect(await editor.bridge.setSelection({ anchor, focus })).toBe(true);
}

test.describe('a key over a range across blocks', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(DOC);
	});

	for (const row of ROWS) {
		for (const [key, end] of row.ends) {
			test(`end at ${row.name}: ${key} moves it as inside one block`, async ({ page }) => {
				await select(editor, row.anchor, row.focus);
				await page.keyboard.press(key);
				await expect
					.poll(() => editor.bridge.getSelection())
					.toEqual({ anchor: row.anchor, focus: end } satisfies EditorSelection);
			});
		}
		for (const [key, bytes] of row.carets) {
			test(`end at ${row.name}: ${key} collapses and moves a line`, async ({ page }) => {
				await select(editor, row.anchor, row.focus);
				await page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				await editor.typeSlowly('x');
				await editor.bridge.waitForSourceEquals(bytes);
			});
		}
	}

	// The expected end is where the browser puts it over the same text as one paragraph, whose second
	// line starts at offset 4.
	const LONG = 'word '.repeat(60).trim();
	for (const key of ['Shift+ArrowDown', 'ArrowDown']) {
		test(`${key} from a wrapped block's first line stays in it, on its next line`, async ({
			page
		}) => {
			await editor.loadContent(`one\n${LONG}\nthree\n`);
			await select(editor, ON_E, at(0, 4 + 7));
			await page.keyboard.press(key);
			const twin = (await editor.bridge.getSelection())!.focus.offset - 4;
			expect(twin).toBeGreaterThan(LONG.indexOf(' ', 40));

			await editor.loadContent(`one\n\n${LONG}\n\nthree\n`);
			await select(editor, ON_E, at(1, 7));
			await page.keyboard.press(key);
			await expect
				.poll(async () => (await editor.bridge.getSelection())?.focus)
				.toEqual(at(1, twin));
		});
	}

	test('an end on a rule: Shift+Right takes the rule whole, then reaches the next block', async ({
		page
	}) => {
		await editor.loadContent('one\n\n---\n\nthree\n');
		await select(editor, ON_E, at(1, 0));
		await page.keyboard.press('Shift+ArrowRight');
		await expect
			.poll(() => editor.bridge.getSelection())
			.toEqual({ anchor: ON_E, focus: at(1, 3) });
		await page.keyboard.press('Shift+ArrowRight');
		await expect
			.poll(() => editor.bridge.getSelection())
			.toEqual({ anchor: ON_E, focus: at(2, 0) });
	});

	for (const key of [extendKey('lineStart'), extendKey('lineEnd')]) {
		test(`a rule held whole stays held after ${key}`, async ({ page }) => {
			await editor.loadContent('one\n\n---\n\nthree\n');
			await editor.holdBlockWhole('.thematic-break-block');
			await page.keyboard.press(key);
			await editor.waitForCrossBlock(true);
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals('one\n\nm\n\nthree\n');
		});
	}

	test('a range into a code block collapses into its body, never onto the fence', async ({
		page
	}) => {
		await editor.loadContent('one\n\n```\ncode\nmore\n```\n\nthree\n');
		await editor.focusBlock(0, 2);
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('ArrowRight');
		await editor.waitForCrossBlock(false);
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('one\n\n```\nxcode\nmore\n```\n\nthree\n');
	});

	// A focus on a cell steps by cell and row, so plain Down collapses to the range's end as before.
	test('an end on a table row: plain ArrowDown collapses to the end', async ({ page }) => {
		await editor.loadContent('one\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nthree\n');
		await editor.focusBlock(0, 2);
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('ArrowDown');
		await editor.waitForCrossBlock(false);
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('one\n\n| a | bx |\n| - | - |\n| 1 | 2 |\n\nthree\n');
	});

	for (const [name, caret, key, end] of [
		['Shift+Right from the block above', at(0, 3), 'Shift+ArrowRight', at(1, 4)],
		['Shift+Left from the block below', at(2, 0), 'Shift+ArrowLeft', at(1, 13)]
	] as const) {
		test(`a caret's ${name} ends in a code block's body, never on its fence`, async ({ page }) => {
			await editor.loadContent('one\n\n```\ncode\nmore\n```\n\nthree\n');
			await editor.focusBlock(caret.path[0], caret.offset);
			await page.keyboard.press(key);
			await expect.poll(() => editor.bridge.getSelection()).toEqual({ anchor: caret, focus: end });
		});
	}
});

test('a range onto a closed details summary moves through the summary', async ({ page }) => {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('details');
	await editor.loadContent(
		'one\n\n<details>\n<summary>sum</summary>\n\nbody\n\n</details>\n\nthree\n'
	);
	await editor.focusBlock(0, 2);
	await page.keyboard.press('Shift+ArrowDown');
	await page.keyboard.press('Shift+ArrowDown');
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 0 } });
	await page.keyboard.press('Shift+ArrowRight');
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 1 } });
	await page.keyboard.press(extendKey('lineEnd'));
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 3 } });
});
