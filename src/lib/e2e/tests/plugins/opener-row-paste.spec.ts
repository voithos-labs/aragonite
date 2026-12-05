import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';
import { edgeKey, extendKey } from '../../platform-keys';

/**
 * A paste on a `:::` container's opening row: with the caret on the colons or the name it lands at
 * the title's start, and over a selection inside the row it is an edit to the row's bytes, as typing
 * the same text there is. Each row checks the bytes, the next letter and one undo back.
 */

const T = ':::tip Title\nbody\n:::\n';
const U = ':::tip\nbody\n:::\n';

type Step = { at: [number[], number] } | { key: string } | { select: [number[], number, number] };

interface Row {
	name: string;
	source: string;
	mode: 'live' | 'source';
	steps: Step[];
	clip: string;
	bytes: string;
	/** The bytes once a `Z` is typed after the paste, where the caret came to rest; absent where
	 *  that caret is not pinned yet. */
	next?: string;
}

const ROWS: Row[] = [
	{
		name: 'source: a paste with the caret inside the name lands at the title’s start',
		source: T,
		mode: 'source',
		steps: [{ at: [[0, 0], 4] }],
		clip: 'X',
		bytes: ':::tip XTitle\nbody\n:::\n',
		next: ':::tip XZTitle\nbody\n:::\n'
	},
	{
		name: 'source: a paste with the caret before the colons lands at the title’s start',
		source: T,
		mode: 'source',
		steps: [{ at: [[0, 0], 0] }],
		clip: 'X',
		bytes: ':::tip XTitle\nbody\n:::\n',
		next: ':::tip XZTitle\nbody\n:::\n'
	},
	{
		name: 'source: a paste inside an untitled name starts the title',
		source: U,
		mode: 'source',
		steps: [{ at: [[0, 0], 4] }],
		clip: 'X',
		bytes: ':::tip X\nbody\n:::\n',
		next: ':::tip XZ\nbody\n:::\n'
	},
	{
		name: 'source, CRLF: a paste inside the name lands at the title’s start',
		source: T.replace(/\n/g, '\r\n'),
		mode: 'source',
		steps: [{ at: [[0, 0], 4] }],
		clip: 'X',
		bytes: ':::tip XTitle\r\nbody\r\n:::\r\n',
		next: ':::tip XZTitle\r\nbody\r\n:::\r\n'
	},
	{
		name: 'source: several lines pasted inside the name go in as one line of the title',
		source: T,
		mode: 'source',
		steps: [{ at: [[0, 0], 4] }],
		clip: 'one\ntwo',
		bytes: ':::tip one twoTitle\nbody\n:::\n',
		next: ':::tip one twoZTitle\nbody\n:::\n'
	},
	{
		name: 'live: a paste with the caret walked into the name lands at the title’s start',
		source: T,
		mode: 'live',
		steps: [{ at: [[0, 1], 0] }, { key: 'ArrowUp' }, { key: 'ArrowLeft' }, { key: 'ArrowLeft' }],
		clip: 'X',
		bytes: ':::tip XTitle\nbody\n:::\n',
		next: ':::tip XZTitle\nbody\n:::\n'
	},
	{
		name: 'live: a paste over part of the name, selected by Shift+ArrowLeft, edits the name',
		source: T,
		mode: 'live',
		steps: [
			{ at: [[0, 1], 0] },
			{ key: 'ArrowUp' },
			{ key: 'ArrowLeft' },
			{ key: 'Shift+ArrowLeft' },
			{ key: 'Shift+ArrowLeft' }
		],
		clip: 'X',
		bytes: ':::tX Title\nbody\n:::\n'
	},
	{
		name: 'live: a paste over the whole title, selected by Shift and the line-start key, keeps the name',
		source: T,
		mode: 'live',
		steps: [
			{ at: [[0, 1], 0] },
			{ key: 'ArrowUp' },
			{ key: edgeKey('lineEnd') },
			{ key: extendKey('lineStart') }
		],
		clip: 'X',
		bytes: ':::tip X\nbody\n:::\n',
		next: ':::tip XZ\nbody\n:::\n'
	},
	{
		name: 'source: a paste over part of the name edits the name',
		source: T,
		mode: 'source',
		steps: [{ select: [[0, 0], 4, 6] }],
		clip: 'X',
		bytes: ':::tX Title\nbody\n:::\n',
		next: ':::tXZ Title\nbody\n:::\n'
	},
	{
		name: 'source: a paste over the name and its gap joins the title',
		source: T,
		mode: 'source',
		steps: [{ select: [[0, 0], 3, 7] }],
		clip: 'X',
		bytes: ':::XTitle\nbody\n:::\n',
		next: ':::XZTitle\nbody\n:::\n'
	},
	{
		name: 'source: several lines over part of the name go in as one line',
		source: T,
		mode: 'source',
		steps: [{ select: [[0, 0], 4, 6] }],
		clip: 'one\ntwo',
		bytes: ':::tone two Title\nbody\n:::\n',
		next: ':::tone twoZ Title\nbody\n:::\n'
	},
	{
		name: 'source: a URL over part of the name goes in as text, with no link',
		source: T,
		mode: 'source',
		steps: [{ select: [[0, 0], 4, 6] }],
		clip: 'https://example.com',
		bytes: ':::thttps://example.com Title\nbody\n:::\n',
		next: ':::thttps://example.comZ Title\nbody\n:::\n'
	},
	{
		name: 'source: a paste over part of a quoted box’s name keeps the quote',
		source: '> :::tip Title\n> body\n> :::\n',
		mode: 'source',
		steps: [{ select: [[0, 0, 0], 4, 6] }],
		clip: 'X',
		bytes: '> :::tX Title\n> body\n> :::\n',
		next: '> :::tXZ Title\n> body\n> :::\n'
	},
	{
		name: 'source: a paste over colons and name unwraps the box, as a key does',
		source: T,
		mode: 'source',
		steps: [{ select: [[0, 0], 2, 4] }],
		clip: 'X',
		bytes: 'XTitle\n\nbody\n',
		next: 'XZTitle\n\nbody\n'
	},
	{
		name: 'source: a paste over part of a leaf directive’s name edits the name',
		source: '::leaf\n\nafter\n',
		mode: 'source',
		steps: [{ select: [[0], 3, 4] }],
		clip: 'X',
		bytes: '::lXaf\n\nafter\n',
		next: '::lXZaf\n\nafter\n'
	},
	{
		name: 'source: a paste over a heading’s `#` writes the line as typing does',
		source: '## head\n\nafter\n',
		mode: 'source',
		steps: [{ select: [[0], 0, 1] }],
		clip: 'X',
		bytes: 'X# head\n\nafter\n',
		next: 'XZ# head\n\nafter\n'
	},
	{
		name: 'source: a paste with the caret before a heading’s `#` writes the line as typing does',
		source: '## head\n\nafter\n',
		mode: 'source',
		steps: [{ at: [[0], 0] }],
		clip: 'X',
		bytes: 'X## head\n\nafter\n',
		next: 'XZ## head\n\nafter\n'
	}
];

async function run(page: Page, editor: PluginsPage, row: Row): Promise<void> {
	await editor.gotoPlugins('admonitions');
	await editor.loadContent(row.source);
	await editor.setPresentationMode(row.mode);
	for (const step of row.steps) {
		if ('at' in step) await editor.focusBlockAtPath(step.at[0], step.at[1]);
		else if ('key' in step) await page.keyboard.press(step.key);
		else {
			const [path, from, to] = step.select;
			await editor.focusBlockAtPath(path, from);
			for (let i = from; i < to; i++) await page.keyboard.press('Shift+ArrowRight');
		}
		await editor.waitForRenderFlush();
	}
	await editor.seedClipboard(row.clip);
	await editor.paste();
}

test.describe('a paste on a `:::` opening row', () => {
	for (const row of ROWS) {
		test(row.name, async ({ page }) => {
			const editor = new PluginsPage(page);
			await run(page, editor, row);
			await expect.poll(() => editor.bridge.getSource()).toBe(row.bytes);
			if (row.next) {
				await page.keyboard.type('Z');
				await expect.poll(() => editor.bridge.getSource()).toBe(row.next);
				// The letter is an entry of its own, so the second undo takes the paste whole.
				await editor.undo();
				await expect.poll(() => editor.bridge.getSource()).toBe(row.bytes);
			}
			await editor.undo();
			await expect.poll(() => editor.bridge.getSource()).toBe(row.source);
		});
	}
});
