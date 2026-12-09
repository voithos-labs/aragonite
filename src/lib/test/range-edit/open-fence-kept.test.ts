// @vitest-environment jsdom
// Miss-analysis: every row that kept a fence's opening closed the fence, so none saw a fence left
// open at the document's end count as entered only where a closing line stood.
import { describe, expect, it } from 'vitest';
import { editRange, removalOf, type RemovalGesture } from '#lib/range-edit/edit-range.js';
import type { Mode } from '#lib/range-edit/host.js';
import { checkHost } from './test-host';

/** `marked` with its two `|` as the range, removed by `gesture` or typed over with `X`. */
function left(marked: string, gesture: RemovalGesture | 'text', mode: Mode): string {
	const from = marked.indexOf('|');
	const to = marked.indexOf('|', from + 1) - 1;
	const source = marked.replaceAll('|', '');
	const range = { from, to };
	if (gesture === 'text') return editRange(source, range, { text: 'X' }, mode, checkHost()).source;
	return removalOf(source, range, gesture, mode, checkHost()).source;
}

const F = '```';
/** A range from a paragraph into an open fence's body, and what it leaves (`X` typed: after `Bef`). */
const OPEN: [name: string, marked: string, kept: string][] = [
	['a bare fence', `Bef|ore\n\n${F}\na|b`, `Bef\n\n${F}\nb`],
	['an info string', `Bef|ore\n\n${F}js\na|b`, `Bef\n\n${F}js\nb`],
	['a final line ending', `Bef|ore\n\n${F}\na|b\n`, `Bef\n\n${F}\nb\n`],
	['CRLF', `Bef|ore\r\n\r\n${F}\r\na|b`, `Bef\r\n\r\n${F}\r\nb`],
	['more body lines', `Bef|ore\n\n${F}\na|b\ncd`, `Bef\n\n${F}\nb\ncd`],
	[
		'a paragraph the fence swallowed',
		`Bef|ore\n\n${F}\na|b\n\nafter\n`,
		`Bef\n\n${F}\nb\n\nafter\n`
	],
	['a tilde fence', `Bef|ore\n\n~~~\na|b`, `Bef\n\n~~~\nb`],
	['a fence in a quote', `Bef|ore\n\n> ${F}\n> a|b`, `Bef\n\n> ${F}\n> b`],
	['a fence in a list item', `Bef|ore\n\n- ${F}\n  a|b`, `Bef\n\n- ${F}\n  b`]
];

const GESTURES = ['backspace', 'delete', 'cut', 'text'] as const;

describe('a range from text into a fence with no closing line keeps the opening', () => {
	for (const mode of ['source', 'live'] as Mode[])
		for (const gesture of GESTURES)
			it.each(OPEN)(`%s, ${gesture}, ${mode}`, (_, marked, kept) => {
				const typed = gesture === 'text' ? kept.replace('Bef', 'BefX') : kept;
				expect(left(marked, gesture, mode)).toBe(typed);
			});
});

describe('an open fence keeps what the same fence closed keeps', () => {
	// Where the range ends, and what it leaves of the open fence and of the same fence closed.
	const ends: [name: string, marked: string, open: string, closed: string][] = [
		['in the info string', `Bef|ore\n\n${F}j|s\nab`, 'Bef\n\ns\nab', `Bef\n\ns\nab\n${F}\n`],
		[
			'at the body start',
			`Bef|ore\n\n${F}js\n|ab`,
			`Bef\n\n${F}js\nab`,
			`Bef\n\n${F}js\nab\n${F}\n`
		]
	];
	for (const mode of ['source', 'live'] as Mode[])
		it.each(ends)(`a range ending %s, ${mode}`, (_, marked, open, closed) => {
			expect(left(marked, 'backspace', mode)).toBe(open);
			expect(left(`${marked}\n${F}\n`, 'backspace', mode)).toBe(closed);
		});
});

// An open fence's body ends where the block does, so no line of it is left to keep the opening for;
// a closed fence's closing line is.
describe('a range to an open fence’s end takes the whole fence', () => {
	const ends: [name: string, marked: string, kept: string][] = [
		['at the body end', `Bef|ore\n\n${F}js\nab|`, 'Bef'],
		['before a final line ending', `Bef|ore\n\n${F}\nab\ncd|\n`, 'Bef\n'],
		['over the whole document', `|Before\n\n${F}\nab|`, ''],
		['in a quote', `Bef|ore\n\n> ${F}\n> ab|`, 'Bef']
	];
	for (const mode of ['source', 'live'] as Mode[]) {
		it.each(ends)(`%s, ${mode}`, (_, marked, kept) => {
			expect(left(marked, 'backspace', mode)).toBe(kept);
		});
		it(`the same fence closed keeps its opening, ${mode}`, () => {
			const closed = `Bef|ore\n\n${F}js\nab|\n${F}\n`;
			expect(left(closed, 'backspace', mode)).toBe(`Bef\n\n${F}js\n\n${F}\n`);
		});
	}
});

describe('a paragraph whose first line only reads like an opener stays text', () => {
	for (const mode of ['source', 'live'] as Mode[])
		it.each([
			['an unclosed `:::` line', 'Bef|ore\n\n:::note\na|b'],
			['an unclosed `$$` line', 'Bef|ore\n\n$$\na|b']
		])(`%s, ${mode}`, (_, marked) => {
			expect(left(marked, 'backspace', mode)).toBe('Befb');
		});
});
