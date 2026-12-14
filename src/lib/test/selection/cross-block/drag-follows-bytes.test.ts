// A dragged range follows its bytes through a write mid-drag: a drop, or another editor's removal,
// takes its own text where the write left it; a write inside it keeps the text.
// Miss-analysis: the between-editors row wrote nothing in the first editor while the drag ran, and
// no drop row wrote mid-drag through an undo, at the range's edge or beside a table.

import { describe, expect, it } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { createHistoryActions } from '#lib/editor-actions/commit/history.js';
import {
	draggedRange,
	draggedSpan,
	dragRemoval,
	dropThroughCore,
	type DraggedRange
} from '#lib/selection/cross-block/range-paste.js';
import { coverRange, rangeCoverage } from '#lib/selection/range-coverage.js';
import { cellPoint, type SelectionPoint } from '#lib/selection/primitives.js';
import { makeTopHarness, type TopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';
import { rangeContext } from './range-context';

const TEXT = 'alpha one\n\nbravo two\n\ncharlie three\n';

type Edit = (from: number, to: number, text: string) => Promise<void>;
type Drag = (ctx: ReturnType<typeof rangeContext>, doc: DocumentView) => DraggedRange | null;

/** A headless editor over `source` whose writes the registry records, and a host's draft write. */
function editorOver(source: string) {
	const h = makeTopHarness(source);
	const drafts = draftRegistryOver(h);
	h.deps.drafts = drafts;
	const ctx = rangeContext(h.deps, h.controller);
	ctx.bytes.hold = (range) => drafts.edit(undefined, range);
	const edit: Edit = async (from, to, text) =>
		expect(await drafts.edit().replace({ from, to }, text).commit()).toEqual({ ok: true });
	return { h, drafts, ctx, edit };
}

/** `bravo` dragged out of `TEXT`, with a host's draft write landing before the removal runs. */
async function removedAfter(from: number, to: number, text: string) {
	const { h, drafts, ctx, edit } = editorOver(TEXT);
	const dragged = draggedSpan(ctx, { path: [1], start: 0, end: 5 })!;
	await edit(from, to, text);
	const removed = await dragRemoval(ctx, dragged)();
	dragged.release();
	return { removed, source: serialize(h.deps.doc), recording: drafts.watching() };
}

/** `drag` held over `source` while `write` runs, then moved to `target`; `before` runs first. */
async function droppedAfter(
	source: string,
	drag: Drag,
	write: (edit: Edit, h: TopHarness) => unknown,
	target: SelectionPoint,
	before?: (edit: Edit) => Promise<unknown>
) {
	const { h, drafts, ctx, edit } = editorOver(source);
	await before?.(edit);
	const dragged = drag(ctx, h.deps.doc)!;
	await write(edit, h);
	const dropped = await dropThroughCore(ctx, dragged, target, false);
	dragged.release();
	return { dropped, source: serialize(h.deps.doc), recording: drafts.watching() };
}

const across =
	(a: SelectionPoint, b: SelectionPoint): Drag =>
	(ctx, doc) =>
		draggedRange(ctx, rangeCoverage(doc, coverRange(doc, a, b)));
const point = (path: number[], offset: number): SelectionPoint => ({ path, offset });
const ZERO = 'zero\n\n';

describe('a range dragged into another editor', () => {
	it('is taken out at its bytes after a write above it', async () => {
		const after = await removedAfter(0, 0, ZERO);
		expect(after).toEqual({
			removed: true,
			source: 'zero\n\nalpha one\n\n two\n\ncharlie three\n',
			recording: false
		});
	});

	it('stays after a write inside it', async () => {
		const at = TEXT.indexOf('bravo') + 2;
		const after = await removedAfter(at, at + 1, 'A');
		expect(after).toEqual({
			removed: false,
			source: 'alpha one\n\nbrAvo two\n\ncharlie three\n',
			recording: false
		});
	});
});

describe('a range dropped after a write mid-drag', () => {
	const GRID = 'alpha one\n\n| a | b |\n| --- | --- |\n| c | d |\n\nbravo two\n';
	// Each drag and drop point is named `k` blocks down, for a paragraph written above.
	const rows: {
		name: string;
		source: string;
		drag: (k: number) => Drag;
		target: (k: number) => SelectionPoint;
	}[] = [
		{
			name: 'in one block',
			source: TEXT,
			drag: (k) => (ctx) => draggedSpan(ctx, { path: [1 + k], start: 0, end: 5 }),
			target: (k) => point([2 + k], 8)
		},
		{
			name: 'across blocks',
			source: TEXT,
			drag: (k) => across(point([k], 6), point([1 + k], 5)),
			target: (k) => point([2 + k], 0)
		},
		{
			name: 'ending in a table cell',
			source: GRID,
			drag: (k) => across(point([k], 6), cellPoint([1 + k], 3)),
			target: (k) => point([2 + k], 5)
		}
	];
	for (const { name, source, drag, target } of rows) {
		it(`${name}, lands under a paragraph written above as it lands with none`, async () => {
			const none = await droppedAfter(source, drag(0), async () => {}, target(0));
			expect(none.dropped).toBe(true);
			const after = await droppedAfter(source, drag(0), (edit) => edit(0, 0, ZERO), target(1));
			expect(after).toEqual({ ...none, source: ZERO + none.source });
		});

		it(`${name}, follows an undo that is itself the write`, async () => {
			const none = await droppedAfter(source, drag(0), async () => {}, target(0));
			const undo = (_: Edit, h: TopHarness) =>
				createHistoryActions(h.deps, h.controller).requestUndo();
			const after = await droppedAfter(source, drag(1), undo, target(0), (edit) =>
				edit(0, 0, ZERO)
			);
			expect(after).toEqual(none);
		});
	}

	it('in one block, keeps text written at either edge where it was written', async () => {
		const from = TEXT.indexOf('bravo');
		const after = await droppedAfter(
			TEXT,
			rows[0].drag(0),
			async (edit) => {
				await edit(from + 5, from + 5, ']');
				await edit(from, from, '[');
			},
			point([2], 8)
		);
		expect(after.source).toBe('alpha one\n\n[] two\n\ncharlie bravothree\n');
	});

	it('across blocks, keeps text written at either edge where it was written', async () => {
		const end = TEXT.indexOf('bravo') + 5;
		const after = await droppedAfter(
			TEXT,
			rows[1].drag(0),
			async (edit) => {
				await edit(end, end, ']');
				await edit(6, 6, '[');
			},
			point([2], 0)
		);
		expect(after.source).toBe('alpha [] two\n\none\n\nbravocharlie three\n');
	});
});
