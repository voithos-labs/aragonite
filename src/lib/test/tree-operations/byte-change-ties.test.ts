// @vitest-environment jsdom
// Every place that moves a byte or a range through a write, asked the same ties as `mapPos`: text
// written exactly at a position, at a range's start or end, and over an empty range. Each row holds
// the route's answer today beside the primitive's; a row that disagrees is marked and stays green.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse } from '#lib/core/parser.js';
import {
	byteAt,
	captureChange,
	changeAfter,
	partLengths,
	positionAt,
	rangeThrough
} from '#lib/editor-actions/commit/change-record.js';
import {
	changesBetween,
	mapChanges,
	mapPos,
	smallestChanges,
	type ByteChange
} from '#lib/tree-operations/byte-changes.js';
import { writtenSpan } from '#lib/core/written-span.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { idleDraftRegistry } from '#lib/test/harness/drafts.js';
import { createDocumentStamps } from '#lib/editor-actions/commit/document-stamp.js';
import type { DocumentView } from '#lib/core/node-views.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';

const DOC = 'one two\n';
// `two` at [4, 7) and two writes over it: one key at its start, and `THREE` over it.
const TYPED = { after: 'one Xtwo\n', change: { from: 4, to: 4, insert: 'X' }, typedEnd: 5 };
const REPLACED = {
	after: 'one THREE\n',
	change: { from: 4, to: 7, insert: 'THREE' },
	typedEnd: null
};
type Write = typeof TYPED | typeof REPLACED;

/** The primitive's answer for a range, which keeps text written at either end outside it. */
const rangePast = ([from, to]: [number, number], w: ByteChange[]) =>
	from === to ? [mapPos(from, w), mapPos(from, w)] : [mapPos(from, w), mapPos(to, w, -1)];

function recorded({ after, typedEnd }: Write) {
	const was = parse(DOC);
	const change = changeAfter(
		parse(after),
		captureChange(was, null),
		typedEnd === null ? null : { block: 0, offset: typedEnd },
		null
	)!;
	return { was, now: parse(after), change };
}

/** `rangeThrough`, the route a draft's ranges take to its landing. */
function draftRange(write: Write, [from, to]: [number, number]): number[] | null {
	const { was, now, change } = recorded(write);
	const lengths = partLengths(was);
	const moved = rangeThrough(
		{ from: positionAt(lengths, from), to: positionAt(lengths, to) },
		change
	);
	return moved && [byteAt(partLengths(now), moved.from), byteAt(partLengths(now), moved.to)];
}

/** `InternalDraft.now`, where a menu's draft finds a byte of the text it opened on. */
function draftNow(write: Write, at: number): number | null {
	let doc: DocumentView = parse(DOC);
	const drafts = idleDraftRegistry(createDocumentStamps(), () => doc);
	const draft = drafts.edit();
	const { now, change } = recorded(write);
	drafts.record(change);
	doc = now;
	return draft.now({ from: at, to: at })?.from ?? null;
}

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

describe('a draft range through a write (rangeThrough)', () => {
	it('keeps text written at its start outside it: agrees', () => {
		expect(draftRange(TYPED, [4, 7])).toEqual([5, 8]);
		expect(rangePast([4, 7], [TYPED.change])).toEqual([5, 8]);
	});

	it('keeps text written at its end outside it: agrees', () => {
		const atEnd = { after: 'one twoX\n', change: { from: 7, to: 7, insert: 'X' }, typedEnd: 8 };
		expect(draftRange(atEnd, [4, 7])).toEqual([4, 7]);
		expect(rangePast([4, 7], [atEnd.change])).toEqual([4, 7]);
	});

	it('moves an empty range past text written where it stands: agrees', () => {
		expect(draftRange(TYPED, [4, 4])).toEqual([5, 5]);
		expect(rangePast([4, 4], [TYPED.change])).toEqual([5, 5]);
	});

	it('leaves an empty range at a replaced run start before the new text: agrees', () => {
		expect(draftRange(REPLACED, [4, 4])).toEqual([4, 4]);
		expect(rangePast([4, 4], [REPLACED.change])).toEqual([4, 4]);
	});

	it('moves an empty range at a replaced run end past the new text: agrees', () => {
		expect(draftRange(REPLACED, [7, 7])).toEqual([9, 9]);
		expect(rangePast([7, 7], [REPLACED.change])).toEqual([9, 9]);
	});

	it('refuses a range the write replaced bytes inside: disagrees, the primitive maps it', () => {
		expect(draftRange(REPLACED, [5, 5])).toBeNull();
		expect(rangePast([5, 5], [REPLACED.change])).toEqual([9, 9]);
		expect(draftRange(REPLACED, [5, 8])).toBeNull();
		expect(mapChanges([{ from: 5, to: 8, insert: '' }], [REPLACED.change], 'past')).toEqual([
			{ from: 9, to: 10, insert: '' }
		]);
	});
});

describe("a menu draft's opening byte now (InternalDraft.now)", () => {
	it('moves past a key typed at it: agrees', () => {
		expect(draftNow(TYPED, 4)).toBe(5);
		expect(mapPos(4, [TYPED.change])).toBe(5);
	});

	it('stays before text that replaced the run it starts: agrees', () => {
		expect(draftNow(REPLACED, 4)).toBe(4);
		expect(mapPos(4, [REPLACED.change])).toBe(4);
	});

	it('is lost inside a replaced run: disagrees, the primitive maps it', () => {
		expect(draftNow(REPLACED, 5)).toBeNull();
		expect(mapPos(5, [REPLACED.change])).toBe(9);
	});
});

describe("the author's caret kept through a draft landing (byte-splice.ts :: caretKept)", () => {
	it.each([
		['lands past a key written at it: agrees', 4, { from: 4, to: 4 }, 'X', 5, 5],
		[
			'lands past a run replaced from it: disagrees, its own rule for its own write',
			4,
			{ from: 4, to: 7 },
			'THREE',
			9,
			4
		],
		['lands past a run replaced around it: agrees', 5, { from: 4, to: 7 }, 'THREE', 9, 9],
		['lands past a run replaced up to it: agrees', 7, { from: 4, to: 7 }, 'THREE', 9, 9]
	])('%s', async (_, caret, range, text, expected, mapped) => {
		const editor = await mountSettled<{ getPathSelection(): { focus: { offset: number } } }>({
			source: DOC
		});
		placeCaret(surfaceAt(editor, [0]), caret);
		expect(await editor.instance.edit().replace(range, text).commit()).toEqual({ ok: true });
		await editor.settle();

		expect(editor.instance.__test.getPathSelection().focus.offset).toBe(expected);
		expect(mapPos(caret, [{ ...range, insert: text }])).toBe(mapped);
	});
});

describe('a selected image through its own rewrite (SelectionState.followWidgetEdit)', () => {
	const widgetAfter = (start: number) => {
		const selection = createSelectionState({ onChange() {} });
		selection.selectWidget({ paragraphPath: [0], sourceStart: start, preSelectOffset: start });
		selection.followWidgetEdit([0], 7, 2);
		return selection.widget!.sourceStart;
	};

	it('moves an image at the rewrite end past it: agrees', () => {
		expect(widgetAfter(7)).toBe(9);
		expect(mapPos(7, [REPLACED.change])).toBe(9);
	});

	it('keeps an image at the rewrite start: agrees', () => {
		expect(widgetAfter(4)).toBe(4);
		expect([mapPos(4, [REPLACED.change], -1), mapPos(4, [REPLACED.change])]).toEqual([4, 4]);
	});
});

describe('a write read back by a diff (changesBetween, smallestChanges, writtenSpan)', () => {
	const typed = [{ from: 0, to: 0, insert: 'a' }];
	it('puts a key typed beside an equal letter after it: disagrees with the write it read', () => {
		expect(changesBetween('ab', 'aab')).toEqual([{ from: 1, to: 1, insert: 'a' }]);
		expect(writtenSpan('ab', 'aab').start).toBe(1);
		expect([mapPos(0, changesBetween('ab', 'aab')), mapPos(0, typed)]).toEqual([0, 1]);
	});

	it("puts it where the key's typed end says: agrees", () => {
		const change = { from: 0, to: 2, insert: 'aab' };
		expect(smallestChanges('ab', change, 1, (line) => line)).toEqual(typed);
	});
});
