// A write's changes moved past another write on the same bytes, where at a tie the remote write's
// bytes go first; and two writes composed into one, and a write inverted.
import { describe, expect, it } from 'vitest';
import {
	changedBytes,
	composeChanges,
	invertChanges,
	mapChanges,
	mapPos,
	type ByteChange
} from '#lib/tree-operations/byte-changes.js';

const X = 'abcdefgh';
const apply = (text: string, changes: readonly ByteChange[]) =>
	changedBytes(text, 0, text.length, changes);
const at = (from: number, to: number, insert = ''): ByteChange => ({ from, to, insert });
/** `a` moved past `w`, the remote write. */
const past = (a: ByteChange[], w: ByteChange[]) => mapChanges(a, w, 'past');

describe('a trail part moved past a remote write', () => {
	it('a position before / after a change: unchanged / moved by the change growth', () => {
		const w = [at(4, 6, 'xyz')];
		expect([mapPos(2, w), mapPos(2, w, -1)]).toEqual([2, 2]);
		expect([mapPos(7, w), mapPos(7, w, -1)]).toEqual([8, 8]);
	});

	it('a position at a replaced run: past the new text, before it at the start with assoc -1', () => {
		const w = [at(4, 6, 'xyz')];
		expect([4, 5, 6].map((p) => [mapPos(p, w), mapPos(p, w, -1)])).toEqual([
			[7, 4],
			[7, 7],
			[7, 7]
		]);
	});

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

	it("A replaces: a delete, then an insert at the delete's start", () => {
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
	});

	it('both ways: apply(apply(X, A), W/A) === apply(apply(X, W), A/W)', () => {
		const pairs: [ByteChange[], ByteChange[]][] = [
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
