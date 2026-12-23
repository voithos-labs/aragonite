// A position, and a write's changes, moved past another write on the same bytes; two writes
// composed into one; a write inverted; two edits of one text made together.
import { describe, expect, it } from 'vitest';
import {
	changedBytes,
	composeChanges,
	invertChanges,
	mapChanges,
	mapPos,
	mergedText
} from '#lib/tree-operations/byte-changes.js';
import type { Change } from '#lib/core/change.js';

const X = 'abcdefgh';
const apply = (text: string, changes: readonly Change[]) =>
	changedBytes(text, 0, text.length, changes);
const at = (from: number, to: number, insert = ''): Change => ({ from, to, insert });
/** `a` moved past `w`, the remote write. */
const past = (a: Change[], w: Change[]) => mapChanges(a, w, 'past');

// `one two\n`, with `two` at [4, 7) replaced by `THREE`, or `XX` typed at 4.
describe('a position moved through one write (mapPos)', () => {
	const replaced = [at(4, 7, 'THREE')];
	const typed = [at(4, 4, 'XX')];
	const cells = [
		{ where: 'before a change', pos: 3, changes: replaced, before: 3, after: 3 },
		{ where: "at a replaced run's start", pos: 4, changes: replaced, before: 4, after: 4 },
		{ where: 'inside a replaced run', pos: 5, changes: replaced, before: 4, after: 9 },
		{ where: 'inside a replaced run', pos: 6, changes: replaced, before: 4, after: 9 },
		{ where: "at a replaced run's end", pos: 7, changes: replaced, before: 9, after: 9 },
		{ where: 'past a replaced run', pos: 8, changes: replaced, before: 10, after: 10 },
		{ where: 'at a plain insert', pos: 4, changes: typed, before: 4, after: 6 }
	];
	it.each(cells)('$where (pos $pos), assoc -1: $before', ({ pos, changes, before }) => {
		expect(mapPos(pos, changes, -1)).toBe(before);
	});
	it.each(cells)(
		'$where (pos $pos), assoc 1 and the default: $after',
		({ pos, changes, after }) => {
			expect([mapPos(pos, changes, 1), mapPos(pos, changes)]).toEqual([after, after]);
		}
	);
});

describe('a trail part moved past a remote write', () => {
	it('A deletes [a,b); W inserts at p, a < p < b: A splits into [a,p) and [p+n, b+n)', () => {
		const w = [at(4, 4, 'PP')];
		const moved = past([at(2, 6)], w);

		expect(moved).toEqual([at(2, 4), at(6, 8)]);
		expect(apply(apply(X, w), moved)).toBe('abPPgh');
	});

	it('W inserts at a or at b: outside the range, A keeps its extent', () => {
		expect(past([at(2, 6)], [at(2, 2, 'P')])).toEqual([at(3, 7)]);
		expect(past([at(2, 6)], [at(6, 6, 'P')])).toEqual([at(2, 6)]);
	});

	it("W deletes [c,d) overlapping [a,b): A shrinks to what's left; nothing left, the part is empty", () => {
		expect(past([at(2, 6)], [at(4, 8)])).toEqual([at(2, 4)]);
		expect(past([at(2, 6)], [at(0, 3)])).toEqual([at(0, 3)]);
		expect(past([at(2, 6)], [at(1, 7)])).toEqual([]);
	});

	it("A re-inserts at p; W inserts at p: remote bytes first, the restored text after the peer's", () => {
		const w = [at(3, 3, 'P')];
		const moved = past([at(3, 3, 'cc')], w);

		expect(moved).toEqual([at(4, 4, 'cc')]);
		expect(apply(apply(X, w), moved)).toBe('abcPccdefgh');
	});

	it('A re-inserts at p; W deleted [c,d) with c < p < d: re-inserted at c', () => {
		expect(past([at(4, 4, 'r')], [at(2, 6)])).toEqual([at(2, 2, 'r')]);
	});

	it('A replaces: its bytes are a delete, then an insert at its start; a position sees one replace', () => {
		const remotes = [
			[at(4, 4, 'P')],
			[at(2, 2, 'P')],
			[at(6, 6, 'P')],
			[at(1, 3, 'Q')],
			[at(2, 4, 'q')],
			[at(5, 8)]
		];
		for (const w of remotes) {
			const after = apply(X, w);
			expect(apply(after, past([at(2, 6, 'new')], w)), JSON.stringify(w)).toBe(
				apply(after, past([at(2, 2, 'new'), at(2, 6)], w))
			);
		}
		expect(apply(apply(X, [at(4, 4, 'P')]), past([at(2, 6, 'new')], [at(4, 4, 'P')]))).toBe(
			'abnewPgh'
		);
		expect([mapPos(2, [at(2, 6, 'new')]), mapPos(2, [at(2, 2, 'new'), at(2, 6)])]).toEqual([2, 5]);
	});

	it("A and W replace from one byte: the remote write's text first", () => {
		const [a, w] = [[at(2, 6, 'new')], [at(2, 4, 'q')]];
		expect(apply(apply(X, w), mapChanges(a, w, 'past'))).toBe('abqnewgh');
		expect(apply(apply(X, w), mapChanges(a, w, 'changes'))).toBe('abnewqgh');
	});

	it('both ways: apply(apply(X, A), W/A) === apply(apply(X, W), A/W)', () => {
		const pairs: [Change[], Change[]][] = [
			[[at(3, 3, 'a')], [at(3, 3, 'w')]],
			[[at(2, 6, 's')], [at(6, 6, 'w')]],
			[[at(2, 6, 's')], [at(2, 4, 'q')]],
			[[at(2, 4), at(4, 4, 'a')], [at(4, 4, 'w')]],
			[[at(4, 4, 'a')], [at(2, 6, 'q')]]
		];
		for (const [a, w] of pairs) {
			const viaA = apply(apply(X, a), mapChanges(w, a, 'changes'));
			expect(viaA, JSON.stringify([a, w])).toBe(apply(apply(X, w), mapChanges(a, w, 'past')));
		}
		expect(
			apply(apply(X, [at(3, 3, 'a')]), mapChanges([at(3, 3, 'w')], [at(3, 3, 'a')], 'changes'))
		).toBe('abcwadefgh');
	});
});

describe('two writes as one, and a write undone', () => {
	it('composes keys typed one after another into one insert', () => {
		const typed = composeChanges(composeChanges([at(3, 3, 'x')], [at(4, 4, 'y')]), [at(5, 5, 'z')]);
		expect(typed).toEqual([at(3, 3, 'xyz')]);
	});

	it('composes a delete of text the first write typed into what is left of it', () => {
		expect(composeChanges([at(2, 4, 'xyz')], [at(3, 4)])).toEqual([at(2, 4, 'xz')]);
	});

	it('inverts a replace into the text it took', () => {
		const undo = invertChanges([at(1, 2, 'BB'), at(5, 7)], X);
		expect(undo).toEqual([at(1, 3, 'b'), at(6, 6, 'fg')]);
		expect(apply(apply(X, [at(1, 2, 'BB'), at(5, 7)]), undo)).toBe(X);
	});
});

describe('a field’s unsaved text and a write under it (mergedText)', () => {
	it.each([
		['the field alone', 'cat', 'catty', 'cat', 'catty'],
		['the write alone', 'cat', 'cat', 'dog', 'dog'],
		['text at two places', 'cat', 'cat!', 'a cat', 'a cat!'],
		['text at one place, the write’s first', 'cat', 'catMINE', 'catTHEIRS', 'catTHEIRSMINE'],
		['a write over what the field added to', 'cat', 'cat!', 'dog', 'dog!'],
		['an emoji beside a letter', 'a😀', 'a😀b', '😀', '😀b'],
		['an emptied field', 'cat', '', 'cat!', '!']
	])('%s', (_, before, mine, theirs, both) => {
		expect(mergedText(before, mine, theirs)).toBe(both);
	});
});
