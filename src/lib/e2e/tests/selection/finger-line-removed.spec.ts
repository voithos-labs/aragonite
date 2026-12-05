import { test, expect } from '../../fixtures';
import { pointAtRaw } from '../../text-runs';
import { openTouch } from '../../touch';

// Removing a long-pressed word that is a block's last line keeps that line the block's, and a letter
// typed next lands on it. Requirements: `e2e/requirements/selection/finger-line-removed.md`.

test.use({ hasTouch: true });

const ROWS = [
	{ name: 'a paragraph', source: 'a\nb\n\nnext\n', path: [0], at: 2, typed: 'a\nx\n\nnext\n' },
	{
		name: 'a quote',
		source: '> a\n> b\n\nnext\n',
		path: [0, 0],
		at: 2,
		typed: '> a\n> x\n\nnext\n'
	},
	{
		name: 'a list item',
		source: '- one\n  two\n- three\n',
		path: [0, 0, 0],
		at: 5,
		typed: '- one\n  x\n- three\n'
	},
	{
		name: 'a list item at a file’s open end',
		source: '- one\n  two',
		path: [0, 0, 0],
		at: 5,
		typed: '- one\n  x\n'
	},
	{
		name: 'a quote at a file’s open end',
		source: '> a\n> b',
		path: [0, 0],
		at: 2,
		typed: '> a\n> x\n'
	}
] as const;

for (const row of ROWS)
	for (const mode of ['source', 'live'] as const)
		test(`a letter after Backspace over a finger's last line of ${row.name} lands on it, ${mode}`, async ({
			page
		}) => {
			const editor = await openTouch(page, row.source);
			await editor.setPresentationMode(mode);
			const point = await pointAtRaw(page, [...row.path], row.at);
			await page.touchscreen.tap(point.x, point.y);
			await page.touchscreen.tap(point.x, point.y);
			await expect.poll(() => editor.bridge.ownsRange()).toBe(true);
			await page.keyboard.press('Backspace');
			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(row.typed);
		});

// The line under a hard break, emptied by a removal or by Shift+Enter over the finger's word.
for (const [key, typed] of [
	['Backspace', 'alpha\\\nx\n\nnext\n'],
	['Shift+Enter', 'alpha\\\n\\\nx\n\nnext\n']
] as const)
	for (const mode of ['source', 'live'] as const)
		test(`${key} over a finger's word under a hard break keeps the break, ${mode}`, async ({
			page
		}) => {
			const editor = await openTouch(page, 'alpha\\\nomega\n\nnext\n');
			await editor.setPresentationMode(mode);
			const point = await pointAtRaw(page, [0], 9);
			await page.touchscreen.tap(point.x, point.y);
			await page.touchscreen.tap(point.x, point.y);
			await expect.poll(() => editor.bridge.ownsRange()).toBe(true);
			await page.keyboard.press(key);
			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(typed);
		});
