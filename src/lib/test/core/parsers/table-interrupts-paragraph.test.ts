// Miss-analysis: every table row started a block, so nothing put a table under a paragraph line.
// Each expected outline is GitHub's rendering of the source (`gh api markdown -f mode=gfm`), apart
// from the rows under "pinned", which `docs/design/syntax-tree.md` lists as differences.
import { describe, it, expect } from 'vitest';
import { parseFixture, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { serialize } from '#lib/core/serializer.js';
import type { CstNode } from '#lib/core/nodes.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { tagLeafPlugin } from '#lib/test/blocks/fixtures/tag-leaf.js';

const TABLE = '| a | b |\n| --- | --- |\n';

/** The block outline a source reads as, a table's rows left out; the round trip checked first. */
function outline(source: string): string {
	const doc = parseFixture(source);
	expect(serialize(doc)).toBe(source);
	const show = (nodes: readonly CstNode[]): string =>
		nodes
			.map((n) =>
				n.children && n.kind !== 'table' ? `${n.kind}(${show(n.children)})` : String(n.kind)
			)
			.join(' ');
	return show(doc.children);
}

describe('a table interrupts a paragraph, as GitHub reads it', () => {
	it.each([
		['one line of text', `some text\n${TABLE}| 1 | 2 |\n`, 'paragraph table'],
		['several lines of text', `one\ntwo\n${TABLE}`, 'paragraph table'],
		['no outer pipes', 'some text\na | b\n--- | ---\n1 | 2\n', 'paragraph table'],
		['one column', 'some text\n| a |\n| --- |\n', 'paragraph table'],
		[
			'an escaped pipe in the header',
			'some text\n| a \\| x | b |\n| --- | --- |\n',
			'paragraph table'
		],
		['prose with pipes above the header', `x | y\n${TABLE}`, 'paragraph table'],
		['a hard break above the header', `some text\\\n${TABLE}`, 'paragraph table'],
		['text under it taken as a row', `some text\n${TABLE}more text\n`, 'paragraph table'],
		['CRLF', 'some text\r\n| a | b |\r\n| --- | --- |\r\n| 1 | 2 |\r\n', 'paragraph table'],
		[
			'a quote, every line marked',
			'> some text\n> | a | b |\n> | --- | --- |\n',
			'blockquote(paragraph table)'
		],
		[
			'a quote, the header line lazy',
			'> some text\n| a | b |\n> | --- | --- |\n',
			'blockquote(paragraph table)'
		],
		[
			'a list item',
			'- some text\n  | a | b |\n  | --- | --- |\n',
			'list(listItem(paragraph table))'
		],
		[
			'a task item',
			'- [ ] task\n  | a | b |\n  | --- | --- |\n',
			'list(listItem(paragraph table))'
		],
		[
			'a quote holding a list item',
			'> - some text\n>   | a | b |\n>   | --- | --- |\n',
			'blockquote(list(listItem(paragraph table)))'
		]
	])('%s', (_, source, expected) => {
		expect(outline(source)).toBe(expected);
	});

	it.each([
		[
			'a header with more cells than the delimiter',
			'some text\n| a | b | c |\n| --- | --- |\n',
			'paragraph'
		],
		['an escaped pipe leaving one cell over two', 'some text\na \\| b\n--- | ---\n', 'paragraph'],
		['a delimiter indented four columns', 'some text\n| a | b |\n    | --- | --- |\n', 'paragraph'],
		['an indented delimiter at a block start', '| a | b |\n    | --- | --- |\n', 'paragraph'],
		[
			'a delimiter that is a list item',
			'some text\na | b\n- | -\n',
			'paragraph list(listItem(paragraph))'
		],
		[
			'a list-item delimiter at a block start',
			'a | b\n- | -\n',
			'paragraph list(listItem(paragraph))'
		],
		['a setext underline under the header', 'some text\n| a | b |\n---\n', 'setextHeading'],
		[
			'a delimiter row under a quote, unmarked',
			'> some text\n> | a | b |\n| --- | --- |\n',
			'blockquote(paragraph table)'
		]
	])('no table under %s', (_, source, expected) => {
		// The last row is pinned: a lazy delimiter row reads as the table GitHub keeps as text.
		expect(outline(source)).toBe(expected);
	});

	// Miss-analysis: every row held one delimiter row, so none asked what a second one under it reads.
	it.each([
		['a table under a mismatched one', `text\n| a | b | c |\n| - | - |\n${TABLE}`, 'paragraph'],
		['the same at a block start', `| a | b |\n| - |\n${TABLE}`, 'paragraph'],
		['a header that is itself a delimiter row', 'text\n| - | - |\n| - | - |\n', 'paragraph'],
		['a pipe-less line over a delimiter row', `text\nfoo\n| - | - |\n${TABLE}`, 'paragraph'],
		['in a quote', '> text\n> | a | b |\n> | - |\n> | x |\n> | - |\n', 'blockquote(paragraph)'],
		[
			'a delimiter indented four columns, which GitHub never tries',
			`text\n| a | b | c |\n    | - |\n${TABLE}`,
			'paragraph table'
		],
		[
			'a blank line, which starts a new paragraph',
			`| a | b |\n| - |\n\n${TABLE}`,
			'paragraph table'
		]
	])('no table after a delimiter row that made none: %s', (_, source, expected) => {
		// GitHub stops trying a paragraph for a table once a delimiter row in it made none.
		expect(outline(source)).toBe(expected);
	});

	it('reads a table in a callout and a footnote too', () => {
		useFixturePlugins([admonitions, footnotes]);
		expect(outline(`> [!NOTE]\n> some text\n> ${TABLE.replace('\n|', '\n> |')}`)).toBe(
			'admonitions/alert(paragraph table)'
		);
		expect(outline('[^1]: some text\n    | a | b |\n    | --- | --- |\n')).toBe(
			'footnotes/definition(paragraph table)'
		);
		expect(outline(`:::note\nsome text\n${TABLE}:::\n`)).toBe(
			'admonitions/admonition(directiveOpenerLine paragraph table)'
		);
	});
});

describe('pinned: a header that opens a block of its own stays text', () => {
	// GitHub makes a table of each, but the table's bytes alone would read as the other block.
	it.each([
		['indented code', 'text\n    a | b\n--- | ---\n'],
		['an ordered item that cannot interrupt', 'text\n2. a | b\n--- | ---\n'],
		['a link definition', 'text\n[a]: /u "|"\n--- | ---\n']
	])('%s', (_, source) => {
		expect(outline(source)).toBe('paragraph');
	});

	it("reads the editor's own grammar: a plugin line block keeps its line", () => {
		const source = 'text\n%% a | b\n--- | ---\n';
		expect(outline(source)).toBe('paragraph table');
		useFixturePlugins([tagLeafPlugin()]);
		expect(outline(source)).toBe('paragraph');
	});
});
