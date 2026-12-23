// @vitest-environment jsdom
// An item a key moves into a list stands at the indent of the item above it there (below it when it
// lands first), and its lines move with it, so a reload reads it where the editor draws it.
// Miss-analysis: every lift, unwrap and reorder fixture indented its sublist to the parent's text
// column, and no generator drew another indent, so no item ever carried its own spaces into a list.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { syntaxGrammar } from '#lib/test/harness/syntax-grammar.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { mountCase, placeRange, type Editor } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const SHIFT_TAB = { key: 'Tab', shiftKey: true };
const BACKSPACE = { key: 'Backspace' };
const ENTER = { key: 'Enter' };
const ALT_UP = { key: 'ArrowUp', altKey: true };
const ALT_DOWN = { key: 'ArrowDown', altKey: true };
const UNDO = { key: 'z', ctrlKey: true };

/** The path of the paragraph reading `text` (a to-do's box aside), or of the first empty one. */
function pathOf(editor: Editor, text: string): number[] {
	const found: number[][] = [];
	const walk = (node: NodeView, path: number[]) => {
		if (node.children) node.children.forEach((child, i) => walk(child, [...path, i]));
		else if (node.raw.trim().replace(/^\[ \] ?/, '') === text) found.push(path);
	};
	editor.instance.__test.getDocument().children.forEach((child, i) => walk(child, [i]));
	if (found.length === 0) throw new Error(`no paragraph reads ${JSON.stringify(text)}`);
	return found[0];
}

/** Presses `key` with a caret at the start of `at`, or a range from there to the end of `to`; checks
 *  the tree reads back, then that one undo restores the document, and returns the bytes between. */
async function press(source: string, key: KeyboardEventInit, at: string, to = at) {
	const editor = mountCase(source, 'source');
	await editor.settle();
	const [start, end] = [pathOf(editor, at), pathOf(editor, to)];
	const focus = { path: end, offset: at === to ? 0 : to.length };
	expect(await placeRange(editor, { anchor: { path: start, offset: 0 }, focus })).toBe(true);
	await pressKey(surfaceAt(editor, end), key);
	await editor.settle();
	const test = editor.instance.__test;
	expectParseConverged(test.getDocument(), syntaxGrammar());
	const bytes = editor.source();
	await pressKey(surfaceAt(editor, test.getPathSelection()?.focus?.path ?? [0]), UNDO);
	await editor.settle();
	expect(editor.source()).toBe(source);
	return bytes;
}

// The rows every lift shares: Shift+Tab, Backspace at the item's start, and a range's Shift+Tab.
const LIFTS = [
	{ shape: 'four spaces', source: '- a\n    - x\n- b\n', after: '- a\n- x\n- b\n' },
	{ shape: 'a tab', source: '- a\n\t- x\n- b\n', after: '- a\n- x\n- b\n' },
	{ shape: 'three spaces', source: '- a\n   - x\n- b\n', after: '- a\n- x\n- b\n' },
	{
		shape: 'a later sibling, which keeps its depth under it',
		source: '- a\n    - x\n    - y\n- b\n',
		after: '- a\n- x\n    - y\n- b\n'
	},
	{
		shape: 'a sublist of its own',
		source: '- a\n    - x\n        - c\n- b\n',
		after: '- a\n- x\n    - c\n- b\n'
	},
	{
		shape: 'a later sibling joining its own sublist',
		source: '- a\n    - x\n      - c\n    - y\n',
		after: '- a\n- x\n  - c\n  - y\n'
	},
	{ shape: 'ordered under bullet', source: '1. a\n    - x\n2. b\n', after: '1. a\n2. x\n3. b\n' },
	{
		shape: 'to-dos',
		source: '- [ ] a\n    - [ ] x\n- [ ] b\n',
		after: '- [ ] a\n- [ ] x\n- [ ] b\n'
	},
	{ shape: 'an empty parent', source: '- \n    - x\n- b\n', after: '- \n- x\n- b\n' },
	{ shape: 'a quote', source: '> - a\n>     - x\n> - b\n', after: '> - a\n> - x\n> - b\n' },
	{
		shape: 'a container',
		source: ':::note\n- a\n    - x\n- b\n:::\n',
		after: ':::note\n- a\n- x\n- b\n:::\n'
	},
	{ shape: 'CRLF', source: '- a\r\n\t- x\r\n- b\r\n', after: '- a\r\n- x\r\n- b\r\n' },
	{ shape: 'no final line break', source: '- a\n    - x', after: '- a\n- x' },
	{
		shape: 'an indented outer list',
		source: '   - a\n     - x\n       - c\n   - b\n',
		after: '   - a\n   - x\n     - c\n   - b\n'
	},
	{
		shape: 'a fenced code block',
		source: '- a\n    - x\n\n      ```\n      c\n      ```\n- b\n',
		after: '- a\n- x\n\n  ```\n  c\n  ```\n- b\n'
	},
	{
		shape: 'an HTML block',
		source: '- a\n    - x\n\n      <div>\n      h\n      </div>\n- b\n',
		after: '- a\n- x\n\n  <div>\n  h\n  </div>\n- b\n'
	},
	{
		shape: 'a quote of its own',
		source: '- a\n    - x\n      > q\n- b\n',
		after: '- a\n- x\n  > q\n- b\n'
	},
	{
		shape: 'a table',
		source: '- a\n    - x\n\n      | h |\n      | - |\n      | 1 |\n- b\n',
		after: '- a\n- x\n\n  | h |\n  | - |\n  | 1 |\n- b\n'
	}
];

describe('a lifted item stands at its new siblings’ indent', () => {
	describe.each([
		{ route: 'Shift+Tab', key: SHIFT_TAB },
		{ route: 'Backspace at its start', key: BACKSPACE }
	])('$route', ({ key }) => {
		it.each(LIFTS)('with $shape', async ({ source, after }) => {
			expect(await press(source, key, 'x')).toBe(after);
		});
	});

	it('a range’s Shift+Tab lifts each item to the same indent', async () => {
		expect(await press('- a\n    - x\n    - y\n- b\n', SHIFT_TAB, 'x', 'y')).toBe(
			'- a\n- x\n- y\n- b\n'
		);
		expect(await press('- a\n    - x\n  - y\n- b\n', SHIFT_TAB, 'x', 'y')).toBe(
			'- a\n- x\n- y\n- b\n'
		);
	});

	it('beside two items at different indents, the one above', async () => {
		expect(await press('- a\n    - x\n - b\n', SHIFT_TAB, 'x')).toBe('- a\n- x\n - b\n');
	});

	it('a later nested item lifts beside the parent', async () => {
		expect(await press('- a\n    - x\n    - y\n- b\n', SHIFT_TAB, 'y')).toBe(
			'- a\n    - x\n- y\n- b\n'
		);
	});

	it('Enter in an empty nested item lifts it', async () => {
		expect(await press('- a\n    - x\n    - \n- b\n', ENTER, '')).toBe('- a\n    - x\n- \n- b\n');
		expect(await press('- a\n\t- x\n\t- \n- b\n', ENTER, '')).toBe('- a\n\t- x\n- \n- b\n');
	});
});

describe('items a dissolved item gives its list stand where it stood', () => {
	it.each([
		{ shape: 'four spaces', source: '- a\n    - x\n- b\n', after: 'a\n- x\n- b\n' },
		{ shape: 'nothing after it', source: '- a\n    - x\n', after: 'a\n- x\n' },
		{ shape: 'another bullet', source: '- a\n  * x\n- b\n', after: 'a\n- x\n- b\n' },
		{ shape: 'ordered items', source: '1. a\n    1. x\n2. b\n', after: 'a\n1. x\n2. b\n' },
		{
			shape: 'a fenced code block',
			source: '- a\n    - x\n\n      ```\n      c\n      ```\n- b\n',
			after: 'a\n- x\n\n  ```\n  c\n  ```\n- b\n'
		}
	])('Backspace at the first item’s start, with $shape', async ({ source, after }) => {
		expect(await press(source, BACKSPACE, 'a')).toBe(after);
	});

	it('Enter in an empty item that holds them', async () => {
		expect(await press('- \n    - x\n- b\n', ENTER, '')).toBe('\n- x\n- b\n');
	});
});

describe('a reordered item stands at the indent of the item above it', () => {
	it.each([
		{ key: ALT_UP, at: 'y', after: '- a\n    - y\n    - x\n- b\n' },
		{ key: ALT_DOWN, at: 'x', after: '- a\n  - y\n  - x\n- b\n' }
	])('among siblings at two indents, $key.key on $at', async ({ key, at, after }) => {
		expect(await press('- a\n    - x\n  - y\n- b\n', key, at)).toBe(after);
	});

	it('beside two items at different indents, the one above', async () => {
		expect(await press('- p\n - q\n  - r\n', ALT_DOWN, 'p')).toBe(' - q\n - p\n  - r\n');
	});

	// A loose list's runs read as one list, so the item above can stand in the run above.
	// Miss-analysis: each reorder row traded inside one run, so no swap's item ever had a neighbour.
	it.each([
		{ source: '- a\n\n - b\n\n  - c\n', key: ALT_DOWN, at: 'b', after: '- a\n\n- c\n\n- b\n' },
		{ source: '- a\n\n - b\n\n  - c\n', key: ALT_UP, at: 'c', after: '- a\n\n- c\n\n- b\n' },
		{
			source: '- a\n    - x\n\n  - y\n- b\n',
			key: ALT_UP,
			at: 'y',
			after: '- a\n    - y\n\n    - x\n- b\n'
		}
	])(
		'traded across a loose list’s runs, $key.key on $at in $source',
		async ({ source, key, at, after }) => {
			expect(await press(source, key, at)).toBe(after);
		}
	);
});

describe('an item Tab nests stands at the indent of the items it joins', () => {
	it.each([
		{ source: '- a\n    - x\n- b\n', after: '- a\n    - x\n    - b\n' },
		{ source: '- a\n\t- x\n- b\n', after: '- a\n\t- x\n    - b\n' },
		{ source: '   - a\n      - x\n   - b\n', after: '   - a\n      - x\n      - b\n' },
		{ source: '- a\n    - x\n\n- b\n', after: '- a\n    - x\n\n    - b\n' },
		{ source: '- a\n  - x\n- b\n', after: '- a\n  - x\n  - b\n' }
	])('Tab on b in $source', async ({ source, after }) => {
		expect(await press(source, { key: 'Tab' }, 'b')).toBe(after);
	});
});
