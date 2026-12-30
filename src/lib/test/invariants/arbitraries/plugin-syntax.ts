import fc from 'fast-check';
import { arbInlineSource } from './inline';
import { arbGfmDoc, nonAsciiWord } from './gfm';
import { withDrawnLineEnding } from './line-endings';

/**
 * Source fragments for the grammars the bundled plugins add. No built-in generator emits any of
 * them, so plugin scanner and opener code would otherwise sit outside the property suites. Drawn
 * without the matching plugin installed, the text parses as prose, which is itself the case where
 * the two have to coexist.
 */

// ── Inline syntax handlers ───────────────────────────────────────────────────

/** Tokens that reach each handler's match and its decline: the bare-trigger paths a well-formed
 *  token never takes, and the places where a handler disturbs a neighbour's scan. */
const asciiRungToken = fc.constantFrom(
	'[^1]',
	'[^note]',
	'[^',
	'[^]',
	':smile:',
	':+1:',
	':',
	'::',
	':not-an-emoji:',
	'$x$',
	'$a_b$',
	// A digit body and a price ahead of a formula: where `$` recognition decides how far a match
	// reaches, and so where it can overlap the token beside it.
	'$5$',
	'$9 and $x$',
	'$',
	'$$',
	'~sub~',
	'~~strike~~'
);

/** The same token shapes carrying a multi-unit label, which is where each handler's own slice of
 *  the raw either counts scalars or cuts one in half. */
const nonAsciiRungToken = nonAsciiWord.chain((word) =>
	fc.constantFrom(`[^${word}]`, `:${word}:`, `$${word}$`, `~${word}~`)
);

// The minority case, at a rate that reaches every handler without spending all the bytes on the
// same offset-arithmetic class: a plugin token is short, so a multi-unit label is most of it.
const inlineRungToken = fc.oneof(
	{ arbitrary: asciiRungToken, weight: 6 },
	{ arbitrary: nonAsciiRungToken, weight: 1 }
);

/** Plugin tokens interleaved with adversarial built-in inline content. */
export const arbPluginInlineSource = fc
	.array(
		fc.oneof({ arbitrary: arbInlineSource, weight: 2 }, { arbitrary: inlineRungToken, weight: 3 }),
		{
			minLength: 1,
			maxLength: 6
		}
	)
	.map((parts) => parts.join(''));

/** The plugin tokens alone, since a minimum read off `arbPluginInlineSource` could be met
 *  entirely by its built-in half. */
export const arbPluginInlineToken = fc
	.array(inlineRungToken, { minLength: 1, maxLength: 6 })
	.map((parts) => parts.join(''));

// ── Block openers ────────────────────────────────────────────────────────────

const footnoteDefinition = fc
	.tuple(
		fc.oneof(fc.constantFrom('1', 'note', 'a b'), nonAsciiWord),
		fc.oneof(fc.constantFrom('text', 'more words', ''), nonAsciiWord)
	)
	.map(([label, body]) => `[^${label}]: ${body}\n`);

const mathFence = fc
	.tuple(
		fc.constantFrom('$$', '$$math'),
		fc.array(fc.oneof(fc.constantFrom('x = 1', '\\frac{a}{b}', ''), nonAsciiWord), { maxLength: 3 })
	)
	.map(([open, body]) => open + '\n' + body.map((l) => l + '\n').join('') + '$$\n');

const githubAlert = fc
	.tuple(
		fc.constantFrom('NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION', 'BOGUS'),
		fc.array(fc.oneof(fc.constantFrom('body', 'more', ''), nonAsciiWord), { maxLength: 2 })
	)
	.map(
		([type, body]) => `> [!${type}]\n` + body.map((l) => (l === '' ? '>\n' : `> ${l}\n`)).join('')
	);

const directive = fc
	.tuple(
		fc.constantFrom(':::', '::::'),
		// The name charset is ASCII by grammar; the non-ASCII dimension is the body's.
		fc.constantFrom('note', 'callout', 'unknown-name', ''),
		fc.array(fc.oneof(fc.constantFrom('inner', '', '# heading'), nonAsciiWord), { maxLength: 2 })
	)
	.map(
		([fence, name, body]) => fence + name + '\n' + body.map((l) => l + '\n').join('') + fence + '\n'
	);

/** Each plugin block construct draws its own line ending, so a CRLF footnote can sit beside an LF
 *  math fence, the shape a mixed-ending paste produces. */
export const arbPluginBlockSource = withDrawnLineEnding(
	fc.oneof(
		{ arbitrary: footnoteDefinition, weight: 2 },
		{ arbitrary: mathFence, weight: 1 },
		{ arbitrary: githubAlert, weight: 2 },
		{ arbitrary: directive, weight: 2 }
	)
);

// ── Bodies between fence lines ───────────────────────────────────────────────

/** A container body's lines: runs of blank lines at either edge or filling the body, and text
 *  that runs over several lines, so an erased last line can leave a blank one in a leaf. */
const bodyLines = fc.array(fc.constantFrom('one', 'two words', 'three', '', '', '# head'), {
	maxLength: 5
});

const fencedBody = fc.oneof(
	bodyLines.map(
		(lines) => '> [!NOTE]\n' + lines.map((l) => (l === '' ? '>\n' : `> ${l}\n`)).join('')
	),
	bodyLines.map(
		(lines) =>
			'<details>\n<summary>S</summary>\n' + lines.map((l) => l + '\n').join('') + '</details>\n'
	),
	bodyLines.map((lines) => ':::note\n' + lines.map((l) => l + '\n').join('') + ':::\n')
);

/** Blank-separated documents of fenced and opener-only bodies beside multi-line paragraphs; needs
 *  the admonitions and details plugins installed. */
export const arbFencedBodyDoc = withDrawnLineEnding(
	fc
		.array(
			fc.oneof(
				fencedBody,
				bodyLines.map((lines) => lines.filter(Boolean).join('\n') + '\n')
			),
			{
				minLength: 1,
				maxLength: 4
			}
		)
		.map((blocks) => blocks.filter((b) => b.trim() !== '').join('\n'))
);

/** Documents around one details block, its summary missing, beside the tag, indented under blank
 *  lines, or one its title row can't hold; drawn apart, so the draws above stay the same. */
export const arbSummarySpellingDoc = fc
	.tuple(
		fc.constantFrom('<details>', '<details open>'),
		fc.constantFrom(
			'\n',
			'<summary>Sum</summary>\n',
			'\n\n  <summary>Sum</summary>\n',
			'\n<summary class="x">Sum</summary>\n'
		),
		fc.constantFrom('\nbody\n\n', 'body\n', '\n# head\n\ntwo words\n\n'),
		fc.constantFrom('\n', '\r\n')
	)
	.map(([tag, summary, body, eol]) =>
		`above\n\n${tag}${summary}${body}</details>\n\nbelow\n`.replace(/\n/g, eol)
	);

/**
 * A GFM document with plugin block syntax mixed in. The unterminated and malformed cases carry
 * the weight: an opener that wrongly declines still has to leave the refused bytes as authored.
 */
export const arbPluginGfmDoc = fc
	.array(
		fc.oneof(
			{ arbitrary: arbGfmDoc, weight: 2 },
			{ arbitrary: arbPluginBlockSource, weight: 7 },
			{ arbitrary: arbPluginInlineSource.map((s) => s + '\n'), weight: 2 }
		),
		{ minLength: 1, maxLength: 6 }
	)
	.map((blocks) => blocks.join(''));
