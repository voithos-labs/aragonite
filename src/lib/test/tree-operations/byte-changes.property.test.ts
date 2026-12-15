// G1.345: over random documents (CRLF and LF lines, astral characters) and random writes on them,
// two writes moved past each other converge, an inverted write undoes it, a composed write is the
// two in turn, a position maps as an insert there does except at a replaced run, and no output
// splits a `\r\n` or a surrogate pair when no input did.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
	changedBytes,
	composeChanges,
	invertChanges,
	mapChanges,
	mapPos,
	type ByteChange
} from '#lib/tree-operations/byte-changes.js';
import { splitsLineEndingPair } from '#lib/core/line-ending-pairs.js';
import { splitsSurrogatePair } from '#lib/core/lines.js';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';

const PARAMS = { numRuns: 400, seed: freshOrFixedSeed(20261214) } as const;

const token = fc.constantFrom('a', 'b', ' ', '\n', '\r\n', '😀', 'é');
const text = (max: number) => fc.array(token, { maxLength: max }).map((t) => t.join(''));
const spec = fc.array(fc.record({ at: fc.nat(), len: fc.nat({ max: 4 }), insert: text(3) }), {
	maxLength: 4
});

const apply = (doc: string, changes: readonly ByteChange[]) =>
	changedBytes(doc, 0, doc.length, changes);
const splits = (doc: string, at: number) =>
	splitsLineEndingPair(doc, at) || splitsSurrogatePair(doc, at);
const stopsOf = (doc: string) =>
	Array.from({ length: doc.length + 1 }, (_, i) => i).filter((i) => !splits(doc, i));

/** A write on `doc` drawn from `specs`, every end between two whole characters. */
function writeOn(doc: string, specs: { at: number; len: number; insert: string }[]): ByteChange[] {
	const stops = stopsOf(doc);
	const picks = specs.map((s) => ({ ...s, at: s.at % stops.length })).sort((a, b) => a.at - b.at);
	let reached = 0;
	return picks.map(({ at, len, insert }) => {
		const from = Math.max(stops[at], reached);
		reached = Math.max(from, stops[Math.min(at + len, stops.length - 1)]);
		return { from, to: reached, insert };
	});
}

/** Why `changes` can't apply to `doc` as one write, or null. */
function malformed(doc: string, changes: readonly ByteChange[]): string | null {
	let reached = 0;
	for (const { from, to } of changes) {
		if (from < reached || to < from || to > doc.length) return `out of order at ${from}`;
		if (splits(doc, from) || splits(doc, to)) return `splits a character at ${from}..${to}`;
		reached = to;
	}
	return null;
}

const inserted = (changes: readonly ByteChange[]) => changes.map((c) => c.insert).join('');

describe('G1.345 a write moved, composed and inverted keeps its bytes', () => {
	it('converges both ways, the remote bytes first at a tie, and keeps every inserted byte', () => {
		fc.assert(
			fc.property(text(10), spec, spec, (doc, as, ws) => {
				const a = writeOn(doc, as);
				const w = writeOn(doc, ws);
				const aPast = mapChanges(a, w, 'past');
				const wPast = mapChanges(w, a, 'changes');

				expect(malformed(apply(doc, w), aPast)).toBeNull();
				expect(malformed(apply(doc, a), wPast)).toBeNull();
				expect(apply(apply(doc, a), wPast)).toBe(apply(apply(doc, w), aPast));
				expect([inserted(aPast), inserted(wPast)]).toEqual([inserted(a), inserted(w)]);
			}),
			PARAMS
		);
	});

	it('undoes a write with its inverse', () => {
		fc.assert(
			fc.property(text(10), spec, (doc, as) => {
				const a = writeOn(doc, as);
				const undo = invertChanges(a, doc);

				expect(malformed(apply(doc, a), undo)).toBeNull();
				expect(apply(apply(doc, a), undo)).toBe(doc);
			}),
			PARAMS
		);
	});

	it('composes two writes into one that gives the same bytes', () => {
		fc.assert(
			fc.property(text(10), spec, spec, (doc, as, bs) => {
				const a = writeOn(doc, as);
				const b = writeOn(apply(doc, a), bs);
				const both = composeChanges(a, b);

				expect(malformed(doc, both)).toBeNull();
				expect(apply(doc, both)).toBe(apply(apply(doc, a), b));
			}),
			PARAMS
		);
	});

	it('maps a position where an insert at it lands, but before a run replaced from or around it', () => {
		fc.assert(
			fc.property(text(10), spec, (doc, ws) => {
				const w = writeOn(doc, ws);
				const textStart = (run: ByteChange) =>
					apply(doc.slice(0, run.from), w.slice(0, w.indexOf(run))).length;
				for (const p of stopsOf(doc)) {
					const point = [{ from: p, to: p, insert: '·' }];
					for (const [assoc, remote] of [
						[1, 'past'],
						[-1, 'changes']
					] as const) {
						const run = w.find(
							(c) => c.to > c.from && (assoc > 0 ? c.from === p : c.from < p && p < c.to)
						);
						const at = mapPos(p, w, assoc);
						if (run) expect(at).toBe(textStart(run));
						else expect(at).toBe(mapChanges(point, w, remote)[0].from);
					}
				}
			}),
			PARAMS
		);
	});
});
