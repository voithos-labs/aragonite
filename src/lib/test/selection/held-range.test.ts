// A selection a gesture holds across an await follows its bytes through any write, and is lost only
// when a write replaced bytes inside it or another document replaced this one.
// Miss-analysis: the drag and the held paste compared the whole document's text, and no row wrote
// mid-gesture anywhere but inside the range or by a swap, so a write elsewhere losing them went unseen.

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { serialize } from '#lib/core/serializer.js';
import { displayLength } from '#lib/core/lines.js';
import type { DocumentView, NodeView } from '#lib/core/node-views.js';
import { createDocumentStamps } from '#lib/editor-actions/commit/document-stamp.js';
import { createHistoryActions } from '#lib/editor-actions/commit/history.js';
import { createReorderAction } from '#lib/editor-actions/reorder-action.js';
import { rangeHost } from '#lib/range-edit/host.js';
import { countsCells, tableCellCount } from '#lib/schema/block-kind-descriptor.js';
import { cellPoint, type SelectionPoint } from '#lib/selection/primitives.js';
import { documentBytes, holdRange } from '#lib/selection/range-bytes.js';
import { holdSelection } from '#lib/selection/cross-block/range-replace.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { heldWhileUnchanged } from '#lib/testing/held-while-unchanged.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { arbLawDocument } from '../range-laws/shapes';
import { testReading } from '../range-edit/test-host';
import { rangeContext } from './cross-block/range-context';

const TEXT = 'alpha one\n\nbravo two\n\ncharlie three\n\ndelta four\n';
const at = (path: number[], offset: number): SelectionPoint => ({ path, offset });
// From `o` of `bravo` to `a` of `charlie`.
const ENDS = { anchor: at([1], 3), focus: at([2], 4), start: at([1], 3) };
const COVERED = { from: TEXT.indexOf('bravo') + 3, to: TEXT.indexOf('charlie') + 4 };

/** A headless editor over `source` whose writes the registry records, and a host's draft write. */
function editorOver(source = TEXT) {
	const h = makeTopHarness(source);
	const stamps = createDocumentStamps();
	const drafts = draftRegistryOver(h, stamps);
	h.deps.drafts = drafts;
	h.deps.bytes.hold = (range) => drafts.edit(undefined, range);
	const write = async (from: number, to: number, text: string) =>
		expect(await drafts.edit().replace({ from, to }, text).commit()).toEqual({ ok: true });
	const held = holdRange(h.deps.bytes, ENDS, () => COVERED)!;
	return { h, stamps, drafts, write, held };
}

describe('a held range', () => {
	it('follows a write above it, its ends read again from bytes', async () => {
		const { write, held } = editorOver();
		await write(0, 0, 'new first\n\n');
		const shift = 'new first\n\n'.length;
		expect(held.now()).toEqual({
			range: { from: COVERED.from + shift, to: COVERED.to + shift },
			anchor: at([2], 3),
			focus: at([3], 4),
			start: at([2], 3)
		});
	});

	it('follows a write inside its own blocks before its start, and keeps one below', async () => {
		const { write, held } = editorOver();
		await write(TEXT.indexOf('bravo'), TEXT.indexOf('bravo'), 'XY');
		await write(TEXT.indexOf('delta'), TEXT.indexOf('delta') + 5, 'echo');
		expect(held.now()).toMatchObject({
			range: { from: COVERED.from + 2, to: COVERED.to + 2 },
			anchor: at([1], 5),
			focus: at([2], 4)
		});
	});

	it('keeps text written at either edge outside it', async () => {
		const { write, held } = editorOver();
		await write(COVERED.to, COVERED.to, '+');
		await write(COVERED.from, COVERED.from, '-');
		expect(held.now()).toMatchObject({
			range: { from: COVERED.from + 1, to: COVERED.to + 1 },
			anchor: at([1], 4),
			focus: at([2], 4)
		});
	});

	it('held backward, keeps text written at either edge outside it', async () => {
		const { write, h } = editorOver();
		const back = { anchor: ENDS.focus, focus: ENDS.anchor, start: ENDS.start };
		const held = holdRange(h.deps.bytes, back, () => COVERED)!;
		await write(COVERED.to, COVERED.to, '+');
		await write(COVERED.from, COVERED.from, '-');
		expect(held.now()).toMatchObject({ anchor: at([2], 4), focus: at([1], 4), start: at([1], 4) });
	});

	// Miss-analysis: every edge row wrote a letter unlike the range's own, so the write's place was
	// never in doubt, and no row wrote on both sides of the range in one write or moved a block past it.
	it('keeps a letter equal to its edge, written at that edge by a draft, outside it', async () => {
		const { write, held } = editorOver();
		await write(COVERED.to, COVERED.to, TEXT[COVERED.to - 1]);
		await write(COVERED.from, COVERED.from, TEXT[COVERED.from]);
		expect(held.now()?.range).toEqual({ from: COVERED.from + 1, to: COVERED.to + 1 });
	});

	it('follows one write on both sides of it', async () => {
		const { h, held } = editorOver();
		const [one, three] = [TEXT.indexOf('one'), TEXT.indexOf('three')];
		const draft = h.deps.drafts.edit().replace({ from: one, to: one + 3 }, '1');
		expect(await draft.replace({ from: three, to: three + 5 }, '3').commit()).toEqual({ ok: true });
		expect(held.now()?.range).toEqual({ from: COVERED.from - 2, to: COVERED.to - 2 });
	});

	it('follows a block moved past it', async () => {
		const { h, held } = editorOver();
		expect(await createReorderAction(h.deps, h.controller).moveReorderUnit([0], 2)).toBe(true);
		expect(serialize(h.deps.doc)).toBe('bravo two\n\ncharlie three\n\nalpha one\n\ndelta four\n');
		const shift = 'alpha one\n\n'.length;
		expect(held.now()?.range).toEqual({ from: COVERED.from - shift, to: COVERED.to - shift });
	});

	it('is lost once a write replaced bytes inside it', async () => {
		const { write, held } = editorOver();
		await write(TEXT.indexOf('two'), TEXT.indexOf('two') + 3, '2');
		expect(held.now()).toBeNull();
	});

	it('is lost once another document replaced this one', () => {
		const { stamps, held } = editorOver();
		stamps.retire();
		expect(held.now()).toBeNull();
	});

	it('follows an undo that wrote outside it', async () => {
		const { h, write, held } = editorOver();
		await write(TEXT.length - 1, TEXT.length - 1, ' five');
		await createHistoryActions(h.deps, h.controller).requestUndo();
		expect(serialize(h.deps.doc)).toBe(TEXT);
		expect(held.now()?.range).toEqual(COVERED);
	});

	it('once released, records no write and reads nothing', async () => {
		const { drafts, held } = editorOver();
		expect(drafts.watching()).toBe(true);
		held.release();
		expect(drafts.watching()).toBe(false);
		expect(held.now()).toBeNull();
	});
});

describe('a held selection of table cells', () => {
	// The cells' ends stand at their rows' first bytes, so only the whole table covers the last row.
	it('is lost once a write replaced a cell in its last row', async () => {
		const grid = 'above\n\n| a | b |\n| - | - |\n| c | d |\n';
		const { h, write } = editorOver(grid);
		const selection = createSelectionState({ getDoc: () => h.deps.doc });
		selection.enterCrossBlock(cellPoint([1], 0), cellPoint([1], 3));
		const ctx = { ...rangeContext(h.deps, h.controller), selection, bytes: h.deps.bytes };
		const held = holdSelection(ctx)!;
		expect(held.now()).not.toBeNull();
		await write(grid.indexOf('d'), grid.indexOf('d') + 1, 'D');
		expect(held.now()).toBeNull();
	});
});

// The control: with no write, every end a selection can hold reads back as itself, so a gesture
// that holds its range lands where it did when it compared the document's text.
describe('an end read as its byte and back', () => {
	const SEED = freshOrFixedSeed(20261213);
	const sources = fc.sample(arbLawDocument, { seed: SEED, numRuns: 150 });

	it(`is itself, over ${sources.length} drawn documents, seed ${SEED}`, () => {
		const host = rangeHost(testReading());
		const fails: string[] = [];
		let cells = 0;
		let containers = 0;
		for (const source of sources) {
			const doc = host.read(source);
			const laid = measured(doc);
			const bytes = documentBytes({
				version: () => 0,
				doc: () => doc,
				source: () => source,
				measured: () => laid,
				vouch: () => true,
				hold: heldWhileUnchanged(() => source)
			});
			for (const end of endsOf(doc)) {
				if (end.cellCoordinate) cells++;
				else if (blockAt(doc, end.path)?.children?.length) containers++;
				const ends = { anchor: end, focus: end, start: end };
				const back = holdRange(bytes, ends, () => ({ from: 0, to: 0 }))?.now();
				const same = (p?: SelectionPoint) =>
					!!p &&
					p.path.join() === end.path.join() &&
					p.offset === end.offset &&
					!!p.cellCoordinate === !!end.cellCoordinate;
				if (!back || !same(back.anchor) || !same(back.focus))
					fails.push(JSON.stringify([source, end, back?.anchor]));
			}
		}
		expect(fails.slice(0, 6)).toEqual([]);
		expect(cells, 'cell ends drawn').toBeGreaterThan(20);
		expect(containers, 'container ends drawn').toBeGreaterThan(20);
	});
});

function blockAt(doc: DocumentView, path: readonly number[]): NodeView | undefined {
	let node: NodeView | undefined = doc.children[path[0]];
	for (const i of path.slice(1)) node = node?.children?.[i];
	return node;
}

/** Every end a selection can hold: each character offset of a block with no children, both edges
 *  of a container held whole, and each cell of a table. */
function* endsOf(doc: DocumentView, prefix: number[] = []): Generator<SelectionPoint> {
	const children = prefix.length === 0 ? doc.children : blockAt(doc, prefix)?.children;
	for (const [i, node] of (children ?? []).entries()) {
		const path = [...prefix, i];
		if (countsCells(node)) {
			for (let cell = 0; cell < tableCellCount(node); cell++) yield cellPoint(path, cell);
			continue;
		}
		const end = displayLength(node.raw);
		if (node.children?.length) {
			yield at(path, 0);
			yield at(path, end);
			yield* endsOf(doc, path);
			continue;
		}
		for (let offset = 0; offset <= end; offset++)
			if (!splitsCharacter(node.raw, offset)) yield at(path, offset);
	}
}

const splitsCharacter = (raw: string, at: number) =>
	(raw[at - 1] === '\r' && raw[at] === '\n') ||
	(/[\uD800-\uDBFF]/.test(raw[at - 1] ?? '') && /[\uDC00-\uDFFF]/.test(raw[at] ?? ''));
