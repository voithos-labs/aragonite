// @vitest-environment jsdom
// Miss-analysis: the item moves were timed on a long list in a dev build only, and no counter saw a
// move inside one list rebuild the document's own height table, a cost that grows with the document.
// An item move that stays inside one list, at a caret or over a range, commits over that list: the
// document's own block list rebuilds no height table. A press across top-level blocks still does.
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

describe('an item move inside one list', () => {
	it.each(rows)('$name', async (row) => {
		const builds = await documentTableBuilds(row);
		if (row.acrossTops) expect(builds).toBeGreaterThan(0);
		else expect(builds).toBe(0);
	});
});
