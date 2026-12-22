// @vitest-environment jsdom
// Miss-analysis: every range-indent row asserted bytes and one undo entry, never how many commits
// and `edit` events a press made, so a press firing one per item passed them all.
// Tab and Shift+Tab over a range across blocks are one commit: one `edit` per press whatever the
// range covers, the bytes each kind's own move writes, and one Ctrl+Z and Ctrl+Y for the press.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorSelection, SelectionPoint } from '#lib/selection/primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { mountCase, placeRange, runHistory } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

interface Row {
	name: string;
	source: string;
	range: EditorSelection;
	key: 'Tab' | 'Shift+Tab';
	after: string;
	/** The range afterwards, over the same text. */
	stays: EditorSelection;
}

const at = (path: number[], offset: number): SelectionPoint => ({ path, offset });
const over = (anchor: SelectionPoint, focus: SelectionPoint): EditorSelection => ({
	anchor,
	focus
});

const flat = (n: number) => Array.from({ length: n }, (_, i) => `- i${i}\n`).join('');
const nested = (n: number) =>
	'- i0\n' + Array.from({ length: n }, (_, i) => `  - i${i + 1}\n`).join('');
const end = (i: number) => `i${i}`.length;

const runs: Row[] = [2, 20, 100].flatMap((n) => [
	{
		name: `Tab over ${n} items`,
		source: flat(n + 1),
		range: over(at([0, 1, 0], 0), at([0, n, 0], end(n))),
		key: 'Tab' as const,
		after: nested(n),
		stays: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, n - 1, 0], end(n)))
	},
	{
		name: `Shift+Tab over ${n} items`,
		source: nested(n),
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, n - 1, 0], end(n))),
		key: 'Shift+Tab' as const,
		after: flat(n + 1),
		stays: over(at([0, 1, 0], 0), at([0, n, 0], end(n)))
	}
]);

const shapes: Row[] = [
	{
		name: 'a run from the first item, which has nowhere to go, across a nested level',
		source: '- a\n- b\n  - c\n  - d\n- e\n',
		range: over(at([0, 0, 0], 0), at([0, 2, 0], 1)),
		key: 'Tab',
		after: '- a\n  - b\n    - c\n    - d\n  - e\n',
		stays: over(at([0, 0, 0], 0), at([0, 0, 1, 1, 0], 1))
	},
	{
		name: 'an ordered list, renumbered on both levels',
		source: '1. a\n2. b\n3. c\n4. d\n',
		range: over(at([0, 1, 0], 0), at([0, 2, 0], 1)),
		key: 'Tab',
		after: '1. a\n   1. b\n   2. c\n2. d\n',
		stays: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, 1, 0], 1))
	},
	{
		name: 'a task list',
		source: '- [ ] a\n- [x] b\n- [ ] c\n- [ ] d\n',
		range: over(at([0, 1, 0], 0), at([0, 2, 0], 1)),
		key: 'Tab',
		after: '- [ ] a\n  - [x] b\n  - [ ] c\n- [ ] d\n',
		stays: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, 1, 0], 1))
	},
	{
		name: 'a loose list, each run nested under the run above',
		source: '- a\n\n- b\n\n- c\n\n- d\n',
		range: over(at([1, 0, 0], 0), at([3, 0, 0], 1)),
		key: 'Tab',
		after: '- a\n\n  - b\n\n  - c\n\n  - d\n',
		stays: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 3, 0, 0], 1))
	},
	{
		name: 'a loose sublist lifted out',
		source: '- a\n\n  - b\n\n  - c\n\n- d\n',
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 2, 0, 0], 1)),
		key: 'Shift+Tab',
		after: '- a\n\n- b\n\n- c\n\n- d\n',
		stays: over(at([1, 0, 0], 0), at([2, 0, 0], 1))
	},
	{
		name: 'two levels lifted, the deeper item carried',
		source: '- a\n  - b\n    - c\n  - d\n- e\n',
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, 1, 0], 1)),
		key: 'Shift+Tab',
		after: '- a\n- b\n  - c\n- d\n- e\n',
		stays: over(at([0, 1, 0], 0), at([0, 2, 0], 1))
	},
	// Miss-analysis: a lift's place was read from path depth alone, and no row held a list in a
	// quote in an item, whose quote that reading took for the item above.
	{
		name: 'a list in a quote in an item, its nested item lifted and the rest left',
		source: '- x\n  > - a\n  >   - b\n  > - c\n- y\n',
		range: over(at([0, 0, 1, 0, 0, 1, 0, 0], 0), at([0, 1, 0], 1)),
		key: 'Shift+Tab',
		after: '- x\n  > - a\n  > - b\n  > - c\n- y\n',
		stays: over(at([0, 0, 1, 0, 1, 0], 0), at([0, 1, 0], 1))
	},
	// Miss-analysis: no range lifted out of two items at once where the first lift left a blank line
	// above, so none carried an item an earlier move of the press had written into a new run.
	{
		name: 'a loose sublist lifted, and the sublist of the item after it',
		source: '- a\n\n  - b\n- c\n  - d\n    - e\n- f\n',
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 1, 1, 0, 0], 1)),
		key: 'Shift+Tab',
		after: '- a\n\n- b\n- c\n- d\n  - e\n- f\n',
		stays: over(at([1, 0, 0], 0), at([1, 2, 0], 1))
	},
	// The sublist a press puts in never takes the blank line of the one it took out.
	{
		name: 'a loose ordered item nested, and a bullet after it under the same item',
		source: '- a\n  1. b\n\n  2. c\n- d\n',
		range: over(at([0, 0, 2, 0, 0], 0), at([0, 1, 0], 1)),
		key: 'Tab',
		after: '- a\n  1. b\n\n     1. c\n  - d\n',
		stays: over(at([0, 0, 1, 0, 1, 0, 0], 0), at([0, 0, 2, 0, 0], 1))
	},
	{
		name: 'code lines in two code blocks',
		source: '```\nx\ny\n```\n\n```\np\nq\n```\n',
		range: over(at([0], 0), at([1], 11)),
		key: 'Tab',
		after: '```\n\tx\n\ty\n```\n\n```\n\tp\n\tq\n```\n',
		stays: over(at([0], 5), at([1], 9))
	},
	{
		name: 'an item holding a code block lifted, its code line dedented',
		source: '- a\n  - b\n    ```\n    \tx\n    ```\n  - c\n',
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, 1, 0], 1)),
		key: 'Shift+Tab',
		after: '- a\n- b\n  ```\n  x\n  ```\n- c\n',
		stays: over(at([0, 1, 0], 0), at([0, 2, 0], 1))
	},
	{
		name: 'prose, a list and a code block',
		source: 'para\n\n- a\n- b\n\n```\nx\ny\n```\n\n- c\n',
		range: over(at([0], 0), at([3, 0, 0], 1)),
		key: 'Tab',
		after: 'para\n\n- a\n  - b\n\n```\n\tx\n\ty\n```\n\n- c\n',
		stays: over(at([0], 0), at([3, 0, 0], 1))
	}
];

const points = (selection: EditorSelection | null) =>
	selection && {
		anchor: at(selection.anchor.path, selection.anchor.offset),
		focus: at(selection.focus.path, selection.focus.offset)
	};

describe('an indent key over a range is one edit', () => {
	it.each([...runs, ...shapes])('$name', async (row) => {
		const editor = mountCase(row.source, 'source');
		await editor.settle();
		expect(await placeRange(editor, row.range)).toBe(true);
		let edits = 0;
		const off = editor.instance.on('edit', () => edits++);

		const shift = row.key === 'Shift+Tab';
		await pressHardwareKey(document.activeElement as HTMLElement, { key: 'Tab', shiftKey: shift });
		await editor.settle();
		off();

		expect(edits, 'edit events for one press').toBe(1);
		expect(editor.source()).toBe(row.after);
		expect(points(editor.instance.__test.getPathSelection())).toEqual(row.stays);
		await runHistory(editor, 'undo');
		expect(editor.source()).toBe(row.source);
		await runHistory(editor, 'redo');
		expect(editor.source()).toBe(row.after);
	});
});

interface EventRow {
	name: string;
	source: string;
	range: EditorSelection;
	key: 'Tab' | 'Shift+Tab';
	detail: object;
}

const caretAt = (path: number[], offset: number) => over(at(path, offset), at(path, offset));

const events: EventRow[] = [
	{
		name: 'Tab over two items names the first and marks the range',
		source: '- a\n- b\n- c\n',
		range: over(at([0, 1, 0], 0), at([0, 2, 0], 1)),
		key: 'Tab',
		detail: { action: 'indentItem', itemIndex: 1, crossBlock: true }
	},
	{
		name: 'Shift+Tab over two nested items names the first, not the last',
		source: '- a\n  - b\n  - c\n',
		range: over(at([0, 0, 1, 0, 0], 0), at([0, 0, 1, 1, 0], 1)),
		key: 'Shift+Tab',
		detail: { action: 'promoteNestedItem', parentItemIdx: 0, nestedItemIdx: 0, crossBlock: true }
	},
	{
		name: 'Tab over an item and code lines marks the range',
		source: 'para\n\n- a\n- b\n\n```\nx\n```\n',
		range: over(at([0], 0), at([2], 5)),
		key: 'Tab',
		detail: { action: 'indentItem', itemIndex: 1, crossBlock: true }
	},
	{
		name: 'Tab over an item that stays and one that moves reads as that one move',
		source: '- a\n- b\n- c\n',
		range: over(at([0, 0, 0], 0), at([0, 1, 0], 1)),
		key: 'Tab',
		detail: { action: 'indentItem', itemIndex: 1 }
	},
	{
		name: 'a caret Tab is unmarked',
		source: '- a\n- b\n- c\n',
		range: caretAt([0, 1, 0], 1),
		key: 'Tab',
		detail: { action: 'indentItem', itemIndex: 1 }
	},
	{
		name: 'a caret Shift+Tab is unmarked',
		source: '- a\n  - b\n- c\n',
		range: caretAt([0, 0, 1, 0, 0], 1),
		key: 'Shift+Tab',
		detail: { action: 'promoteNestedItem', parentItemIdx: 0, nestedItemIdx: 0 }
	}
];

describe("a press's one edit says what it covered", () => {
	it.each(events)('$name', async (row) => {
		const editor = mountCase(row.source, 'source');
		await editor.settle();
		expect(await placeRange(editor, row.range)).toBe(true);
		const details: unknown[] = [];
		const off = editor.instance.on('edit', (e) => details.push(e.detail));

		const shift = row.key === 'Shift+Tab';
		await pressHardwareKey(document.activeElement as HTMLElement, { key: 'Tab', shiftKey: shift });
		await editor.settle();
		off();

		expect(details).toStrictEqual([row.detail]);
	});
});
