// @vitest-environment jsdom
// What a live edit over a range leaves of a wrap: rows for each rule, then random ranges over one
// or two paragraphs, where no side ever stands without the other and no hidden text goes unless the
// range took all the shown text and more.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { wrap } from '#lib/plugin.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { installOwnSyntax } from '#lib/schema/own-syntax.js';
import { makeBlockNode } from '#lib/core/nodes.js';
import { readInline } from '#lib/core/inline/scan/index.js';
import { inlineDescendants } from '#lib/core/inline/walk.js';
import { CONTENT_VISIBILITY, renderedText } from '#lib/core/inline/visibility.js';
import { toggleInlineFormat } from '#lib/core/inline/format-toggle.js';
import { editRange } from '#lib/range-edit/edit-range.js';
import { rangeHost } from '#lib/range-edit/host.js';
import { wrapRanges } from '#lib/components/blocks/wrap/wrap-ranges.js';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import { deleteSpanInLeaf, replaceDrawnRange } from '#lib/tree-operations/leaf-range.js';
import { splitHalves } from '#lib/tree-operations/node-ops.js';
import type { Reading } from '#lib/schema/reading.js';
import { versions } from '../../../../routes/test/plugins/versions/versions-plugin';
import { fixtureReading, topLevelSplit, topLevelStore } from '../../harness/fixture-grammar';
import { freshOrFixedSeed } from '../../invariants/arbitraries/property-seed';

const SEED = freshOrFixedSeed(20261229);
const OPEN = '<alt>';
const CLOSE = '</alt><!--1 / two -->';
// A second plugin's, the only kind that can stand in another's text.
const NOTE_OPEN = '{{';
const NOTE_CLOSE = '}}#1;';
const note = wrap({
	name: 'note',
	label: 'Note',
	open: { prefix: NOTE_OPEN, match: /\{\{/, read: () => ({}) },
	close: { prefix: '}}#', match: /\}\}#1;/, read: () => ({}) },
	sample: 'a {{b}}#1; c'
});
const WRITTEN = [
	['⟨', OPEN],
	['⟩', CLOSE],
	['‹', NOTE_OPEN],
	['›', NOTE_CLOSE]
] as const;
const sides = (text: string) => WRITTEN.reduce((t, [mark, side]) => t.replaceAll(mark, side), text);
const marks = (text: string) => WRITTEN.reduce((t, [mark, side]) => t.replaceAll(side, mark), text);

let live: Reading;
let release: () => void;
// Per test: the construct's row is reset with the editor environment after each.
beforeEach(() => {
	const plugin = { name: 'versions', version: '1.0.0', editor: '*' as const };
	const installed = installOwnSyntax(
		[{ name: 'versions', plugin, contribution: { inlines: [versions, note] } }],
		() => {}
	);
	release = installed.release;
	const grammar = createEditorGrammar({ inlines: () => installed.inlines });
	live = fixtureReading({ grammar }, 'live');
});
afterEach(() => release());

const paragraph = (raw: string) =>
	makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw: `${sides(raw)}\n` });

/** `[` and `]` in `text` as the range they mark, the text without them. */
function drawn(text: string) {
	const start = sides(text.slice(0, text.indexOf('['))).length;
	const end = sides(text.slice(0, text.indexOf(']')).replace('[', '')).length;
	return { raw: text.replace(/[[\]]/g, ''), range: { start, end } };
}

describe('a range over the text a wrap holds', () => {
	it.each([
		['exactly the text', 'The ⟨[big]⟩ dog', 'The ⟨|⟩ dog'],
		['exactly the text, from outside both sides', 'The [⟨big⟩] dog', 'The ⟨|⟩ dog'],
		['the text and a space after', 'The [⟨big⟩ ]dog', 'The |dog'],
		['the text and a space before', 'The[ ⟨big⟩] dog', 'The| dog'],
		['part of the text', 'The ⟨b[i]g⟩ dog', 'The ⟨b|g⟩ dog'],
		['across the closing side', 'The ⟨b[ig⟩ d]og', 'The ⟨b|⟩og'],
		['across the opening side', 'Th[e ⟨bi]g⟩ dog', 'Th|⟨g⟩ dog'],
		['two whole, touching', 'a [⟨b⟩⟨c⟩] d', 'a | d'],
		['from one into another', 'a ⟨b[b⟩ x ⟨c]c⟩ d', 'a ⟨b|⟩⟨c⟩ d'],
		['part of a bold in the text', 'a ⟨x **b[ol]d** y⟩ z', 'a ⟨x **b|d** y⟩ z'],
		['the text in a bold of its own', 'a **⟨[big]⟩** z', 'a **⟨|⟩** z'],
		['part of one in another’s text', 'a ⟨x ‹b[i]g› y⟩ z', 'a ⟨x ‹b|g› y⟩ z'],
		['across two and out of them', 'a ⟨x ‹b[ig›⟩ z] w', 'a ⟨x ‹b|›⟩ w']
	])('removes %s', (_name, before, after) => {
		const { raw, range } = drawn(before);
		const node = paragraph(raw);
		const edit = replaceDrawnRange(node, range, '', topLevelStore(node, live));
		const left = `${edit.raw.slice(0, edit.caret)}|${edit.raw.slice(edit.caret)}`;
		expect(marks(left)).toBe(`${after}\n`);
	});

	it.each([
		['exactly the text', 'The ⟨[big]⟩ dog', 'The ⟨Q|⟩ dog'],
		['more than the text', 'The [⟨big⟩ ]dog', 'The Q|dog'],
		['across the closing side', 'The ⟨b[ig⟩ d]og', 'The ⟨bQ|⟩og'],
		['across the opening side', 'Th[e ⟨bi]g⟩ dog', 'ThQ|⟨g⟩ dog'],
		['a paragraph that is all one wrap', '⟨[Whole.]⟩', '⟨Q|⟩'],
		['a paragraph that starts with one', '⟨[First⟩ words]', 'Q|']
	])('types over %s', (_name, before, after) => {
		const { raw, range } = drawn(before);
		const node = paragraph(raw);
		const edit = replaceDrawnRange(node, range, 'Q', topLevelStore(node, live));
		const left = `${edit.raw.slice(0, edit.caret)}|${edit.raw.slice(edit.caret)}`;
		expect(marks(left)).toBe(`${after}\n`);
	});

	it('goes with a paragraph that is all one wrap', () => {
		const { raw, range } = drawn('⟨[Whole.]⟩');
		const node = paragraph(raw);
		expect(replaceDrawnRange(node, range, '', topLevelStore(node, live)).raw).toBe('\n');
	});

	it.each([
		['the word', 'The ⟨[big]⟩ dog', 'The ⟨⟩ dog'],
		['the word and the space after it', 'The [⟨big⟩ ]dog', 'The ⟨⟩dog'],
		['the whole line', '[The ⟨big⟩ dog]', '⟨⟩']
	])('a word or line delete over %s keeps it', (_name, before, after) => {
		const { raw, range } = drawn(before);
		const node = paragraph(raw);
		const edit = deleteSpanInLeaf(node, range, topLevelStore(node, live));
		expect(marks(edit.raw)).toBe(`${after}\n`);
	});

	it.each([
		['mid text', 'a ⟨very| big⟩ dog', 'a ⟨very⟩', ' big dog'],
		['mid bold in the text', 'a ⟨x **ve|ry** y⟩ z', 'a ⟨x **ve**⟩', '**ry** y z'],
		['in a bold around it', 'a **⟨ve|ry⟩ b** z', 'a **⟨ve⟩**', '**ry b** z'],
		['at the start of the text', 'a ⟨|big⟩ dog', 'a ', '⟨big⟩ dog'],
		['past the opener of a bold that starts the text', 'a ⟨**|big**⟩ dog', 'a ', '⟨**big**⟩ dog'],
		['mid word in two runs round it', 'a ***⟨v|e*r*y⟩ b***', 'a ***⟨v⟩***', '***e*r*y b***'],
		['at the end of the text', 'a ⟨big|⟩ dog', 'a ⟨big⟩', ' dog'],
		['where there is no text', 'a ⟨|⟩ dog', 'a ⟨⟩', ' dog'],
		['at the end of a line that ends with it', 'a ⟨big|⟩', 'a ⟨big⟩', ''],
		['in one in another’s text', 'a ⟨x ‹ve|ry› y⟩ z', 'a ⟨x ‹ve›⟩', 'ry y z'],
		['at the start of one in another’s text', 'a ⟨x ‹|very› y⟩ z', 'a ⟨x ⟩', '‹very› y z'],
		['at the end of one in another’s text', 'a ⟨x ‹very|› y⟩ z', 'a ⟨x ‹very›⟩', ' y z']
	])('Enter %s leaves it with the first half', (_name, before, first, second) => {
		const node = paragraph(before.replace('|', ''));
		const at = sides(before.slice(0, before.indexOf('|'))).length;
		const halves = splitHalves(node, at, undefined, '\n', topLevelSplit(node, live));
		expect([marks(halves.firstRaw), marks(halves.secondRaw)]).toEqual([
			`${first}\n`,
			`${second}\n`
		]);
	});

	it.each([
		['exactly the text goes round it', 'The ⟨[big]⟩ dog', 'strong', 'The **⟨big⟩** dog'],
		['the text and more goes round it', '[The ⟨big]⟩ dog', 'strong', '**The ⟨big⟩** dog'],
		['part of the text stays in it', 'The ⟨[bi]g⟩ dog', 'strong', 'The ⟨**bi**g⟩ dog'],
		['across one end does nothing', '[The ⟨bi]g⟩ dog', 'strong', null],
		['a bold round it comes off', 'The **⟨[big]⟩** dog', 'strong', 'The ⟨big⟩ dog'],
		['code goes inside', 'The ⟨[big]⟩ dog', 'inlineCode', 'The ⟨`big`⟩ dog']
	] as const)('a format over %s', (_name, before, kind, after) => {
		const { raw, range } = drawn(before);
		const display = sides(raw);
		const content = { start: 0, end: display.length };
		const result = toggleInlineFormat({ display, content, selection: range, reading: live }, kind);
		expect(result && marks(result.newDisplay)).toBe(after);
	});
});

/** `text` with the wraps of a clipboard pasted, or dropped from a line above, at what `[` and `]` or
 *  `|` mark. */
function landed(route: 'a paste' | 'a drop', marked: string, clip: string) {
	const host = { ...rangeHost(live), transformPaste: (text: string) => text };
	const start = sides(marked.slice(0, marked.search(/[|[]/))).length;
	const close = marked.indexOf(']');
	const end = close < 0 ? start : sides(marked.slice(0, close).replace('[', '')).length;
	const text = `${sides(marked.replace(/[|[\]]/g, ''))}\n`;
	if (route === 'a paste') {
		const paste = { paste: sides(clip), plain: false, holds: 'text' as const };
		return marks(editRange(text, { from: start, to: end }, paste, 'live', host).source);
	}
	const above = `x ${sides(clip)}y\n\n`;
	const range = { from: 2, to: above.length - 3 };
	const drop = { drop: above.length + start, copy: true, holds: 'text' as const };
	return marks(editRange(above + text, range, drop, 'live', host).source.slice(above.length));
}

// Miss-analysis: every paste row brought plain words, and the marker pair's own rows let a pair
// stand anywhere, so nothing pasted a wrap where one can't.
describe('a wrap landing at another', () => {
	const ROWS = [
		['between its words', 'A ⟨hel|lo⟩ b', 'A ⟨helbig lo⟩ b'],
		['before its words', 'A ⟨|hello⟩ b', 'A ⟨big⟩ ⟨hello⟩ b'],
		['after its words', 'A ⟨hello|⟩ b', 'A ⟨hello⟩⟨big⟩  b'],
		['where it has none', 'A ⟨|⟩ b', 'A ⟨big⟩ ⟨⟩ b'],
		['of another kind', 'A ‹hel|lo› b', 'A ‹hel⟨big⟩ lo› b'],
		['in one of another kind in it', 'A ⟨h ‹el|lo›⟩ b', 'A ⟨h ‹elbig lo›⟩ b']
	] as const;
	for (const route of ['a paste', 'a drop'] as const)
		it.each(ROWS)(`by ${route}, %s`, (_name, marked, after) => {
			// The space after it takes the wrap along, where its words alone would leave it.
			expect(landed(route, marked, '⟨big⟩ ')).toBe(`${after}\n`);
		});

	it.each([
		['over its words', 'A ⟨[hello]⟩ b', '⟨big⟩', 'A ⟨big⟩ b'],
		['over part of them and on', 'A ⟨he[llo⟩ b]', '⟨big⟩', 'A ⟨hebig⟩'],
		['over its words and more', 'A [⟨hello⟩ ]b', '⟨big⟩', 'A ⟨big⟩b'],
		['before two blocks end', 'A ⟨hel|lo⟩ b', '⟨big⟩ x\n\ny ⟨z⟩', 'A ⟨helbig x⟩\n\ny ⟨z⟩lo b']
	] as const)('by a paste %s', (_name, marked, clip, after) => {
		expect(landed('a paste', marked, clip)).toBe(`${after}\n`);
	});

	it('anywhere leaves no side without its partner', () => {
		fc.assert(
			fc.property(nestedLine, line, fc.nat(), fc.nat(), (words, clip, a, b) => {
				// In a code span a side is text.
				fc.pre(!words.includes('`'));
				const text = `${sides(words)}\n`;
				const stops = stopsIn(text);
				const [from, to] = [a, b].map((n) => stops[n % stops.length]).sort((x, y) => x - y);
				const { source: left } = editRange(
					text,
					{ from, to },
					{ paste: sides(clip), plain: false, holds: 'text' },
					'live',
					{ ...rangeHost(live), transformPaste: (pasted) => pasted }
				);
				expect(opens(left), JSON.stringify(marks(left))).toBe([...wrapsIn(left)].length);
				expect(closes(left)).toBe(opens(left));
			}),
			{ seed: SEED, numRuns: 400 }
		);
	});

	// Only text that can hold a wrap is read for one; `<` starts a side, so a read of it would count.
	it('reads nothing more for a typed letter', () => {
		const node = paragraph('The ⟨big⟩ dog');
		const at = sides('The ⟨bi').length;
		const scans = (typed: string) => {
			resetPerfInstruments();
			enablePerfInstruments();
			wrapRanges.replace(node, { start: at, end: at }, typed, topLevelStore(node, live), 'beyond');
			const { inlineScanCount } = perfSnapshot();
			disablePerfInstruments();
			return inlineScanCount;
		};
		// The block's own reading is kept from the first call on.
		scans('<');
		expect(scans('<')).toBe(0);
		expect(scans('<b')).toBeGreaterThan(0);
	});
});

// ── Any range ──────────────────────────────────────────────────────────────────

const WORDS = [
	'alpha',
	'жук',
	'😀x',
	'**bold**',
	'b*c*d',
	'`c`',
	'⟨one⟩',
	'⟨a **b** c⟩',
	'⟨⟩',
	'x⟨y⟩z',
	'⟨**g**⟩',
	'⟨a ‹in› b⟩',
	'‹⟨q⟩›'
];
const line = fc
	.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 5 })
	.map((words) => words.join(' '));
// A run in the text inside two round it, whose every cut rewrites the runs before it.
const nestedLine = fc.oneof(
	line,
	line.map((words) => `***⟨c*d*e⟩ f*** ${words}`)
);
const source = fc
	.array(line, { minLength: 1, maxLength: 2 })
	.map((lines) => sides(lines.map((each) => `${each}\n`).join('\n')));

const count = (text: string, part: string) => text.split(part).length - 1;
const opens = (text: string) => count(text, OPEN) + count(text, NOTE_OPEN);
const closes = (text: string) => count(text, CLOSE) + count(text, NOTE_CLOSE);
/** Offsets a selection can hold: never within a side, a delimiter run or a pair of units. */
const stopsIn = (text: string) =>
	[...text.matchAll(/<alt>|<\/alt><!--.*?-->|\{\{|\}\}#1;|\*+|`|[\s\S]/gu)].map((m) => m.index);
const lettersOf = (text: string) => {
	const { resolver, grammar } = live;
	const inlines = readInline(text, 0, text.length, resolver, grammar);
	const shown = renderedText(inlines, text, CONTENT_VISIBILITY, { grammar });
	return shown.replace(/\s/g, '');
};
/** The wraps of `text`, each with where its text stands. */
function* wrapsIn(text: string) {
	for (const block of text.matchAll(/[^\n]+/g)) {
		const nodes = readInline(block[0], 0, block[0].length, live.resolver, live.grammar);
		for (const node of inlineDescendants(nodes))
			if (node.content) yield { at: block.index, ...node.content };
	}
}

describe('any range over wraps', () => {
	it('leaves no side without its partner, in the document or on the clipboard', () => {
		fc.assert(
			fc.property(source, fc.nat(), fc.nat(), fc.boolean(), (text, a, b, cut) => {
				const stops = stopsIn(text);
				const [from, to] = [a, b].map((n) => stops[n % stops.length]).sort((x, y) => x - y);
				fc.pre(from < to);
				const gesture = cut ? 'cut' : 'copy';
				const { source: left, clipboard = '' } = editRange(text, { from, to }, gesture, 'live', {
					...rangeHost(live),
					transformPaste: (pasted) => pasted
				});
				for (const bytes of [left, clipboard]) {
					expect(opens(bytes), JSON.stringify(bytes)).toBe([...wrapsIn(bytes)].length);
					expect(closes(bytes)).toBe(opens(bytes));
				}
				if (!cut) {
					expect(left).toBe(text);
					return;
				}
				const taken = lettersOf(text).length - lettersOf(left).length;
				expect(taken).toBe(lettersOf(clipboard).length);
				const covered = [...wrapsIn(text)].filter(
					({ at, start, end }) => from <= at + start && at + end <= to
				).length;
				expect(opens(text) - opens(left)).toBeLessThanOrEqual(covered);
			}),
			{ seed: SEED, numRuns: 400 }
		);
	});

	// Miss-analysis: Enter had rows for one run in the text or round it, none for any place in any
	// wrap, and no word held one wrap in another's text.
	it.each(['Enter', 'a paste of two blocks'])(
		'%s in one leaves it whole on the first half',
		(route) => {
			fc.assert(
				fc.property(nestedLine, fc.nat(), (words, n) => {
					const node = paragraph(words);
					const stops = stopsIn(node.raw);
					const at = stops[n % stops.length];
					const { firstRaw, secondRaw } = splitHalves(
						node,
						at,
						undefined,
						'\n',
						topLevelSplit(node, live)
					);
					const pasted = () =>
						editRange(
							node.raw,
							{ from: at, to: at },
							{ paste: 'P\n\nQ', plain: false, holds: 'text' },
							'live',
							{
								...rangeHost(live),
								transformPaste: (text) => text
							}
						).source;
					const left = route === 'Enter' ? `${firstRaw}\n${secondRaw}` : pasted();
					expect(opens(left), JSON.stringify(left)).toBe(opens(node.raw));
					expect([...wrapsIn(left)].length, JSON.stringify(left)).toBe(opens(node.raw));
				}),
				{ seed: SEED, numRuns: 300 }
			);
		}
	);

	// Miss-analysis: no word put a run round a wrap and more, so no delete rewrote bytes before it.
	it('a word or line delete keeps every one', () => {
		fc.assert(
			fc.property(nestedLine, fc.nat(), fc.nat(), (words, a, b) => {
				const node = paragraph(words);
				const stops = stopsIn(node.raw);
				const [start, end] = [a, b].map((n) => stops[n % stops.length]).sort((x, y) => x - y);
				const { raw } = deleteSpanInLeaf(node, { start, end }, topLevelStore(node, live));
				expect([opens(raw), closes(raw)]).toEqual([opens(node.raw), closes(node.raw)]);
			}),
			{ seed: SEED, numRuns: 400 }
		);
	});
});
