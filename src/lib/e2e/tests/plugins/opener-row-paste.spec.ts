import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';

/**
 * A paste on a `:::` container's opening row: with the caret on the colons or the name it lands at
 * the title's start, and over a selection inside the row it is an edit to the row's bytes, as typing
 * the same text there is. Each row checks the bytes, the next letter and one undo back.
 */

const T = ':::tip Title\nbody\n:::\n';
const U = ':::tip\nbody\n:::\n';

type Step = { at: [number[], number] } | { key: string };

interface Row {
	name: string;
	source: string;
	mode: 'live' | 'source';
	steps: Step[];
	clip: string;
	bytes: string;
	/** The bytes once a `Z` is typed after the paste, where the caret came to rest. */
	next: string;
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
	}
];

async function run(page: Page, editor: PluginsPage, row: Row): Promise<void> {
	await editor.gotoPlugins('admonitions');
	await editor.loadContent(row.source);
	await editor.setPresentationMode(row.mode);
	for (const step of row.steps) {
		if ('at' in step) await editor.focusBlockAtPath(step.at[0], step.at[1]);
		else await page.keyboard.press(step.key);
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
			await page.keyboard.type('Z');
			await expect.poll(() => editor.bridge.getSource()).toBe(row.next);
			// The letter is an entry of its own, so the second undo takes the paste whole.
			await editor.undo();
			await expect.poll(() => editor.bridge.getSource()).toBe(row.bytes);
			await editor.undo();
			await expect.poll(() => editor.bridge.getSource()).toBe(row.source);
		});
	}
});
