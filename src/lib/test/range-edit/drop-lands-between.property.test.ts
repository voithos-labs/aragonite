// @vitest-environment jsdom
// A moving drop lands its text between the same two characters as the drop point: over drawn
// documents of unique words (setext titles, quotes, items, numbered lists, fences, callouts, alerts),
// a range from one text position to another and a drop point inside or at an edge of a word the
// range leaves, the drop gives what the cut, then a paste of its text and own entry at that same
// place in the word, gives. The word is found in the cut's bytes by its letters, never by a mapped
// offset.
// Miss-analysis: the L6 law mapped a drop point only through bytes the cut left unchanged and
// skipped every other, so a drop into lines whose markers or numbers the cut rewrote was never read.

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { editRange, type Gesture } from '#lib/range-edit/edit-range.js';
import type { Mode } from '#lib/range-edit/host.js';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { checkHost } from './test-host';

const SEED = freshOrFixedSeed(20261128);
const DOCUMENTS = 120;
const DROPS = 4;

type Shape =
	| 'para'
	| 'heading'
	| 'setext'
	| 'quote'
	| 'nested quote'
	| 'items'
	| 'numbered'
	| 'fence'
	| 'note'
	| 'alert';
const SHAPES: Shape[] = [
	'para',
	'heading',
	'setext',
	'quote',
	'nested quote',
	'items',
	'numbered',
	'fence',
	'note',
	'alert'
];

/** A document of `shapes`, each word written once, with the words' byte spans. */
function documentOf(shapes: { shape: Shape; lines: number; start: number }[]) {
	let n = 0;
	const word = () => `w${(n++).toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[+d])}k`;
	const words = (count: number) => Array.from({ length: count }, word).join(' ');
	const lines = (count: number) => Array.from({ length: count }, () => words(2));
	const blocks = shapes.map(({ shape, lines: count, start }) => {
		const body = lines(count);
		switch (shape) {
			case 'para':
				return body.join('\n');
			case 'heading':
				return `# ${words(2)}`;
			case 'setext':
				return `${words(2)}
===`;
			case 'quote':
				return body.map((l) => `> ${l}`).join('\n');
			case 'nested quote':
				return [`> ${words(2)}`, '>', ...body.map((l) => `> > ${l}`)].join('\n');
			case 'items':
				return body.map((l) => `- ${l}`).join('\n');
			case 'numbered':
				return body.map((l, i) => `${start + i}. ${l}`).join('\n');
			case 'fence':
				return ['```', ...body, '```'].join('\n');
			case 'note':
				return [':::note', ...body, ':::'].join('\n');
			case 'alert':
				return ['> [!NOTE]', ...body.map((l) => `> ${l}`)].join('\n');
		}
	});
	const source = blocks.join('\n\n') + '\n';
	const spans = [...source.matchAll(/\bw[a-z]+k\b/g)].map((m) => ({ text: m[0], at: m.index! }));
	return { source, spans };
}

const arbDocument = fc.array(
	fc.record({
		shape: fc.constantFrom(...SHAPES),
		lines: fc.integer({ min: 1, max: 3 }),
		start: fc.constantFrom(1, 8, 98)
	}),
	{ minLength: 2, maxLength: 6 }
);

describe('a moving drop lands between the same two characters', () => {
	it(`over ${DOCUMENTS} drawn documents, seed ${SEED}`, { timeout: 120_000 }, () => {
		const host = checkHost();
		const drawn = fc.sample(
			fc.tuple(arbDocument, fc.array(fc.nat(), { minLength: DROPS * 3, maxLength: DROPS * 3 })),
			{ numRuns: DOCUMENTS, seed: SEED }
		);
		const fails: string[] = [];
		let compared = 0;
		for (const [shapes, picks] of drawn) {
			const { source, spans } = documentOf(shapes);
			const layout = host.layout(host.read(source));
			const texts = Array.from({ length: source.length + 1 }, (_, b) => b).filter(
				(b) => layout.pointAt(b) !== null
			);
			for (const mode of ['source', 'live'] as Mode[]) {
				for (let i = 0; i < DROPS; i++) {
					const [a, b, c] = picks.slice(i * 3, i * 3 + 3);
					const ends = [texts[a % texts.length], texts[b % texts.length]].sort((x, y) => x - y);
					const range = { from: ends[0], to: ends[1] };
					const outside = spans.filter((s) => s.at + s.text.length < range.from || s.at > range.to);
					if (range.from === range.to || outside.length === 0) continue;
					const target = outside[c % outside.length];
					// A word's two edges too: there one neighbour is a letter, the other a space or a line end.
					const inside = c % (target.text.length + 1);
					const drop = target.at + inside;
					const call = (src: string, from: number, to: number, gesture: Gesture) =>
						editRange(src, { from, to }, gesture, mode, host);
					const cut = call(source, range.from, range.to, 'cut');
					const found = cut.source.indexOf(target.text);
					if (found < 0 || cut.source.indexOf(target.text, found + 1) >= 0) continue;
					const at = found + inside;
					const carried: Gesture = {
						paste: cut.clipboard ?? '',
						plain: false,
						own: cut.own,
						holds: 'text'
					};
					const twin = call(cut.source, at, at, carried);
					const moved = call(source, range.from, range.to, { drop, copy: false, holds: 'text' });
					compared++;
					if (moved.source !== twin.source)
						fails.push(
							`${mode} ${JSON.stringify(source)} [${range.from}, ${range.to}) drop ${drop}: ` +
								`${JSON.stringify(moved.source)}, the cut then a paste inside ${target.text} ` +
								`${JSON.stringify(twin.source)}`
						);
				}
			}
		}
		expect(fails.slice(0, 8).join('\n') + (fails.length ? `\n(${fails.length} in all)` : '')).toBe(
			''
		);
		// Not vacuous: drops were compared.
		expect(compared).toBeGreaterThan(DOCUMENTS);
	});
});
