// @vitest-environment jsdom
// Miss-analysis: the in-block rows put both ends of a range in a block's text, so none asked what a
// range ending on the block's own syntax (a `:::name`, a `#` run) is, and the core cut it as a block edge.
import { describe, expect, it } from 'vitest';
import { editRange, removalOf } from '#lib/range-edit/edit-range.js';
import { checkHost } from './test-host';

/** [the block, its document, the range, what a paste or a key of `X` over it writes, what a cut leaves] */
const ROWS: [string, string, number, number, string, string][] = [
	[
		'a `:::` name',
		':::tip Title\nbody\n:::\n',
		4,
		6,
		':::tX Title\nbody\n:::\n',
		':::t Title\nbody\n:::\n'
	],
	[
		'a name and the title’s start',
		':::tip Title\nbody\n:::\n',
		4,
		8,
		':::tXitle\nbody\n:::\n',
		':::title\nbody\n:::\n'
	],
	['an untitled name', ':::tip\nbody\n:::\n', 4, 6, ':::tX\nbody\n:::\n', ':::t\nbody\n:::\n'],
	[
		'a name in a quote',
		'> :::tip Title\n> body\n> :::\n',
		6,
		8,
		'> :::tX Title\n> body\n> :::\n',
		'> :::t Title\n> body\n> :::\n'
	],
	[
		'a name in a list item',
		'- :::tip Title\n  body\n  :::\n',
		6,
		8,
		'- :::tX Title\n  body\n  :::\n',
		'- :::t Title\n  body\n  :::\n'
	],
	['a leaf directive’s name', '::leaf\n\nafter\n', 3, 4, '::lXaf\n\nafter\n', '::laf\n\nafter\n'],
	['a heading’s `#`', '## head\n\nafter\n', 0, 1, 'X# head\n\nafter\n', '# head\n\nafter\n'],
	[
		'a setext underline',
		'Title\n===\n\nafter\n',
		7,
		8,
		'Title\n=X=\n\nafter\n',
		'Title\n==\n\nafter\n'
	],
	['a closing run', '## head ##\n', 8, 9, '## head X#\n', '## head #\n']
];

describe('source mode: a range on one line of a block’s own bytes is that block’s write', () => {
	for (const [name, source, from, to, written, cut] of ROWS)
		it(name, () => {
			const host = checkHost();
			const range = { from, to };
			const paste = { paste: 'X', plain: false, holds: 'text' } as const;
			expect(editRange(source, range, paste, 'source', host).source).toBe(written);
			expect(editRange(source, range, { text: 'X' }, 'source', host).source).toBe(written);
			expect(removalOf(source, range, 'cut', 'source', host).source).toBe(cut);
		});

	// The unwrap answers a range that leaves a `:::` row too few colons, for a paste as for a key.
	it('a range taking colons unwraps the box', () => {
		const host = checkHost();
		const source = ':::tip Title\nbody\n:::\n';
		const range = { from: 2, to: 4 };
		const paste = { paste: 'X', plain: false, holds: 'text' } as const;
		const key = editRange(source, range, { text: 'X' }, 'source', host).source;
		expect(key).toBe('XTitle\n\nbody\n');
		expect(editRange(source, range, paste, 'source', host).source).toBe(key);
	});
});

// Source mode shows a block's syntax as text, so one line of text at its first byte goes in there.
// Miss-analysis: the first-byte rows pasted several lines or a block, never one line of text.
describe('source mode: a caret at a block’s first byte, on its syntax, pastes the bytes there', () => {
	const ROWS: [string, string, string][] = [
		['a heading', '## head\n\nafter\n', 'X## head\n\nafter\n'],
		['a closed heading', '## head ##\n', 'X## head ##\n']
	];
	for (const [name, source, written] of ROWS)
		it(name, () => {
			const host = checkHost();
			const range = { from: 0, to: 0 };
			const paste = { paste: 'X', plain: false, holds: 'text' } as const;
			expect(editRange(source, range, paste, 'source', host).source).toBe(written);
			expect(editRange(source, range, { text: 'X' }, 'source', host).source).toBe(written);
		});

	// Plain text starts the line, so it is escaped as a paragraph's is. Miss-analysis: the rows above
	// pasted no plain text that reads as a block alone.
	it.each([
		['a heading', '## head\n\nafter\n', '\\# h## head\n\nafter\n'],
		['a leaf directive', '::leaf\n\nafter\n', '\\# h::leaf\n\nafter\n']
	])('%s: a plain `# h` stays text', (_, source, written) => {
		const paste = { paste: '# h', plain: true, holds: 'text' } as const;
		expect(editRange(source, { from: 0, to: 0 }, paste, 'source', checkHost()).source).toBe(
			written
		);
	});
});
