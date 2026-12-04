// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { checkNoStrandedBreak, strandedBreaks } from '#lib/tree-operations/stranded-breaks.js';
import { fixtureGrammar, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

const BR = '\\\n';
const LF = '\n';

// Each row: the bytes before an edit, the bytes after it, and the stranded breaks it leaves, as
// [block, offset of the backslash in that block's raw].
const ROWS: [string, string, string, [number, number][]][] = [
	['Enter on the line after a break', `ab${BR}cd\n`, `ab${BR}\ncd\n`, [[0, 2]]],
	['a typed heading opener there', `ab${BR}cd\n`, `ab${BR}# cd\n`, [[0, 2]]],
	['a heading level over the block', `ab${BR}cd\n`, `## ab${BR}cd\n`, [[0, 5]]],
	['CRLF', `ab\\\r\ncd\r\n`, `ab\\\r\n\r\ncd\r\n`, [[0, 2]]],
	['a list item split', `- ab${BR}  cd\n`, `- ab${BR}- cd\n`, [[0, 4]]],
	['a quote cut below the break', `> ab${BR}> cd\n`, `> ab${BR}\ncd\n`, [[0, 4]]],
	[
		'a setext heading split at its second line',
		`ab${BR}cd${LF}===${LF}`,
		`ab${BR}===${LF}${LF}cd${LF}`,
		[[0, 2]]
	],
	['a line that stays: Shift+Enter again', `ab${BR}cd\n`, `ab${BR}${BR}cd\n`, []],
	['a backslash already ending its block', `ab${BR}`, `ab${BR}\n\n`, []],
	['an even run, no break', `ab\\\\\ncd\n`, `ab\\\\\n\ncd\n`, []],
	['a backslash the edit wrote', `ab\n`, `x${BR}\n# y\n`, []],
	['a code block', '```\nab\\\ncd\n```\n', '```\nab\\\n```\n\ncd\n', []]
];

describe('strandedBreaks', () => {
	for (const [name, was, now, expected] of ROWS)
		it(name, () => {
			const found = strandedBreaks(parse(was).children, parse(now).children);
			expect(found.map(({ index, offset }) => [index, offset])).toEqual(expected);
		});
});

describe('G1.303 over a write’s bytes', () => {
	const was = `ab${BR}cd${LF}`;

	it('names a break a write left stranded', () => {
		const found = checkNoStrandedBreak(was, `ab${BR}${LF}cd${LF}`, fixtureGrammar);
		expect(found?.code).toBe('stranded-break');
	});

	it('passes the same write with the break dropped', () => {
		expect(checkNoStrandedBreak(was, `ab${LF}${LF}cd${LF}`, fixtureGrammar)).toBeNull();
	});
});
