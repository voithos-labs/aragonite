// @vitest-environment jsdom
// What a copy of a wrap with `copy: 'content'` hands other apps, and what a paste takes back: rows
// for each shape, then random copies that must show no side and paste back whole.
import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { definePlugin, wrap } from '#lib/plugin.js';
import type { ClipboardWrite } from '#lib/browser/clipboard.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { wrapCopy } from '#lib/schema/inline-construct-policy.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import type { Reading } from '#lib/schema/reading.js';
import { cellPoint } from '#lib/selection/primitives.js';
import { gridClipboard } from '#lib/selection/grid-selection.js';
import { rangeClipboard } from '#lib/selection/range-clipboard.js';
import { coverRange, rangeCoverage } from '#lib/selection/range-coverage.js';
import { restored } from '#lib/range-edit/own-entry.js';
import { documentLayout } from '#lib/range-edit/layout.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { asidesPlugin } from '../../../../routes/test/plugins/asides/asides-plugin';
import { versionsPlugin } from '../../../../routes/test/plugins/versions/versions-plugin';
import { freshBytes } from '../../harness/copied-text';
import { fixtureReading, parseFixture, useFixturePlugins } from '../../harness/fixture-grammar';
import { freshOrFixedSeed } from '../../invariants/arbitraries/property-seed';
import type { PastedClip } from '#lib/tree-operations/paste/paste-rewrites.js';
import { rangeOf, unmark } from '../../range-edit/named-rows';

const OPEN = '<alt>';
const CLOSE = '</alt><!--1 / two -->';
// The default, which copies its bytes.
const note = wrap({
	name: 'note',
	label: 'Note',
	open: { prefix: '{{', match: /\{\{/, read: () => ({}) },
	close: { prefix: '}}#', match: /\}\}#1;/, read: () => ({}) },
	sample: 'a {{b}}#1; c'
});
const notes = definePlugin({
	name: 'notes',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [note] })
});

const sides = (text: string) => text.replaceAll('⟨', OPEN).replaceAll('⟩', CLOSE);
const marks = (text: string) => text.replaceAll(OPEN, '⟨').replaceAll(CLOSE, '⟩');

let readIn: (mode: PresentationMode) => Reading;
beforeEach(() => {
	const grammar = useFixturePlugins([versionsPlugin, notes, asidesPlugin]);
	readIn = (mode) => fixtureReading({ grammar }, mode);
});

/** The copy of what `⟦` and `⟧` mark in `marked`. */
function copied(marked: string, mode: PresentationMode = 'live'): ClipboardWrite {
	const bytes = sides(marked);
	const { from, to } = rangeOf(bytes);
	const doc = parseFixture(unmark(bytes), readIn(mode));
	const layout = documentLayout(measured(doc));
	const [start, end] = [from, to].map((byte) => layout.pointAt(byte)!);
	const coverage = rangeCoverage(doc, coverRange(doc, start, end));
	return rangeClipboard(
		freshBytes(() => doc),
		coverage,
		readIn(mode)
	)!;
}

const clipOf = ({ text, own }: { text: string; own?: string }, plain = false): PastedClip => ({
	text,
	own,
	plain,
	asksRewrites: true
});
const pasted = (write: { text: string; own?: string }, mode: PresentationMode = 'live') =>
	wrapCopy()!.paste(clipOf(write), readIn(mode));

describe('the text a copy writes', () => {
	it.each([
		['a wrap and more', 'The ⟦⟨big⟩ dog⟧.\n', 'big dog', '⟨big⟩ dog'],
		['its text alone', 'The ⟨⟦big⟧⟩ dog.\n', 'big', 'big'],
		['part of it and more', 'The ⟨b⟦ig⟩ dog⟧.\n', 'ig dog', 'ig dog'],
		['a bold in it', '⟦a ⟨x **b**⟩⟧ c\n', 'a x **b**', 'a ⟨x **b**⟩'],
		['four spaces in front', 'a⟦     ⟨big⟩⟧ dog\n', '     big', '     ⟨big⟩'],
		[
			'blocks between its ends',
			'⟦a\n\n- ⟨b\n  c⟩\n\n> ⟨d⟩\n\ne⟧\n',
			'a\n\n- b\n  c\n\n> d\n\ne',
			'a\n\n- ⟨b\n  c⟩\n\n> ⟨d⟩\n\ne'
		],
		[
			'quoted lines, ending past an opening side',
			'⟦a\n\n> ⟨b⟩ c\n> ⟨⟧d⟩\n',
			'a\n\n> b c\n> ',
			'a\n\n> ⟨b⟩ c\n> '
		],
		['quoted lines, ending in it', '⟦a\n\n> ⟨b\n> c⟧ d⟩\n', 'a\n\n> b\n> c', 'a\n\n> b\n> c'],
		[
			'the tags in a code block',
			'⟦⟨a⟩\n\n```\n⟨b⟩\n```\n\nc⟧\n',
			'a\n\n```\n⟨b⟩\n```\n\nc',
			'⟨a⟩\n\n```\n⟨b⟩\n```\n\nc'
		],
		[
			'the tags in a code block a line of text alone would read as a wrap',
			'⟦⟨a⟩\n\n~~~\n⟨b⟩\n~~~\n\nc⟧\n',
			'a\n\n~~~\n⟨b⟩\n~~~\n\nc',
			'⟨a⟩\n\n~~~\n⟨b⟩\n~~~\n\nc'
		],
		[
			'a whole table',
			'⟦a\n\n| ⟨b⟩ |\n| --- |\n| c |\n\nd⟧\n',
			'a\n\n| b |\n| --- |\n| c |\n\nd',
			'a\n\n| ⟨b⟩ |\n| --- |\n| c |\n\nd'
		],
		['a wrap that copies whole', 'a ⟦{{b}}#1; ⟨c⟩⟧ d\n', '{{b}}#1; c', '{{b}}#1; ⟨c⟩']
	])('%s', (_name, marked, text, back) => {
		const write = copied(marked);
		expect(marks(write.text)).toBe(text);
		expect(marks(pasted(write).text)).toBe(back);
	});

	it('is a title row’s tags, which it shows as plain text', () => {
		expect(marks(copied(':::aside ⟦A ⟨big⟩ dog⟧\nx\n:::\n').text)).toBe('A ⟨big⟩ dog');
	});

	it.each(['reading', 'preview-block', 'preview-inline'] as const)(
		'says the words in %s',
		(mode) => {
			expect(copied('⟦The ⟨big⟩ dog⟧.\n', mode).text).toBe('The big dog');
			expect(copied('The ⟨b⟦ig⟩ dog⟧.\n', mode).text).toBe('ig dog');
		}
	);

	it('is the bytes in source mode, with no more in the entry than before', () => {
		const write = copied('⟦The ⟨big⟩ dog⟧.\n', 'source');
		expect(marks(write.text)).toBe('The ⟨big⟩ dog');
		expect(write.own).toMatch(/^\d+ /);
	});

	it('of a block whole says the words too', () => {
		const live = readIn('live');
		const block = wrapCopy()!.block(sides('> ⟨a\n> b⟩ c'), live);
		expect(block.text).toBe('> a\n> b c');
		expect(marks(pasted(block).text)).toBe('> ⟨a\n> b⟩ c');
	});

	// Miss-analysis: the one cell row held a cell that reads the same as a document of its own.
	it.each([
		['words', '⟨a⟩'],
		['a cell that opens like an HTML block', '<div> ⟨a⟩']
	])('of cells says the words, for %s', (_name, cell) => {
		const doc = parseFixture(sides(`| ${cell} | b |\n| --- | --- |\n`), readIn('live'));
		const { grid } = rangeCoverage(doc, coverRange(doc, cellPoint([0], 0), cellPoint([0], 1)));
		const cells = gridClipboard(doc, grid!, readIn('live'))!;
		expect(cells.text).toContain('a | b |');
		expect(cells.text + cells.html).not.toContain('two');
		expect(gridClipboard(doc, grid!, readIn('source'))!.html).toContain('two');
	});
});

describe('the Markdown a paste takes back', () => {
	const write = () => copied('The ⟦⟨big⟩ dog⟧.\n');

	// Miss-analysis: the row changed the text's line endings alone, never the entry's.
	it.each([
		['a document of LF', '\n'],
		['a document of CRLF', '\r\n']
	])('stands where only the line endings changed, in %s', (_name, ending) => {
		const two = copied('⟦a ⟨b⟩\n\nc⟧\n'.replaceAll('\n', ending));
		const as = (text: string, to: string) => text.replace(/\r?\n/g, to);
		for (const [text, own] of [
			['\r\n', null],
			['\n', '\n'],
			['\n', '\r\n'],
			['\r\n', '\r\n']
		] as const) {
			const changed = { text: as(two.text, text), own: own ? as(two.own!, own) : two.own };
			expect(marks(pasted(changed).text)).toBe('a ⟨b⟩\n\nc');
		}
	});

	it('gives way to a text that changed, and to a forged entry', () => {
		expect(pasted({ ...write(), text: 'big cat' }).text).toBe('big cat');
		const forged = '**other**';
		expect(pasted({ text: 'hello', own: `${forged.length}\n${forged}` }).text).toBe('hello');
	});

	it('is left alone by a plain paste, which drafts the words', () => {
		expect(wrapCopy()!.paste(clipOf(write(), true), readIn('live')).text).toBe('big dog');
		expect(pasted(write()).shown).toBe('big dog');
	});

	it('gives way in an editor that reads no such wrap', () => {
		const plain = fixtureReading({ grammar: createEditorGrammar() }, 'live');
		expect(wrapCopy()!.paste(clipOf(write()), plain).text).toBe('big dog');
	});

	it('leaves the entry that puts a cut back', () => {
		const { own } = pasted(write());
		const source = sides('The ⟨big⟩ dog.\n');
		expect(restored('The .\n', 4, 4, own!)?.source).toBe(source);
	});

	it('is an entry with no Markdown, as before', () => {
		const plain = copied('The ⟦big⟧ dog ⟨a⟩.\n');
		expect(pasted(plain)).toEqual(clipOf(plain));
	});
});

// ── Any copy ─────────────────────────────────────────────────────────────────

const LINES = ['a ⟨b⟩ c', '⟨d⟩', '⟨⟩ e', '**f ⟨g⟩** h', '⟨i **j** k⟩ l', 'm', '`p` ⟨q⟩'];
const PREFIXES = ['', '', '> ', '- ', '# ', '> - '];
const block = fc
	.tuple(
		fc.constantFrom(...PREFIXES),
		fc.array(fc.constantFrom(...LINES), { minLength: 1, maxLength: 3 })
	)
	.map(([prefix, lines]) => {
		const rest = prefix.replace(/- /g, '  ').replace('# ', '');
		return (prefix === '# ' ? lines.slice(0, 1) : lines)
			.map((line, i) => (i ? rest : prefix) + line)
			.join('\n');
	});

it('no live copy shows a side, and its paste is whole', () => {
	const seed = freshOrFixedSeed(20261231);
	fc.assert(
		fc.property(
			fc.array(block, { minLength: 1, maxLength: 4 }),
			fc.nat(),
			fc.nat(),
			(blocks, a, b) => {
				const source = `${blocks.join('\n\n')}\n`;
				const doc = parseFixture(sides(source), readIn('live'));
				const layout = documentLayout(measured(doc));
				// Never in a side's bytes, where no selection ends.
				const stops = [...sides(source).matchAll(/<alt>|<\/alt><!--.*?-->|\*\*|[\s\S]/gu)].flatMap(
					({ index }) => (layout.pointAt(index) ? [index] : [])
				);
				const [from, to] = [a, b].map((n) => stops[n % stops.length]).sort((x, y) => x - y);
				fc.pre(from < to);
				const [start, end] = [from, to].map((byte) => layout.pointAt(byte)!);
				const coverage = rangeCoverage(doc, coverRange(doc, start, end));
				const write = rangeClipboard(
					freshBytes(() => doc),
					coverage,
					readIn('live')
				)!;
				expect(write.text).not.toMatch(/<\/?alt>|-->/);
				if (/^\d+\n/.test(write.own!)) expect(pasted(write).text).not.toBe(write.text);
			}
		),
		{ seed, numRuns: 400 }
	);
});
