// A held range costs a paste that never waits nothing: with no write since it was taken, the hold
// reads its bytes back as it took them and walks none of the document's blocks. After a write, one
// walk serves it to its end.
// A paste over a range reads the range's coverage once, and lands with no hold left recording.
// Miss-analysis: no perf row covered a hold taken by a paste that never waits, until the gate's row
// met it, and no unit row counted what a hold reads, or what the landing read again. The coverage
// walked the selection's reactive points, a signal read a step, and no row read what it walked.
import { describe, expect, it, vi } from 'vitest';

const walks = vi.hoisted(() => ({ count: 0, coverages: 0, covered: [] as unknown[] }));

vi.mock('#lib/selection/range-coverage.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/selection/range-coverage.js')>();
	return {
		...actual,
		rangeCoverage: (...args: Parameters<typeof actual.rangeCoverage>) => (
			walks.coverages++,
			actual.rangeCoverage(...args)
		),
		coverRange: (...args: Parameters<typeof actual.coverRange>) => (
			walks.covered.push(args[1], args[2]),
			actual.coverRange(...args)
		)
	};
});

vi.mock('#lib/editor-actions/commit/change-record.js', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('#lib/editor-actions/commit/change-record.js')>();
	return {
		...actual,
		partLengths: (...args: Parameters<typeof actual.partLengths>) => (
			walks.count++,
			actual.partLengths(...args)
		)
	};
});

import { serialize } from '#lib/core/serializer.js';
import {
	holdSelection,
	pasteOverHeld,
	replaceRange
} from '#lib/selection/cross-block/range-replace.js';
import { draggedRange, heldSpan } from '#lib/selection/cross-block/range-paste.js';
import { coverRange, rangeCoverage } from '#lib/selection/range-coverage.js';
import { holdBoundary, type HeldPlace } from '#lib/selection/range-bytes.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';
import { rangeContext } from '../selection/cross-block/range-context';

const TEXT = 'alpha one\n\nbravo two\n\ncharlie three\n\ndelta four\n';
const CLIP = { text: 'one\ntwo', plain: false, asksRewrites: 'blocks' } as const;
const FROM = { path: [1], offset: 3 };
const TO = { path: [2], offset: 4 };

/** A headless editor over `TEXT` holding the range from `o` of `bravo` to `a` of `charlie`. */
function heldOver() {
	const h = makeTopHarness(TEXT);
	const drafts = draftRegistryOver(h);
	h.deps.drafts = drafts;
	h.deps.bytes.hold = (range) => drafts.edit(undefined, range);
	const selection = createSelectionState({ getDoc: () => h.deps.doc });
	selection.enterCrossBlock(FROM, TO);
	const ctx = { ...rangeContext(h.deps, h.controller), selection, bytes: h.deps.bytes };
	const write = async (from: number, to: number, text: string) =>
		expect(await drafts.edit().replace({ from, to }, text).commit()).toEqual({ ok: true });
	return { h, drafts, ctx, write };
}

type Ctx = ReturnType<typeof heldOver>['ctx'];
const HOLDS: [route: string, hold: (ctx: Ctx) => HeldPlace<unknown> | null][] = [
	['a paste over the selection', holdSelection],
	['a paste or a drag in a block’s text', (ctx) => heldSpan(ctx, { path: [1], start: 0, end: 5 })],
	['a paste at a boundary', (ctx) => holdBoundary(ctx.bytes, { parentPath: [], index: 2 })],
	[
		'a drag across blocks',
		(ctx) => draggedRange(ctx, rangeCoverage(ctx.getDoc(), coverRange(ctx.getDoc(), FROM, TO)))
	]
];

describe('a held range, read with no write since', () => {
	it.each(HOLDS)('held by %s, reads back walking no block list', (_, hold) => {
		const { ctx } = heldOver();
		walks.count = 0;
		const held = hold(ctx)!;
		expect(held.now()).not.toBeNull();
		held.release();
		expect(walks.count).toBe(0);
	});

	it('takes, lands and lets go of a paste walking no block list', async () => {
		const { h, ctx } = heldOver();
		walks.count = 0;
		const held = holdSelection(ctx)!;
		const ends = held.now()!;
		held.release();
		expect(await pasteOverHeld(ctx, ends, CLIP)).toBe('written');
		expect(serialize(h.deps.doc)).toBe('alpha one\n\nbraone\ntwolie three\n\ndelta four\n');
		expect(walks.count).toBe(0);
	});

	it('reads the range’s coverage once, and records no write as it lands', async () => {
		const { ctx, drafts } = heldOver();
		let recorded = 0;
		const record = drafts.record;
		drafts.record = (change) => (change && recorded++, record(change));
		walks.coverages = 0;
		const held = holdSelection(ctx)!;
		// Read back and let go before the landing, as `paste.ts :: heldLanding` does.
		const ends = held.now()!;
		held.release();
		expect(await pasteOverHeld(ctx, ends, CLIP)).toBe('written');
		expect({ coverages: walks.coverages, recorded }).toEqual({ coverages: 1, recorded: 0 });
	});

	it.each([
		['a paste held over it', (ctx: Ctx) => holdSelection(ctx)?.release()],
		['a letter typed over it', (ctx: Ctx) => replaceRange(ctx, { kind: 'text', text: 'x' })]
	])('%s walks copies of the selection’s ends, never its reactive points', async (_, run) => {
		const { ctx } = heldOver();
		const own = [ctx.selection.anchor, ctx.selection.focus];
		walks.covered = [];
		await run(ctx);
		expect(walks.covered.length).toBeGreaterThan(0);
		expect(walks.covered.filter((end) => own.includes(end as never))).toEqual([]);
	});

	it('answers a menu pick its trigger’s byte walking no block list', () => {
		const { drafts } = heldOver();
		walks.count = 0;
		const pick = drafts.edit('menu', { from: 11, to: 16 });
		expect(pick.now({ from: 11, to: 11 })).toEqual({ from: 11, to: 11 });
		expect(pick.stale).toBe(false);
		pick.end();
		expect(walks.count).toBe(0);
	});
});

describe('a held range, read after a write', () => {
	it('walks the block list once, however often it is read', async () => {
		const { ctx, write } = heldOver();
		const held = holdSelection(ctx)!;
		await write(0, 0, 'new first\n\n');
		walks.count = 0;
		expect(held.now()?.anchor).toEqual({ path: [2], offset: 3 });
		expect(held.now()?.focus).toEqual({ path: [3], offset: 4 });
		held.release();
		expect(walks.count).toBe(1);
	});

	it('walks it once for a boundary read by both its sides', async () => {
		const { ctx, write } = heldOver();
		const held = holdBoundary(ctx.bytes, { parentPath: [], index: 2 })!;
		// The block after the boundary goes, so the boundary is read again by the block before it.
		await write(TEXT.indexOf('charlie') - 2, TEXT.indexOf('delta') - 2, '');
		walks.count = 0;
		expect(held.now()).toEqual({ parentPath: [], index: 2 });
		held.release();
		expect(walks.count).toBe(1);
	});
});
