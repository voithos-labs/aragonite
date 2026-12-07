// @vitest-environment jsdom
// Miss-analysis: every byte renumber row was a list counting up by one, where stepping by one
// writes the bytes the author wrote, and no row ended a removal inside an item from above the list.
// The renumber rule over the range-edit core's routes: removal, cut and paste number on from the
// edit, keeping the step of the list's first two numbers.
import { describe, it, expect } from 'vitest';
import { editRange, type Gesture } from '#lib/range-edit/edit-range.js';
import {
	SPELLINGS,
	expectedMarkers,
	topMarkers
} from '../editor-actions/ordered-renumber-spellings';
import { checkHost } from './test-host';

const listOf = (markers: string[]) =>
	['aa', 'bb', 'cc', 'dd'].map((t, i) => `${markers[i]} ${t}`).join('\n') + '\n';

/** The byte where `text` ends in `source`. */
const after = (source: string, text: string) => source.indexOf(text) + text.length;

const paste = (text: string): Gesture => ({ paste: text, plain: false, holds: 'text' });

const ROWS: {
	gesture: string;
	from: number;
	items: number;
	range: (source: string) => { from: number; to: number };
	run: Gesture;
}[] = [
	{
		gesture: 'Delete over b whole',
		from: 1,
		items: 3,
		range: (s) => ({ from: after(s, 'aa'), to: after(s, 'bb') }),
		run: 'delete'
	},
	{
		gesture: 'cut over b whole',
		from: 1,
		items: 3,
		range: (s) => ({ from: after(s, 'aa'), to: after(s, 'bb') }),
		run: 'cut'
	},
	{
		gesture: 'Delete from a into b',
		from: 1,
		items: 3,
		range: (s) => ({ from: after(s, 'aa'), to: s.indexOf('bb') }),
		run: 'delete'
	},
	{
		gesture: 'pasting two items at the end of b',
		from: 2,
		items: 5,
		range: (s) => ({ from: after(s, 'bb'), to: after(s, 'bb') }),
		run: paste('1. x\n2. y')
	},
	{
		gesture: 'pasting a line and its ending at the end of b, as Enter there',
		from: 2,
		items: 5,
		range: (s) => ({ from: after(s, 'bb'), to: after(s, 'bb') }),
		run: paste('x\n')
	},
	// At the end of a the edit reaches the list's second item, so only a read before it holds.
	{
		gesture: 'pasting two items at the end of a',
		from: 1,
		items: 5,
		range: (s) => ({ from: after(s, 'aa'), to: after(s, 'aa') }),
		run: paste('1. x\n2. y')
	},
	{
		gesture: 'pasting two items and their ending at the end of a',
		from: 1,
		items: 6,
		range: (s) => ({ from: after(s, 'aa'), to: after(s, 'aa') }),
		run: paste('1. x\n2. y\n')
	},
	{
		gesture: 'pasting a line and its ending at the end of a',
		from: 1,
		items: 5,
		range: (s) => ({ from: after(s, 'aa'), to: after(s, 'aa') }),
		run: paste('x\n')
	}
];

// Miss-analysis: every row was one tight list, so a renumber that stopped at its own list node
// wrote the author's bytes; a blank line between items makes one list node per run.
/** The four items as one tight list, with a blank line between each, or between b and c. */
const SHAPES: Record<string, (markers: string[]) => string> = {
	tight: listOf,
	loose: (markers) => ['aa', 'bb', 'cc', 'dd'].map((t, i) => `${markers[i]} ${t}\n`).join('\n'),
	'two runs': (markers) => listOf(markers).replace(/(bb\n)/, '$1\n')
};

describe('a range edit numbers on as the author wrote', () => {
	for (const row of ROWS) {
		for (const [shape, write] of Object.entries(SHAPES)) {
			describe(`${row.gesture}, ${shape}`, () => {
				it.each(SPELLINGS)('%s', (spelling) => {
					const markers = spelling.split(' ');
					const source = write(markers);
					const out = editRange(source, row.range(source), row.run, 'source', checkHost());
					expect(topMarkers(out.source)).toEqual(expectedMarkers(markers, row.from, row.items));
				});
			});
		}
	}
});

// Miss-analysis: the spelling rows were four top-level items with LF endings, so no CRLF, missing
// final ending, one-item, two-item, lazy or quoted nested list met a removal or a paste.
describe('the byte routes keep the rule over other list shapes', () => {
	const removeB = (s: string) => ({ from: s.search(/\r?\n[^\n]*bb/), to: after(s, 'bb') });
	const atEnd = (text: string) => (s: string) => ({ from: after(s, text), to: after(s, text) });
	it.each([
		['CRLF, b removed', '1. aa\r\n1. bb\r\n1. cc\r\n', removeB, 'delete', '1. aa\r\n1. cc\r\n'],
		[
			'CRLF, Enter pasted at b',
			'1. aa\r\n1. bb\r\n1. cc\r\n',
			atEnd('bb'),
			paste('x\n'),
			'1. aa\r\n1. bbx\r\n1. \r\n1. cc\r\n'
		],
		['no final ending, b removed', '1. aa\n1. bb\n1. cc', removeB, 'cut', '1. aa\n1. cc'],
		[
			'no final ending, Enter pasted at the last item',
			'1. aa\n1. bb',
			atEnd('bb'),
			paste('x\n'),
			'1. aa\n1. bbx\n1. \n'
		],
		['one item, Enter pasted', '3. aa\n', atEnd('aa'), paste('x\n'), '3. aax\n4. \n'],
		[
			'1. 1., Enter pasted at a',
			'1. aa\n1. bb\n',
			atEnd('aa'),
			paste('x\n'),
			'1. aax\n1. \n1. bb\n'
		],
		[
			'lazy line above, b removed',
			'1. aa\nlazy\n1. bb\n1. cc\n',
			removeB,
			'delete',
			'1. aa\nlazy\n1. cc\n'
		],
		[
			'quoted nested, b removed',
			'> - top\n>   1. aa\n>   1. bb\n>   1. cc\n',
			removeB,
			'delete',
			'> - top\n>   1. aa\n>   1. cc\n'
		],
		[
			'quoted nested, Enter pasted at b',
			'> - top\n>   1. aa\n>   1. bb\n>   1. cc\n',
			atEnd('bb'),
			paste('x\n'),
			'> - top\n>   1. aa\n>   1. bbx\n>   1. \n>   1. cc\n'
		],
		// Miss-analysis: the loose rows pasted one ending, Enter; two are Enter twice, and the second
		// exit's route carried no later run on.
		[
			'loose, two endings pasted at a: Enter, then the exit',
			'1. aa\n\n2. bb\n\n3. cc\n',
			atEnd('aa'),
			paste('x\n\n'),
			'1. aax\n\n\n2. bb\n\n3. cc\n'
		],
		[
			'two runs, two endings pasted at a',
			'1. aa\n2. zz\n\n3. bb\n\n4. cc\n',
			atEnd('aa'),
			paste('x\n\n'),
			'1. aax\n\n\n2. zz\n\n3. bb\n\n4. cc\n'
		]
	] as const)('%s', (_name, source, range, gesture, out) => {
		expect(editRange(source, range(source), gesture as Gesture, 'source', checkHost()).source).toBe(
			out
		);
	});
});

// The item holding the removal's end survives as the list's first item, so it takes the start.
describe('a removal from above a list into an item', () => {
	it.each([
		['9. a\n10. bbb\n11. c\n', '9. bb\n10. c\n'],
		['1. a\n1. bbb\n1. c\n', '1. bb\n1. c\n']
	])('%j', (list, rest) => {
		const source = '```\ncode\n```\n\n' + list;
		const out = editRange(
			source,
			{ from: after(source, 'co'), to: after(source, 'b') },
			'delete',
			'source',
			checkHost()
		);
		expect(out.source.slice(out.source.indexOf('\n', out.source.indexOf('```', 4)) + 1)).toContain(
			rest
		);
	});
});

// Miss-analysis: every held row had nothing of its list above the range and an item after the held
// one, so a held item under a kept item, or ending its list, never took its number.
describe('an item the removal ends inside numbers on wherever it sits', () => {
	it.each([
		{
			name: 'under an item the range starts in',
			source: '1. a\n\n   ```\n   code\n   ```\n2. b\n3. ccc\n4. d\n',
			rest: '   ```\n2. cc\n3. d\n'
		},
		{
			name: 'as the last item of its list',
			source: '```\ncode\n```\n\n9. a\n10. bbb\n',
			rest: '```\n9. bb\n'
		},
		{
			name: 'in a quote, its marker read past the quote’s',
			source: '> ```\n> code\n> ```\n>\n> 9. a\n> 10. bbb\n',
			rest: '> ```\n> 9. bb\n'
		}
	])('$name', ({ source, rest }) => {
		const range = { from: after(source, 'co'), to: source.search(/b{3}|c{3}/) + 1 };
		const out = editRange(source, range, 'delete', 'source', checkHost()).source;
		expect(out.slice(-rest.length)).toBe(rest);
	});
});

// The marker on the line the tail joins is the start line's own, so the item left leading the
// list takes the start.
describe('a removal whose tail joins a line holding its own marker', () => {
	it.each([
		{
			name: 'from an item into its sublist',
			source: '1. outer\n   1. xx\n   2. yy\n',
			range: (s: string) => ({ from: after(s, 'ou'), to: after(s, '1. x') }),
			out: '1. oux\n   1. yy\n'
		},
		{
			name: 'from one list into the next',
			source: '1. only\n\n1) cc\n2) dd\n',
			range: (s: string) => ({ from: after(s, 'on'), to: after(s, '1) c') }),
			out: '1. onc\n\n1) dd\n'
		},
		{
			name: 'from a paragraph into an item’s later line',
			source: 'pp\n\n1. a\n2. bb\n\n   more\n3. c\n',
			range: (s: string) => ({ from: after(s, 'p'), to: after(s, 'mo') }),
			out: null
		}
	])('$name', ({ source, range, out }) => {
		const got = editRange(source, range(source), 'delete', 'source', checkHost()).source;
		if (out) expect(got).toBe(out);
		else expect(topMarkers(got)[0]).toBe('1.');
	});
});

// Miss-analysis: no row put an ordered list in an alert, a box, a footnote or under a tab its item
// spends part of, nor widened a number there, so a renumber placing an item's digits wrong passed.
describe('the byte routes number on in every container', () => {
	const at = (point: (s: string) => number) => (s: string) => ({ from: point(s), to: point(s) });
	const endOf = (text: string) => at((s) => after(s, text));
	const ROUTES = {
		'Enter pasted': [endOf('aa'), paste('x\n')],
		'Enter pasted at b': [endOf('bb'), paste('x\n')],
		'Enter pasted at the head': [at((s) => s.indexOf('aa')), paste('x\n')],
		'Enter typed mid-item': [endOf('a'), { text: '\n' }],
		'Enter typed': [endOf('aa'), { text: '\n' }],
		'a bullet list split in': [endOf('b'), paste('- p\n- q')],
		'a removal across two items': [
			(s: string) => ({ from: after(s, 'aa'), to: after(s, 'bb') }),
			'delete'
		]
	} as const;
	it.each([
		[
			'wide',
			'8. aa\n   more\n9. bb\n   more\n10. cc\n    more\n',
			'Enter pasted',
			'8. aax\n9. more\n10. bb\n    more\n11. cc\n    more\n'
		],
		[
			'wide',
			'8. aa\n   more\n9. bb\n   more\n10. cc\n    more\n',
			'a bullet list split in',
			'8. aa\n   more\n9. b\n- p\n- q\n10. b\n    more\n11. cc\n    more\n'
		],
		[
			'narrowed',
			'9. aa\n10. bb\n    more\n11. cc\n    more\n',
			'a removal across two items',
			'9. aa\n   more\n10. cc\n    more\n'
		],
		[
			'in a bullet item',
			'- top\n  1. aa\n  2. bb\n  3. cc\n',
			'Enter typed mid-item',
			'- top\n  1. a\n  2. a\n  3. bb\n  4. cc\n'
		],
		[
			'in a quoted bullet item',
			'> - top\n>   1. aa\n>   2. bb\n>   3. cc\n',
			'a bullet list split in',
			'> - top\n>   1. aa\n>   2. b\n>   - p\n>   - q\n>   3. b\n>   4. cc\n'
		],
		[
			'over a sublist',
			'1. aa\n   1. xa\n   2. xb\n2. bb\n3. cc\n',
			'Enter pasted',
			'1. aax\n2. \n   1. xa\n   2. xb\n3. bb\n4. cc\n'
		],
		[
			'loose, in a bullet item',
			'- top\n\n  1. aa\n\n  2. bb\n\n  3. cc\n',
			'Enter pasted',
			'- top\n\n  1. aax\n  2. \n\n  3. bb\n\n  4. cc\n'
		],
		[
			'two runs, in a bullet item',
			'- top\n  1. aa\n  2. bb\n\n  3. cc\n  4. dd\n',
			'a removal across two items',
			'- top\n  1. aa\n\n  2. cc\n  3. dd\n'
		],
		[
			'in an alert',
			'> [!NOTE]\n> 1. aa\n> 2. bb\n> 3. cc\n',
			'Enter pasted at b',
			'> [!NOTE]\n> 1. aa\n> 2. bbx\n> 3. \n> 4. cc\n'
		],
		[
			'in a box',
			':::note\n1. aa\n2. bb\n3. cc\n:::\n',
			'a bullet list split in',
			':::note\n1. aa\n2. b\n- p\n- q\n3. b\n4. cc\n:::\n'
		],
		[
			'in a footnote',
			'[^1]: top\n\n    1. aa\n    2. bb\n    3. cc\n',
			'Enter typed',
			'[^1]: top\n\n    1. aa\n    2. \n    3. bb\n    4. cc\n'
		],
		[
			'wide, in a footnote',
			'[^1]: top\n\n    9. aa\n       more\n    10. bb\n        more\n',
			'Enter pasted',
			'[^1]: top\n\n    9. aax\n    10. more\n    11. bb\n        more\n'
		],
		[
			'wide, in a quote, CRLF',
			'> 8. aa\r\n>    more\r\n> 9. bb\r\n>    more\r\n> 10. cc\r\n',
			'Enter pasted',
			'> 8. aax\r\n> 9. more\r\n> 10. bb\r\n>     more\r\n> 11. cc\r\n'
		],
		[
			'loose, in an alert, CRLF',
			'> [!TIP]\r\n> 1. aa\r\n>\r\n> 2. bb\r\n>\r\n> 3. cc\r\n',
			'Enter pasted',
			'> [!TIP]\r\n> 1. aax\r\n> 2. \r\n>\r\n> 3. bb\r\n>\r\n> 4. cc\r\n'
		],
		[
			'two runs, CRLF',
			'1. aa\r\n2. bb\r\n\r\n3. cc\r\n4. dd\r\n',
			'a bullet list split in',
			'1. aa\r\n2. b\r\n- p\r\n- q\r\n3. b\r\n\r\n4. cc\r\n5. dd\r\n'
		],
		[
			'tab-indented, in a bullet item',
			'- top\n\t1. aa\n\t2. bb\n\t3. cc\n',
			'Enter pasted',
			'- top\n\t1. aax\n\t2. \n\t3. bb\n\t4. cc\n'
		],
		[
			'tab-indented, in a bullet item',
			'- top\n\t1. aa\n\t2. bb\n\t3. cc\n',
			'Enter pasted at the head',
			'- top\n\t1. x\n\t2. aa\n\t3. bb\n\t4. cc\n'
		],
		[
			'tab-indented, in a bullet item',
			'- top\n\t1. aa\n\t2. bb\n\t3. cc\n',
			'a bullet list split in',
			'- top\n\t1. aa\n\t2. b\n\t- p\n\t- q\n\t3. b\n\t4. cc\n'
		],
		[
			'tab-indented, in a bullet item, CRLF',
			'- top\r\n\t1. aa\r\n\t2. bb\r\n\t3. cc\r\n',
			'a removal across two items',
			'- top\r\n\t1. aa\r\n\t2. cc\r\n'
		],
		[
			'wide, tab-indented, in a bullet item',
			'- top\n\n\t9. aa\n\t   more\n\t10. bb\n\t    more\n\t11. cc\n',
			'Enter pasted',
			'- top\n\n\t9. aax\n\t10. more\n\t11. bb\n\t    more\n\t12. cc\n'
		]
	] as const)('%s, %s', (_shape, source, route, out) => {
		const [range, gesture] = ROUTES[route];
		expect(editRange(source, range(source), gesture as Gesture, 'source', checkHost()).source).toBe(
			out
		);
	});
});
