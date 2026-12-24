// Over random writes, a draft's range that no change touches lands where `mapPos` puts its two ends,
// the start past text written at it and the end before; an empty range takes the start's side.
// Miss-analysis: the tie rows hold five hand-picked writes, so nothing asked the two rules to agree
// past them.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { rangeThrough, type RecordedChange } from '#lib/editor-actions/commit/change-record.js';
import { changedBytes, mapPos, writeChanges } from '#lib/tree-operations/byte-changes.js';
import { lineKey } from '#lib/schema/line-keys.js';
import type { Change } from '#lib/core/change.js';
import { freshOrFixedSeed } from '../../invariants/arbitraries/property-seed';

const PARAMS = { numRuns: 2000, seed: freshOrFixedSeed(20261223) } as const;

const text = (max: number) =>
	fc
		.array(fc.constantFrom('a', 'b', ' ', '\n', '\r\n', '1', '.', '😀'), { maxLength: max })
		.map((tokens) => tokens.join(''));
const spec = fc.array(fc.record({ at: fc.nat(), len: fc.nat({ max: 3 }), insert: text(3) }), {
	maxLength: 3
});

/** The write `specs` draw on `before`: in order, none empty. */
function writeOn(before: string, specs: { at: number; len: number; insert: string }[]): Change[] {
	const picks = specs
		.map((s) => ({ ...s, at: s.at % (before.length + 1) }))
		.sort((a, b) => a.at - b.at);
	let reached = 0;
	return picks.flatMap(({ at, len, insert }) => {
		const from = Math.max(at, reached);
		const to = Math.max(from, Math.min(at + len, before.length));
		if (from === to && !insert) return [];
		reached = to;
		return [{ from, to, insert }];
	});
}

const touches = ({ from, to }: Change, start: number, end: number) =>
	from === to
		? start < from && from < end
		: (from < end && start < to) || (start === end && from < start && start < to);

describe('a draft range through a write (rangeThrough)', () => {
	it('lands where mapPos puts its ends, unless a change touches it', () => {
		const drawn = { kept: 0, touched: 0 };
		fc.assert(
			fc.property(text(16), spec, fc.nat(), fc.nat(), (before, specs, p, q) => {
				const exact = writeOn(before, specs);
				const [start, end] = [p, q].map((n) => n % (before.length + 1)).sort((a, b) => a - b);
				const after = changedBytes(before, 0, before.length, exact);
				const change: RecordedChange = {
					lo: 0,
					before: ['', before],
					after: ['', after],
					typedEnd: null,
					exact
				};
				const changes = writeChanges(before, after, exact, null, lineKey);
				const range = { from: { part: 0, offset: start }, to: { part: 0, offset: end } };
				const through = rangeThrough(range, change);
				if (changes.some((each) => touches(each, start, end))) {
					drawn.touched++;
					expect(through).toBeNull();
					return;
				}
				drawn.kept++;
				// The end of the one part reads as the start of the part past it.
				const byte = ({ part, offset }: { part: number; offset: number }) =>
					part * after.length + offset;
				const from = mapPos(start, changes, 1);
				expect(through && [byte(through.from), byte(through.to)]).toEqual([
					from,
					start === end ? from : mapPos(end, changes, -1)
				]);
			}),
			PARAMS
		);
		expect(drawn.kept).toBeGreaterThan(200);
		expect(drawn.touched).toBeGreaterThan(200);
	});
});
