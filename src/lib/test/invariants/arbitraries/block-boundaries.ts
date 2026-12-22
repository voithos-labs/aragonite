import fc from 'fast-check';
import { arbInlineSource } from './inline';
import { nonAsciiWord } from './gfm';
import { withAnyLineEnding } from './line-endings';

// GFM blocks meeting at their boundaries: one block interrupting another, a lazy line, a container
// closing early, a construct left open at the document's end. Drawn for comparison with GitHub's
// renderer, so no plugin syntax and no text GitHub links on its own (mentions, issue numbers).

// ── Inline lines ────────────────────────────────────────────────────────────

const inlineExtra = fc.constantFrom(
	'<kbd>k</kbd>',
	'<span>s</span>',
	'<!-- c -->',
	'![a](i.png)',
	'![a](i.png "t")',
	'[l](https://x.com)',
	'[r]',
	'[t][r]',
	'[r][]',
	'![a][r]',
	'~a~',
	'a | b',
	'\\|',
	'&amp;',
	'&#35;'
);

const word = fc.oneof(
	{ arbitrary: fc.constantFrom('word', 'x', 'lorem', '42', 'a b'), weight: 4 },
	{ arbitrary: inlineExtra, weight: 3 },
	{ arbitrary: nonAsciiWord, weight: 1 }
);

const wordLine = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' '));

/** One line of prose: never empty, never a run of whitespace, which would read as a blank line. */
const proseLine = fc
	.oneof({ arbitrary: wordLine, weight: 3 }, { arbitrary: arbInlineSource, weight: 1 })
	.map((line) => (line.trim() === '' ? 'x' : line));

const lines = (min: number, max: number) => fc.array(proseLine, { minLength: min, maxLength: max });

// ── Leaf blocks ─────────────────────────────────────────────────────────────

const paragraph = lines(1, 3).map((body) => body.join('\n') + '\n');

const atxHeading = fc
	.tuple(
		fc.constantFrom('#', '##', '###', '######', '#######', ' #', '   ##'),
		fc.constantFrom(' ', '\t', '  ', ''),
		fc.oneof(proseLine, fc.constant('')),
		fc.constantFrom('', ' #', ' ##   ', '#', ' \\#')
	)
	.map(([hashes, gap, text, closing]) => hashes + gap + text + closing + '\n');

const setextHeading = fc
	.tuple(lines(1, 2), fc.constantFrom('===', '---', '=', '-', ' ===  ', '= =', '---\t'))
	.map(([body, underline]) => body.join('\n') + '\n' + underline + '\n');

const thematicBreak = fc.constantFrom(
	'---\n',
	'***\n',
	'___\n',
	'- - -\n',
	' * * *\n',
	'_ _ _ _\n',
	'   ----------\n',
	'--\n',
	'*\t*\t*\n'
);

const fenceBody = fc.array(
	fc.constantFrom('code();', '    indented', '', '\tx', '```', '~~~', '> q', '- i', '# h'),
	{ maxLength: 4 }
);

const fencedCode = fc
	.tuple(
		fc.constantFrom('```', '~~~', '````', '~~~~~'),
		fc.constantFrom('', ' ', '  ', '   '),
		fc.constantFrom('', 'js', ' rust', 'foo bar', 'a`b', '{.x}', '汉字'),
		fenceBody,
		fc.constantFrom('same', 'longer', 'shorter', 'indented', 'open', 'trailing space')
	)
	.map(([fence, indent, info, body, close]) => {
		const closing = {
			same: fence,
			longer: fence + fence[0],
			shorter: fence.slice(1),
			indented: '  ' + fence,
			open: null,
			'trailing space': fence + '  '
		}[close];
		const opened = indent + fence + info + '\n' + body.map((line) => indent + line + '\n').join('');
		return closing === null ? opened : opened + closing + '\n';
	});

const indentedCode = fc
	.array(fc.constantFrom('    code', '\tcode', '      deeper', '', '    # not a heading'), {
		minLength: 1,
		maxLength: 3
	})
	.map((body) => ['    first', ...body].map((line) => line + '\n').join(''));

/** HTML blocks that render inside an element or a comment, so none reads as a list item's text.
 *  GitHub filters `<script>`, `<style>` and `<textarea>`, so `<pre>` opens start condition 1. */
const enclosedHtml: [string, string][] = [
	['<pre>', '</pre>'],
	['<!--', '-->'],
	['<?php', '?>'],
	['<!DOCTYPE html>', ''],
	['<![CDATA[', ']]>'],
	['<div>', '</div>'],
	['<details>', '</details>'],
	['<div class="x">', '</div>']
];

/** Start condition 6 opened by a closing tag, and condition 7, leave their text outside any element. */
const looseHtml: [string, string][] = [
	['</div>', ''],
	['<span>', '</span>'],
	['<kbd class="a">', '</kbd>']
];

/** Every HTML block start condition (GFM §4.6). A comment-like one is always closed: left open, an
 *  HTML parser hides what follows it, and GitHub's parser and jsdom disagree on how far. */
function htmlBlock(starts: [string, string][]): fc.Arbitrary<string> {
	return fc
		.tuple(
			fc.constantFrom(...starts),
			fc.array(fc.constantFrom('text', '*em*', '', '- i', '| a |'), { maxLength: 3 }),
			fc.boolean()
		)
		.map(([[open, close], body, closed]) => {
			const closes = close !== '' && (closed || !/^<[A-Za-z]/.test(open));
			return [open, ...body, ...(closes ? [close] : [])].map((l) => l + '\n').join('');
		});
}

const linkDefinition = fc.constantFrom(
	'[r]: https://x.com\n',
	'[r]: /u "title"\n',
	'[R]:\n/u\n',
	"[r]: /u\n'two\nline title'\n",
	'[r]: <a b>\n',
	'[r]:\n',
	'   [r]: /u (t)\n',
	'[汉字]: /u\n'
);

const tableCell = fc.constantFrom('a', '', '**b**', '`c|d`', 'x \\| y', '汉字', '[l](u)', ' ');
const delimiterCell = fc.constantFrom('---', ':--', '--:', ':-:', '-', ' --- ');

/** A pipe table, its header and delimiter cell counts sometimes apart (then not a table at all). */
const table = fc
	.tuple(
		fc.integer({ min: 1, max: 3 }),
		fc.integer({ min: -1, max: 1 }),
		fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 3 }),
		fc.boolean(),
		fc.constantFrom('', 'plain row\n', '\tindented row\n')
	)
	.chain(([cols, headerDelta, rowWidths, pipes, after]) =>
		fc
			.tuple(
				fc.array(tableCell, {
					minLength: Math.max(1, cols + headerDelta),
					maxLength: Math.max(1, cols + headerDelta)
				}),
				fc.array(delimiterCell, { minLength: cols, maxLength: cols }),
				fc.tuple(
					...rowWidths.map((width) => fc.array(tableCell, { minLength: width, maxLength: width }))
				)
			)
			.map(([header, delimiter, rows]) => {
				const row = (cells: string[]) =>
					(pipes ? '| ' + cells.join(' | ') + ' |' : cells.join(' | ') || '|') + '\n';
				return row(header) + row(delimiter) + rows.map(row).join('') + after;
			})
	);

function leafBlock(html: fc.Arbitrary<string>): fc.Arbitrary<string> {
	return fc.oneof(
		{ arbitrary: paragraph, weight: 5 },
		{ arbitrary: atxHeading, weight: 2 },
		{ arbitrary: setextHeading, weight: 2 },
		{ arbitrary: thematicBreak, weight: 2 },
		{ arbitrary: fencedCode, weight: 2 },
		{ arbitrary: indentedCode, weight: 1 },
		{ arbitrary: html, weight: 2 },
		{ arbitrary: linkDefinition, weight: 1 },
		{ arbitrary: table, weight: 3 }
	);
}

// ── Containers ──────────────────────────────────────────────────────────────

/** What sits between two blocks: nothing (the second interrupts or continues the first), a blank
 *  line, a whitespace-only one, or two. */
const joint = fc.constantFrom('', '', '', '\n', '\n', ' \n', '\t\n', '\n\n');

function prefixLines(body: string, first: string, rest: string, lazy: boolean[]): string {
	const bodyLines = body.split('\n');
	if (bodyLines[bodyLines.length - 1] === '') bodyLines.pop();
	return bodyLines
		.map((line, i) => {
			if (i === 0) return first + line;
			if (line.trim() === '') return rest.trimEnd() + line;
			return (lazy[i % lazy.length] ? '' : rest) + line;
		})
		.map((line) => line + '\n')
		.join('');
}

const quotePrefix = fc.constantFrom('> ', '>', ' > ', '>\t', '   > ');
const bulletMarker = fc.constantFrom('-', '*', '+', '- [ ]', '* [x]', '-\t[x]');
const orderedMarker = fc.constantFrom('1.', '2.', '1)', '10.', '0.', '123456789.');
/** Five columns after a marker is a pinned divergence, drawn rarely so it reaches without crowding. */
const markerGap = fc.oneof(
	{ arbitrary: fc.constantFrom(' ', '  ', '   ', '    ', '\t'), weight: 12 },
	{ arbitrary: fc.constant('     '), weight: 1 }
);

/** Mostly false: a lazy line is one continuation line among several, not the rule. */
const lazyPattern = fc.array(
	fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
	{ minLength: 1, maxLength: 3 }
);

const quote = (body: fc.Arbitrary<string>) =>
	fc
		.tuple(quotePrefix, body, lazyPattern)
		.map(([prefix, inner, lazy]) => prefixLines(inner, prefix, prefix, lazy));

const list = (body: fc.Arbitrary<string>) =>
	fc
		.tuple(
			fc.oneof(bulletMarker, orderedMarker),
			markerGap,
			fc.array(fc.tuple(body, fc.constantFrom('', '\n')), { minLength: 1, maxLength: 3 }),
			lazyPattern,
			fc.constantFrom(0, 0, 1, -1)
		)
		.map(([marker, gap, items, lazy, indentShift]) => {
			const width = Math.max(1, marker.length + (gap === '\t' ? 1 : gap.length) + indentShift);
			return items
				.map(([inner, after]) => prefixLines(inner, marker + gap, ' '.repeat(width), lazy) + after)
				.join('');
		});

const blocks = (parts: fc.Arbitrary<[string, string][]>) =>
	parts.map((drawn) =>
		drawn.map(([between, block], i) => (i === 0 ? block : between + block)).join('')
	);

/** A list item's body, which holds only HTML blocks that render inside an element. */
const { itemDoc } = fc.letrec<{ itemDoc: string; itemBlock: string }>((tie) => ({
	itemDoc: blocks(fc.array(fc.tuple(joint, tie('itemBlock')), { minLength: 1, maxLength: 2 })),
	itemBlock: fc.oneof(
		{ depthSize: 'small', maxDepth: 2 },
		{ arbitrary: leafBlock(htmlBlock(enclosedHtml)), weight: 6 },
		{ arbitrary: quote(tie('itemDoc')), weight: 1 },
		{ arbitrary: list(tie('itemDoc')), weight: 2 }
	)
}));

const { doc } = fc.letrec<{ doc: string; block: string }>((tie) => ({
	doc: blocks(fc.array(fc.tuple(joint, tie('block')), { minLength: 1, maxLength: 3 })),
	block: fc.oneof(
		{ depthSize: 'small', maxDepth: 2 },
		{ arbitrary: leafBlock(htmlBlock([...enclosedHtml, ...looseHtml])), weight: 6 },
		{ arbitrary: quote(tie('doc')), weight: 2 },
		{ arbitrary: list(itemDoc), weight: 3 }
	)
}));

/** GFM documents whose blocks abut, interrupt and nest, in any line ending, ending with or without
 *  one; every block kind and every HTML start condition, a table directly under a line of text. */
export const arbBlockBoundaryDoc = withAnyLineEnding(doc);
