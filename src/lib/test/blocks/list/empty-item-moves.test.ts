// @vitest-environment jsdom
// Tab under an empty item: what the item holds starts on the very next line.
// Miss-analysis: every nest row gave the item above a line of text.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { mountCase, placeRange, type Editor } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const TAB = { key: 'Tab' };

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

describe('Tab under an empty item', () => {
	// A blank line under an empty first row reads as a block the item holds, so none stays between.
	it.each([
		{ shape: 'a tight list', source: '- \n- x\n- b\n', after: '- \n  - x\n- b\n' },
		{ shape: 'a loose list', source: '- \n\n- x\n- b\n', after: '- \n  - x\n- b\n' },
		{ shape: 'a loose ordered list', source: '1. \n\n2. x\n', after: '1. \n   1. x\n' },
		{ shape: 'a loose list in a quote', source: '> - \n>\n> - x\n', after: '> - \n>   - x\n' },
		{ shape: 'two blank lines', source: '- \n\n\n- x\n', after: '- \n\n  - x\n' }
	])('in $shape, reads back as it stands', async ({ source, after }) => {
		const { bytes, focus, moved } = await press(source, TAB);
		expect(bytes).toBe(after);
		expect(focus).toEqual(moved);
	});
});
