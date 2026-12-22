// @vitest-environment jsdom
// Miss-analysis: the item moves were timed on a long list in a dev build only, and no counter saw a
// move inside one list rebuild the document's own height table, a cost that grows with the document;
// the rows drew no ordered list with a later run, which the document scope took over from its list.
// A press whose item moves and line shifts stay inside one top-level block, at a caret or over a
// range, commits below the document: the document's own block list rebuilds no height table. A press
// across top-level blocks still does.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorSelection, SelectionPoint } from '#lib/selection/primitives.js';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { mountCase, placeRange } from '../range-laws/gestures';

beforeAll(installLayoutStubs);
afterEach(async () => {
	disablePerfInstruments();
	await destroyMountedEditors();
});

const at = (path: number[], offset: number): SelectionPoint => ({ path, offset });
const over = (anchor: SelectionPoint, focus: SelectionPoint): EditorSelection => ({
	anchor,
	focus
});
const caret = (path: number[], offset: number) => over(at(path, offset), at(path, offset));

/** Forty paragraphs, `list` the third block. */
const amid = (list: string) =>
	Array.from({ length: 40 }, (_, i) => (i === 2 ? list : `line ${i}\n`)).join('\n');

interface Row {
	name: string;
	list: string;
	place: EditorSelection;
	/** Pressed before the counted key, which is the last. */
	keys: { key: string; shiftKey?: boolean }[];
	after: string;
	/** Whether the press may rebuild the document's own height table. */
	acrossTops?: true;
}

const TAB = { key: 'Tab' };
const SHIFT_TAB = { key: 'Tab', shiftKey: true };

const rows: Row[] = [
	{
		name: 'a caret Tab',
		list: '- a\n- b\n- c\n',
		place: caret([2, 1, 0], 1),
		keys: [TAB],
		after: '- a\n  - b\n- c\n'
	},
	{
		name: 'a caret Shift+Tab',
		list: '- a\n  - b\n- c\n',
		place: caret([2, 0, 1, 0, 0], 1),
		keys: [SHIFT_TAB],
		after: '- a\n- b\n- c\n'
	},
	{
		name: 'Backspace at a nested item start',
		list: '- a\n  - b\n- c\n',
		place: caret([2, 0, 1, 0, 0], 0),
		keys: [{ key: 'Backspace' }],
		after: '- a\n- b\n- c\n'
	},
	{
		name: 'Enter in an empty nested item',
		list: '- a\n  - b\n- c\n',
		place: caret([2, 0, 1, 0, 0], 1),
		keys: [{ key: 'Enter' }, { key: 'Enter' }],
		after: '- a\n  - b\n- \n- c\n'
	},
	{
		name: 'Tab over two items of one list',
		list: '- a\n- b\n- c\n',
		place: over(at([2, 1, 0], 0), at([2, 2, 0], 1)),
		keys: [TAB],
		after: '- a\n  - b\n  - c\n'
	},
	{
		name: 'Shift+Tab over two nested items of one list',
		list: '- a\n  - b\n  - c\n',
		place: over(at([2, 0, 1, 0, 0], 0), at([2, 0, 1, 1, 0], 1)),
		keys: [SHIFT_TAB],
		after: '- a\n- b\n- c\n'
	},
	{
		name: 'a caret Tab in an ordered list whose later run counts on',
		list: '1. a\n2. b\n\n3. c\n',
		place: caret([2, 1, 0], 1),
		keys: [TAB],
		after: '1. a\n   1. b\n\n2. c\n'
	},
	{
		name: "Tab on a nested run's first item, which joins the run above",
		list: '- a\n  - b\n\n  - c\n- d\n',
		place: caret([2, 0, 2, 0, 0], 1),
		keys: [TAB],
		after: '- a\n  - b\n\n    - c\n- d\n'
	},
	{
		name: 'Shift+Tab on a nested item whose lift starts a run',
		list: '- t\n  - a\n\n    - b\n- u\n',
		place: caret([2, 0, 1, 0, 1, 0, 0], 1),
		keys: [SHIFT_TAB],
		after: '- t\n  - a\n\n  - b\n- u\n'
	},
	{
		name: 'Tab in a nested ordered list whose later run counts on',
		list: '- t\n  1. a\n  2. b\n\n  3. c\n',
		place: caret([2, 0, 1, 1, 0], 1),
		keys: [TAB],
		after: '- t\n  1. a\n     1. b\n\n  2. c\n'
	},
	{
		name: 'Tab over an item and the code lines it holds',
		list: '- a\n- b\n\n  ```\n  x\n  ```\n',
		place: over(at([2, 1, 0], 0), at([2, 1, 1], 5)),
		keys: [TAB],
		after: '- a\n  - b\n\n    ```\n    \tx\n    ```\n'
	},
	{
		name: 'Tab over list items and code lines, across top-level blocks',
		list: '- a\n- b\n\n```\nx\n```\n',
		place: over(at([2, 1, 0], 0), at([3], 5)),
		keys: [TAB],
		after: '- a\n  - b\n\n```\n\tx\n```\n',
		acrossTops: true
	}
];

/** How many times the press rebuilt the height table of the document's own block list. */
async function documentTableBuilds(row: Row): Promise<number> {
	const editor = mountCase(amid(row.list), 'source');
	await editor.settle();
	expect(await placeRange(editor, row.place)).toBe(true);
	for (const [i, init] of row.keys.entries()) {
		if (i === row.keys.length - 1) {
			resetPerfInstruments();
			enablePerfInstruments();
		}
		await pressHardwareKey(document.activeElement as HTMLElement, init);
		await editor.settle();
	}
	const builds = perfSnapshot().heightTableBuilds.filter((build) => build.path === '').length;
	disablePerfInstruments();
	expect(editor.source()).toContain(row.after);
	return builds;
}

// Miss-analysis: the rows above count height tables on lists of a few items, so a lift that joined
// the whole list's bytes twice passed them.
it('a lift that starts a run joins the items below it once', async () => {
	const rest = Array.from({ length: 200 }, (_, i) => `- i${i}\n`).join('');
	const editor = mountCase(`- a\n\n  - b\n${rest}`, 'source');
	await editor.settle();
	expect(await placeRange(editor, caret([0, 0, 1, 0, 0], 0))).toBe(true);
	resetPerfInstruments();
	enablePerfInstruments();
	await pressHardwareKey(document.activeElement as HTMLElement, SHIFT_TAB);
	await editor.settle();
	const { joinedChildReads } = perfSnapshot();

	expect(editor.source()).toBe(`- a\n\n- b\n${rest}`);
	expect(joinedChildReads).toBeLessThan(300);
});

describe('an item move inside one list', () => {
	it.each(rows)('$name', async (row) => {
		const builds = await documentTableBuilds(row);
		if (row.acrossTops) expect(builds).toBeGreaterThan(0);
		else expect(builds).toBe(0);
	});
});
