import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import type { EditorPage } from '../../editor-page';
import { pointAtRaw } from '../../text-runs';
import { openTouch } from '../../touch';
import { attachIme } from '../../simulation/ime';
import { multiClick } from '../../multi-click';

// Typing over a long-pressed word writes what typing over a mouse's word writes. Requirements:
// `e2e/requirements/selection/finger-word-typed.md`.

test.use({ hasTouch: true });

async function fingerWord(page: Page, editor: EditorPage, path: number[], at: number) {
	const point = await pointAtRaw(page, path, at);
	await page.touchscreen.tap(point.x, point.y);
	await page.touchscreen.tap(point.x, point.y);
	await expect.poll(() => editor.bridge.ownsRange()).toBe(true);
}

const ROWS = [
	{
		name: 'a heading',
		source: '# head\n\nnext\n',
		at: 4,
		modes: ['source', 'live'],
		typed: '# Q\n\nnext\n'
	},
	{ name: 'a bold run', source: 'a **bold** c\n', at: 6, modes: ['live'], typed: 'a **Q** c\n' },
	{
		name: 'a setext heading',
		source: 'heading\n====\n\nnext\n',
		at: 3,
		modes: ['source', 'live'],
		typed: 'Q\n====\n\nnext\n'
	}
] as const;

for (const row of ROWS)
	for (const mode of row.modes)
		test(`a key over a finger's word in ${row.name} keeps its markers, ${mode}`, async ({
			page
		}) => {
			const editor = await openTouch(page, row.source);
			await editor.setPresentationMode(mode);
			await fingerWord(page, editor, [0], row.at);
			await page.keyboard.type('Q');
			await editor.bridge.waitForSourceEquals(row.typed);
		});

// A file with no final line break keeps none, and the letter after the key lands on the line.
const OPEN_ENDS = [
	{ name: 'a letter', source: 'above\npq', path: [0], at: 7, key: null, typed: 'above\ny' },
	{
		name: 'Enter at an unclosed fence’s end, then a letter,',
		source: 'zz\n\n```\npq',
		path: [1],
		at: 5,
		key: 'Enter',
		typed: 'zz\n\n```\n\ny\n'
	}
] as const;

for (const row of OPEN_ENDS)
	test(`${row.name} over a finger's word on a file's open last line writes its twin's bytes`, async ({
		page
	}) => {
		const editor = await openTouch(page, row.source);
		await fingerWord(page, editor, [...row.path], row.at);
		if (row.key) await page.keyboard.press(row.key);
		await page.keyboard.type('y');
		await editor.bridge.waitForSourceEquals(row.typed);
	});

/** Sends what a key sends with no keydown of its own: text, or an editing command the browser
 *  runs at its caret (macOS binds Ctrl+D to a forward delete). */
async function keyless(page: Page, sent: { text: string } | { command: string }) {
	const cdp = await page.context().newCDPSession(page);
	if ('text' in sent) await cdp.send('Input.insertText', sent);
	else
		for (const type of ['rawKeyDown', 'keyUp'] as const)
			await cdp.send('Input.dispatchKeyEvent', {
				type,
				key: 'F13',
				windowsVirtualKeyCode: 124,
				...(type === 'rawKeyDown' ? { commands: [sent.command] } : {})
			});
	await cdp.detach();
}

// The browser's caret sits at the word's end under hidden markers, where a keyless input's
// target must still read as the word's.
for (const [name, key, sent] of [
	['a letter', 'Q', { text: 'Q' }],
	['a forward delete', 'Delete', { command: 'deleteForward' }]
] as const)
	test(`${name} with no key over a finger's word in a bold run does what its key does, live`, async ({
		page
	}) => {
		const after: string[] = [];
		for (const send of ['key', 'keyless'] as const) {
			const editor = await openTouch(page, 'a **bold** c\n');
			await editor.setPresentationMode('live');
			await fingerWord(page, editor, [0], 6);
			if (send === 'key') await page.keyboard.press(key);
			else await keyless(page, sent);
			await editor.waitForNoSourceMutation();
			after.push(await editor.bridge.getSource());
			expect(await editor.bridge.ownsRange()).toBe(false);
		}
		expect(after[1]).toBe(after[0]);
	});

/** Moves the page's selection in block 0's text, as a soft keyboard does before its own edit. */
async function keyboardSelects(page: Page, from: number, to: number) {
	await page.evaluate(
		({ from, to }) => {
			const el = document.querySelector('[data-block-path="[0]"] [contenteditable="true"]')!;
			const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text;
			document.getSelection()!.setBaseAndExtent(text, from, text, to);
		},
		{ from, to }
	);
}

// Gboard's suggestion strip over a long-pressed `wrold`: it moves its caret, deletes back over
// the space (or over `rold `), then types, all aimed past the editor's range.
for (const [name, from, to, typed, after] of [
	['the word as typed', 6, 6, ' ', 'wrold beta\n\ngamma\n'],
	['a correction', 1, 6, 'orld ', 'world beta\n\ngamma\n']
] as const)
	test(`a suggestion tap for ${name} over a finger's word is the keyboard's own edit`, async ({
		page
	}) => {
		const editor = await openTouch(page, 'wrold beta\n\ngamma\n');
		await fingerWord(page, editor, [0], 2);
		await keyboardSelects(page, from, to);
		expect(await editor.bridge.ownsRange()).toBe(true);
		await keyless(page, { command: 'deleteBackward' });
		await keyless(page, { text: typed });
		await editor.bridge.waitForSourceEquals(after);
		expect(await editor.bridge.ownsRange()).toBe(false);
	});

/** The same word selected with a mouse: a double click, which leaves the browser's own range. */
async function mouseWord(page: Page, path: number[], at: number) {
	await multiClick(page, await pointAtRaw(page, path, at), 2);
}

type Composing = 'commit' | 'abandon';

/** Composes `か` over the word `select` leaves, then commits `漢` or abandons; returns the bytes. */
async function composeOver(
	page: Page,
	row: { source: string; path: readonly number[]; at: number },
	mode: 'source' | 'live',
	select: 'finger' | 'mouse',
	end: Composing
): Promise<string> {
	const editor = await openTouch(page, row.source);
	await editor.setPresentationMode(mode);
	if (select === 'finger') await fingerWord(page, editor, [...row.path], row.at);
	else await mouseWord(page, [...row.path], row.at);
	const ime = await attachIme(page);
	await ime.compose('か');
	if (end === 'commit') await ime.commit('漢');
	else await ime.abort();
	await editor.waitForNoSourceMutation();
	return editor.bridge.getSource();
}

// The run and setext rows, and the open last line, are where the composition once lost the
// word's place; the mouse's twin is the expected result, committed and abandoned alike.
const COMPOSED = [
	{ name: 'a bold run', source: 'a **bold** c\n', path: [0], at: 6, committed: 'a **漢** c\n' },
	{ name: 'an italic run', source: 'a *ital* c\n', path: [0], at: 5, committed: 'a *漢* c\n' },
	{ name: 'a code run', source: 'a `code` c\n', path: [0], at: 5, committed: 'a `漢` c\n' },
	{
		name: 'a setext heading',
		source: 'heading\n====\n\nnext\n',
		path: [0],
		at: 3,
		committed: '漢\n====\n\nnext\n'
	},
	{
		name: 'a code block',
		source: '```\ncode here\n```\n',
		path: [0],
		at: 6,
		committed: '```\n漢 here\n```\n'
	},
	{
		name: 'an open last line',
		source: 'above\n\npara',
		path: [1],
		at: 2,
		committed: 'above\n\n漢'
	}
] as const;

for (const row of COMPOSED)
	for (const mode of ['source', 'live'] as const)
		for (const end of ['commit', 'abandon'] as const)
			test(`a composition ${end === 'commit' ? 'committed' : 'abandoned'} over a finger's word in ${row.name} writes the mouse's bytes, ${mode}`, async ({
				page
			}) => {
				const twin = await composeOver(page, row, mode, 'mouse', end);
				if (end === 'commit') expect(twin).toBe(row.committed);
				expect(await composeOver(page, row, mode, 'finger', end)).toBe(twin);
			});

test("one undo puts back a finger's word a composition replaced, live", async ({ page }) => {
	const editor = await openTouch(page, 'a **bold** c\n');
	await editor.setPresentationMode('live');
	await fingerWord(page, editor, [0], 6);
	const ime = await attachIme(page);
	await ime.compose('か');
	await ime.commit('漢');
	await editor.bridge.waitForSourceEquals('a **漢** c\n');
	await editor.undo();
	await editor.bridge.waitForSourceEquals('a **bold** c\n');
});

test("a composition over a finger's word in a heading keeps the heading, live", async ({
	page
}) => {
	const editor = await openTouch(page, '# head\n\nnext\n');
	await editor.setPresentationMode('live');
	await fingerWord(page, editor, [0], 4);
	const ime = await attachIme(page);
	await ime.compose('か');
	await ime.commit('漢');
	await editor.bridge.waitForSourceEquals('# 漢\n\nnext\n');
});
