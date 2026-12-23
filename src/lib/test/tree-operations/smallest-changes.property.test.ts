// G1.346: over random lines (ordered, bullet, quoted and plain; LF and CRLF; astral characters) and
// random edits, renumbered or not, a write cut to its smallest changes gives the same text, each
// change is its own trim, no edge splits a pair, and a renumbered line changes only in its digits.
// A write that hands over its own changes keeps the same laws for them and what it wrote after.
import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
	changedBytes,
	changesBetween,
	smallestChanges,
	trimmedChange,
	writeChanges
} from '#lib/tree-operations/byte-changes.js';
import type { Change } from '#lib/core/change.js';
import { lineKey } from '#lib/schema/line-keys.js';
import { registerBuiltInDescriptors } from '#lib/schema/built-in-descriptors.js';
import { splitsLineEndingPair } from '#lib/core/line-ending-pairs.js';
import { splitsSurrogatePair } from '#lib/core/lines.js';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';

const PARAMS = { numRuns: 1000, seed: freshOrFixedSeed(20261216) } as const;

const token = fc.constantFrom('a', 'b', ' ', '*', '😀', '😃', 'é', '\r');
const words = fc.array(token, { maxLength: 4 }).map((t) => t.join(''));
const marker = fc.constantFrom('1. ', '9. ', '10) ', '- ', '> ', '> 2. ', '   3. ', '- 4. ', '');
const ending = fc.constantFrom('\n', '\r\n');
const line = fc.tuple(marker, words, ending).map((parts) => parts.join(''));
const lines = (max: number) => fc.array(line, { maxLength: max });
// Near twins of the bytes beside an edit: half a CRLF, a line ending, a format chord's markers.
const written = fc.oneof(words, fc.constantFrom('\r', '\n', '\r\n', '**', '😀'));

const apply = (doc: string, changes: readonly Change[]) =>
	changedBytes(doc, 0, doc.length, changes);
const splits = (doc: string, at: number) =>
	splitsLineEndingPair(doc, at) || splitsSurrogatePair(doc, at);

/** Every ordered marker numbered from 1 down the text, as a renumber after an edit writes them. */
function renumbered(text: string): string {
	let n = 0;
	return text.replace(/^(\W*)\d{1,9}(?=[.)])/gm, (_, lead) => `${lead}${++n}`);
}

/** `after` as a change to `before` over whole lines, as a write hands its blocks over. */
function wholeLines(before: string, after: string): Change {
	const [cut] = changesBetween(before, after);
	if (!cut) return { from: 0, to: 0, insert: '' };
	const from = cut.from && before.lastIndexOf('\n', cut.from - 1) + 1;
	const to = before.indexOf('\n', cut.to) + 1 || before.length;
	const grown = after.length - before.length;
	return { from, to, insert: after.slice(from, to + grown) };
}

/** Why `changes` aren't `after`'s smallest changes to `before`, or null. */
function broken(before: string, after: string, changes: readonly Change[]): string | null {
	if (apply(before, changes) !== after) return 'gives other bytes';
	let reached = 0;
	let grown = 0;
	for (const c of changes) {
		if (c.from < reached || c.to < c.from) return `out of order at ${c.from}`;
		if (c.from === c.to && !c.insert) return `empty at ${c.from}`;
		const [own] = trimmedChange(before, c, null);
		if (own?.from !== c.from || own.to !== c.to || own.insert !== c.insert)
			return `not its own trim at ${c.from}`;
		const at = c.from + grown;
		if (splits(before, c.from) || splits(before, c.to)) return `splits a pair at ${c.from}`;
		if (splits(after, at) || splits(after, at + c.insert.length)) return `splits at ${at}`;
		grown += c.insert.length - (c.to - c.from);
		reached = c.to;
	}
	return null;
}

const nonDigits = (text: string) => text.replace(/\d/g, '').length;

beforeAll(registerBuiltInDescriptors);

describe('G1.346 a write cut to its smallest changes', () => {
	it('gives its text, each change its own trim, splitting no pair', () => {
		fc.assert(
			fc.property(
				lines(8),
				fc.nat(),
				fc.nat({ max: 3 }),
				written,
				fc.boolean(),
				fc.boolean(),
				(doc, at, len, insert, renumber, whole) => {
					const before = doc.join('');
					const stops = [...Array(before.length + 1).keys()].filter((i) => !splits(before, i));
					const from = stops[at % stops.length];
					const to = stops[Math.min(stops.indexOf(from) + len, stops.length - 1)];
					let after = before.slice(0, from) + insert + before.slice(to);
					if (renumber) after = renumbered(after);
					const change = whole
						? wholeLines(before, after)
						: { from: 0, to: before.length, insert: after };

					expect(broken(before, after, smallestChanges(before, change, null, lineKey))).toBeNull();
				}
			),
			PARAMS
		);
	});

	it("gives a write's text from its own changes and the renumber after them, each its own trim", () => {
		fc.assert(
			fc.property(lines(8), fc.nat(), fc.nat({ max: 3 }), written, (doc, at, len, insert) => {
				const before = renumbered(doc.join(''));
				const stops = [...Array(before.length + 1).keys()].filter((i) => !splits(before, i));
				const from = stops[at % stops.length];
				const to = stops[Math.min(stops.indexOf(from) + len, stops.length - 1)];
				const own = { from, to, insert };
				const made = apply(before, [own]);
				// A write's own changes split no pair of the text they leave.
				fc.pre(!splits(made, from) && !splits(made, from + insert.length));
				const after = renumbered(made);

				expect(broken(before, after, writeChanges(before, after, [own], null, lineKey))).toBeNull();
			}),
			PARAMS
		);
	});

	it('changes a renumbered line only in its digits', () => {
		fc.assert(
			fc.property(lines(8), line, fc.nat(), fc.boolean(), (doc, written, at, adds) => {
				const k = at % (doc.length + 1);
				const moved = adds ? written : (doc[k] ?? '');
				const others = adds ? doc : doc.filter((_, i) => i !== k);
				const before = renumbered(doc.join(''));
				const after = renumbered(
					adds ? [...others.slice(0, k), written, ...others.slice(k)].join('') : others.join('')
				);
				const change = { from: 0, to: before.length, insert: after };
				const changes = smallestChanges(before, change, null, lineKey);
				const covered = changes.reduce(
					(n, c) => n + nonDigits(before.slice(c.from, c.to)) + nonDigits(c.insert),
					0
				);

				expect(broken(before, after, changes)).toBeNull();
				expect(covered).toBeLessThanOrEqual(nonDigits(moved));
			}),
			PARAMS
		);
	});
});
