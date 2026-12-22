// @vitest-environment jsdom
// Tab, Shift+Tab, Backspace and a range's Shift+Tab beside an empty item. An empty item's first row
// is the line its marker stands on, no blank line, so a lift past it changes the lifted item's
// indent and nothing else, and what the empty item holds starts on the very next line.
// Miss-analysis: every lift and nest row gave the item above a line of text, and the one generator
// that drew empty items (`indent-keeps-order.property.test.ts`) left out any that held a sublist.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { mountCase, placeRange, runHistory, type Editor } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const TAB = { key: 'Tab' };
const SHIFT_TAB = { key: 'Tab', shiftKey: true };
const BACKSPACE = { key: 'Backspace' };

/** The path of the paragraph reading `text`, or of the first empty one. */
function pathOf(editor: Editor, text: string): number[] {
	const found: number[][] = [];
	const walk = (node: NodeView, path: number[]) => {
		if (node.children) node.children.forEach((child, i) => walk(child, [...path, i]));
		else if (node.raw.trim() === text) found.push(path);
	};
	editor.instance.__test.getDocument().children.forEach((child, i) => walk(child, [i]));
	if (found.length === 0) throw new Error(`no paragraph reads ${JSON.stringify(text)}`);
	return found[0];
}

/** Presses `key` with a range from `from`'s start to `to`'s end, a caret where they are one
 *  paragraph, and returns the bytes and the text the selection's focus then stands in. */
async function press(source: string, key: KeyboardEventInit, to = 'x', from = to) {
	const editor = mountCase(source, 'source');
	await editor.settle();
	const [start, end] = [pathOf(editor, from), pathOf(editor, to)];
	const caret = from === to;
	const focus = { path: end, offset: caret ? 0 : to.length };
	expect(await placeRange(editor, { anchor: { path: start, offset: 0 }, focus })).toBe(true);
	await pressKey(surfaceAt(editor, end), key);
	await editor.settle();

	const test = editor.instance.__test;
	expectParseConverged(test.getDocument());
	const at = test.getPathSelection()?.focus;
	return {
		bytes: editor.source(),
		focus: at,
		moved: { path: pathOf(editor, to), offset: focus.offset }
	};
}

const LIFTS = [
	{ shape: 'an item after it', source: '- \n  - x\n- b\n', after: '- \n- x\n- b\n' },
	{ shape: 'nothing after it', source: '- \n  - x\n', after: '- \n- x\n' },
	{ shape: 'an empty item after it', source: '- \n  - x\n- \n', after: '- \n- x\n- \n' },
	{
		shape: 'later nested items',
		source: '- \n  - x\n  - y\n- b\n',
		after: '- \n- x\n  - y\n- b\n'
	},
	{
		shape: 'a sublist of its own',
		source: '- \n  - x\n    - c\n- b\n',
		after: '- \n- x\n  - c\n- b\n'
	},
	{ shape: 'ordered items', source: '1. \n   1. x\n2. b\n', after: '1. \n2. x\n3. b\n' },
	{ shape: 'to-dos', source: '- [ ] \n  - [ ] x\n- [ ] b\n', after: '- [ ] \n- [ ] x\n- [ ] b\n' },
	{ shape: 'a list in a quote', source: '> - \n>   - x\n> - b\n', after: '> - \n> - x\n> - b\n' },
	{ shape: 'an empty item above it', source: '- p\n- \n  - x\n', after: '- p\n- \n- x\n' },
	{ shape: 'CRLF', source: '- \r\n  - x\r\n- b\r\n', after: '- \r\n- x\r\n- b\r\n' },
	{ shape: 'no final line break', source: '- \n  - x', after: '- \n- x' },
	// The empty item holds the blank line as a block, which takes two to stand between two lists.
	{ shape: 'a blank line above it', source: '- \n\n  - x\n- b\n', after: '- \n\n\n- x\n- b\n' }
];

describe('lifting the first item under an empty item', () => {
	describe.each([
		{ route: 'Shift+Tab', key: SHIFT_TAB },
		{ route: 'Backspace at its start', key: BACKSPACE }
	])('$route', ({ key }) => {
		it.each(LIFTS)('with $shape, lands on its own line', async ({ source, after }) => {
			const { bytes, focus, moved } = await press(source, key);
			expect(bytes).toBe(after);
			expect(focus).toEqual(moved);
		});

		it('in a nested list, one level', async () => {
			const { bytes, focus, moved } = await press('- p\n\n  - \n    - x\n', key);
			expect(bytes).toBe('- p\n\n  - \n  - x\n');
			expect(focus).toEqual(moved);
		});
	});

	// The range starts in the empty item, which has nowhere to go.
	it.each(LIFTS)(
		'a range’s Shift+Tab with $shape, writes the same bytes',
		async ({ source, after }) => {
			const { bytes, focus, moved } = await press(source, SHIFT_TAB, 'x', '');
			expect(bytes).toBe(after);
			expect(focus).toEqual(moved);
		}
	);
});

describe('Tab, then Shift+Tab, under an empty item', () => {
	it.each([
		{ shape: 'a list', source: '- \n- x\n- b\n' },
		{ shape: 'a nested list', source: '- p\n  - q\n  - \n  - x\n' }
	])('gives $shape back the bytes it had', async ({ source }) => {
		const { bytes } = await press(source, TAB);
		expect((await press(bytes, SHIFT_TAB)).bytes).toBe(source);
	});

	// Tab writes the bytes the tight pair gives, so nothing is left to say the blank line was there.
	it.each([
		{ shape: 'two items', source: '- \n\n- x\n', after: '- \n- x\n' },
		{
			shape: 'a loose list',
			source: '- a\n\n- \n\n- x\n\n- b\n',
			after: '- a\n\n- \n- x\n\n- b\n'
		},
		{
			shape: 'a loose ordered list',
			source: '1. a\n\n2. \n\n3. x\n\n4. b\n',
			after: '1. a\n\n2. \n3. x\n\n4. b\n'
		}
	])('drops the blank line between the pair in $shape, and undo restores it', async (row) => {
		const editor = mountCase(row.source, 'source');
		await editor.settle();
		for (const key of [TAB, SHIFT_TAB]) {
			const caret = { path: pathOf(editor, 'x'), offset: 0 };
			expect(await placeRange(editor, { anchor: caret, focus: caret })).toBe(true);
			await pressKey(surfaceAt(editor, caret.path), key);
			await editor.settle();
		}
		expect(editor.source()).toBe(row.after);
		await runHistory(editor, 'undo');
		await runHistory(editor, 'undo');
		expect(editor.source()).toBe(row.source);
	});
});

describe('Tab under an empty item', () => {
	// A blank line under an empty first row reads as a block the item holds, so none stays between.
	it.each([
		{ shape: 'a tight list', source: '- \n- x\n- b\n', after: '- \n  - x\n- b\n' },
		{ shape: 'a loose list', source: '- \n\n- x\n- b\n', after: '- \n  - x\n- b\n' },
		{
			shape: 'a nested loose list',
			source: '- p\n  - q\n\n  - \n\n  - x\n',
			after: '- p\n  - q\n\n  - \n    - x\n'
		},
		{ shape: 'a loose ordered list', source: '1. \n\n2. x\n', after: '1. \n   1. x\n' },
		{ shape: 'a loose list in a quote', source: '> - \n>\n> - x\n', after: '> - \n>   - x\n' },
		{ shape: 'two blank lines', source: '- \n\n\n- x\n', after: '- \n\n  - x\n' }
	])('in $shape, reads back as it stands', async ({ source, after }) => {
		const { bytes, focus, moved } = await press(source, TAB);
		expect(bytes).toBe(after);
		expect(focus).toEqual(moved);
	});
});
