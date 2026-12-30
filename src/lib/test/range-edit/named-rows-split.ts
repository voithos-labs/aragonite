// Named rows for a paste that puts a block boundary in a block's text: the block is cut there as
// Enter cuts it. A heading keeps its underline or closing `#` run on the half that stays its line,
// and in live mode a format run the cut goes through closes above and reopens below. The last
// rows hold a to-do's first line, whose own write every such paste goes through.

import type { Gesture } from '#lib/range-edit/edit-range.js';
import type { NamedRow } from './named-rows';

const paste = (t: string): Gesture => ({ paste: t, plain: false, holds: 'text' });
const plain = (t: string): Gesture => ({ paste: t, plain: true, holds: 'text' });
const TABLE = '| a |\n| - |';
const FENCE = '```\nx\n```';
const CALLOUT = ':::note\nbody\n:::';
const TWO_HEADERS = '| a | b |\n| - | - |';

/** One row per mode, for bytes both modes share. */
const both = (name: string, source: string, gesture: Gesture, out: string): NamedRow[] => [
	{ name, source, gesture, expect: { source: out } },
	{ name: `${name}, live`, source, mode: 'live', gesture, expect: { source: out } }
];
const live = (name: string, source: string, gesture: Gesture, out: string): NamedRow => ({
	name: `live, ${name}`,
	source,
	mode: 'live',
	gesture,
	expect: { source: out }
});

// Miss-analysis: every paste row at a heading used an ATX heading with no closing run, and the
// drawn setext headings met law 9 only where its expectation moved the underline too.
const STRUCTURE_ROWS: NamedRow[] = [
	...both(
		'S a line ending pasted at a setext title’s end lands under the underline',
		'Title⟦⟧\n===\n',
		paste('x\n'),
		'Titlex\n===\n\n'
	),
	...both('S a line ending alone does the same', 'Title⟦⟧\n===\n', paste('\n'), 'Title\n===\n\n'),
	...both(
		'S two paragraphs at a setext title’s end: the first joins it above the underline',
		'Title⟦⟧\n===\n',
		paste('one\n\ntwo'),
		'Titleone\n===\n\ntwo\n'
	),
	...both(
		'S a table at a setext title’s end lands under the underline',
		'Title⟦⟧\n===\n',
		paste(TABLE),
		'Title\n===\n\n| a |\n| - |\n'
	),
	...both('S and a fence', 'Title⟦⟧\n===\n', paste(FENCE), 'Title\n===\n\n```\nx\n```\n'),
	...both(
		'S two paragraphs mid-title: the underline stays with the first half',
		'Ti⟦⟧tle\n===\n',
		paste('one\n\ntwo'),
		'Tione\n===\n\ntwotle\n'
	),
	...both(
		'S a table mid-title',
		'Ti⟦⟧tle\n===\n',
		paste(TABLE),
		'Ti\n===\n\n| a |\n| - |\n\ntle\n'
	),
	...both(
		'S a line pasted mid-title is a line of the title',
		'Ti⟦⟧tle\n===\n',
		paste('x\n'),
		'Tix\ntle\n===\n'
	),
	...both(
		'S two paragraphs at a setext title’s start: the first is the heading',
		'⟦⟧Title\n===\n',
		paste('one\n\ntwo'),
		'one\n===\n\ntwoTitle\n'
	),
	...both(
		'S a table at a setext title’s start lands above the whole heading',
		'⟦⟧Title\n===\n',
		paste(TABLE),
		'| a |\n| - |\n\nTitle\n===\n'
	),
	...both(
		'S a line and its ending over a setext title’s whole text',
		'⟦Title⟧\n===\n',
		paste('x\n'),
		'x\n===\n\n'
	),
	...both(
		'S two paragraphs over a setext title’s whole text keep it a heading',
		'⟦Title⟧\n===\n',
		paste('one\n\ntwo'),
		'one\n===\n\ntwo\n'
	),
	...both('S a title left blank loses its underline', '⟦Title⟧\n===\n', paste(' '), ' \n'),
	...both(
		'S in a quote the underline keeps its marker',
		'> Ti⟦⟧tle\n> ===\n',
		paste('one\n\ntwo'),
		'> Tione\n> ===\n>\n> twotle\n'
	),
	...both('S CRLF', 'Ti⟦⟧tle\r\n===\r\n', paste('one\n\ntwo'), 'Tione\r\n===\r\n\r\ntwotle\r\n'),
	{
		name: 'S plain text with a blank line cuts the same way',
		source: 'Ti⟦⟧tle\n===\n',
		gesture: plain('one\n\ntwo'),
		expect: { source: 'Tione\n===\n\ntwotle\n' }
	},
	...both(
		'S a line ending pasted before a closing run lands under the heading',
		'# Title⟦⟧ #\n',
		paste('x\n'),
		'# Titlex #\n\n'
	),
	...both(
		'S two paragraphs before a closing run',
		'# Title⟦⟧ #\n',
		paste('one\n\ntwo'),
		'# Titleone #\n\ntwo\n'
	),
	...both(
		'S a table before a closing run',
		'# Title⟦⟧ #\n',
		paste(TABLE),
		'# Title #\n\n| a |\n| - |\n'
	),
	...both(
		'S two paragraphs mid-heading: the closing run stays on the heading',
		'# Ti⟦⟧tle #\n',
		paste('one\n\ntwo'),
		'# Tione #\n\ntwotle\n'
	),
	...both(
		'S a table mid-heading',
		'# Ti⟦⟧tle #\n',
		paste(TABLE),
		'# Ti #\n\n| a |\n| - |\n\ntle\n'
	),
	...both(
		'S a line pasted mid-heading splits a heading that holds one line',
		'# Ti⟦⟧tle #\n',
		paste('x\n'),
		'# Tix #\ntle\n'
	),
	...both(
		'S two paragraphs at a heading’s text start keep the run beside its marker',
		'# ⟦⟧Title #\n',
		paste('one\n\ntwo'),
		'# one #\n\ntwoTitle\n'
	),
	...both(
		'S two paragraphs over a heading’s whole text keep its closing run',
		'# ⟦Title⟧ #\n',
		paste('one\n\ntwo'),
		'# one #\n\ntwo\n'
	),
	...both(
		'S a list of the other kind mid-heading in an item',
		'- # Ti⟦⟧tle #\n',
		paste('1. q\n2. r'),
		'- # Ti #\n1. q\n2. r\n- tle\n'
	)
];

// Miss-analysis: ruling 17 kept an emptied heading above the pasted blocks with no mounted answer
// to compare; today's editor lets the blocks take its line, and a setext heading can't stay empty.
const EMPTIED_ROWS: NamedRow[] = [
	...both(
		'E blocks that join no text take an emptied heading’s line',
		'# ⟦⟧\n',
		paste('> q'),
		'> q\n'
	),
	...both('E over a heading’s whole text', '# ⟦Title⟧\n', paste('> q\n\nafter'), '> q\n\nafter\n'),
	...both('E its closing run goes with it', '# ⟦Title⟧ #\n', paste('> q'), '> q\n'),
	...both('E a table', '# ⟦Title⟧ #\n', paste(TABLE), '| a |\n| - |\n'),
	...both(
		'E the blocks land as on an empty line, apart from a line that would re-read them',
		'# ⟦h⟧\n---\n',
		paste('> q\n\nafter'),
		'> q\n\nafter\n\n---\n'
	),
	...both('E a setext heading’s underline goes with it', '⟦Title⟧\n===\n', paste('> q'), '> q\n'),
	...both('E and under a table', '⟦Title⟧\n===\n', paste(TABLE), '| a |\n| - |\n'),
	...both(
		'E a heading that keeps text after the caret stays under the pasted block',
		'# ⟦Ti⟧tle\n',
		paste('> q'),
		'> q\n# tle\n'
	),
	...both(
		'E a clipboard opening with a blank line moves the heading down with its text',
		'# ⟦⟧Hi\n',
		paste('\n\ntwo'),
		'\n\n# twoHi\n'
	),
	// Miss-analysis: the rows above held only to-dos and items emptied whole, so nothing showed a
	// plain item parting its list where `next` keeps the pasted blocks in it.
	...both(
		'E a to-do keeps its box under a one-line block with more after it',
		'- [ ] ⟦a⟧\n- [x] b\n',
		paste('# h\n\npara'),
		'- [ ] # h\n\n  para\n- [x] b\n'
	),
	...both(
		'E a plain item holds a fence',
		'- ⟦alpha⟧\n',
		paste('```\ncode\n```'),
		'- ```\n  code\n  ```\n'
	),
	...both(
		'E and a table, the list kept whole',
		'1. ⟦n⟧\n2. c\n',
		paste(TABLE),
		'1. | a |\n   | - |\n2. c\n'
	),
	...both(
		'E a middle item holds it too',
		'- a\n- ⟦alpha⟧\n- c\n',
		paste(TABLE),
		'- a\n- | a |\n  | - |\n- c\n'
	),
	...both(
		'E and blocks after a heading, later lines indented',
		'- ⟦a⟧\n- b\n',
		paste('# h\n\npara'),
		'- # h\n\n  para\n- b\n'
	),
	...both(
		'E an item holding more keeps its marker',
		'- ⟦alpha⟧\n  - sub\n',
		paste(TABLE),
		'- | a |\n  | - |\n  - sub\n'
	),
	// Miss-analysis: no row pasted at the caret in an empty item, which kept the blank line an empty
	// paragraph keeps and turned the list loose.
	...both('E an empty item takes a heading', '1. ⟦⟧\n2. c\n', paste('# h'), '1. # h\n2. c\n'),
	...both(
		'E a to-do too, its box kept',
		'- [ ] ⟦⟧\n- [x] b\n',
		paste('# h'),
		'- [ ] # h\n- [x] b\n'
	),
	...both('E and a table', '- ⟦⟧\n- c\n', paste(TABLE), '- | a |\n  | - |\n- c\n'),
	...both(
		'E a line the pasted table would read as a row stays apart',
		'- ⟦⟧\nafter\n',
		paste(TABLE),
		'- | a |\n  | - |\n\nafter\n'
	),
	...both(
		'E a line that stays a block keeps none',
		'- ⟦⟧\nafter\n',
		paste('# h'),
		'- # h\nafter\n'
	),
	...both(
		'E text that joins keeps the heading',
		'# ⟦Title⟧\n',
		paste('one\n\ntwo'),
		'# one\n\ntwo\n'
	)
];

// Miss-analysis: the block's own write gave up the blank line under a block a paste left blank, so
// no core row was asked once the paste stopped going through that write.
const BLANKED_ROWS: NamedRow[] = [
	...both('B a space over a setext title', '⟦Plan⟧\n---\n\nnext\n', paste(' '), ' \nnext\n'),
	...both('B under `===` too', '⟦Plan⟧\n===\n\nnext\n', paste(' '), ' \nnext\n'),
	...both('B a title of two lines', '⟦Plan\nmore⟧\n---\n\nnext\n', paste(' '), ' \nnext\n'),
	...both('B in a quote', '> ⟦Plan⟧\n> ---\n>\n> next\n', paste(' '), '>  \n> next\n'),
	...both('B a paragraph', '⟦Plan⟧\n\nnext\n', paste(' '), ' \nnext\n'),
	...both('B the line above stays', 'alpha\n\n⟦Plan⟧\n\nnext\n', paste(' '), 'alpha\n\n \nnext\n'),
	...both('B one of two lines goes', '⟦Plan⟧\n\n\nnext\n', paste(' '), ' \n\nnext\n'),
	...both('B none at the end', 'alpha\n\n⟦Plan⟧\n', paste(' '), 'alpha\n\n \n'),
	...both('B in a list item', '- ⟦Plan⟧\n\n  next\n', paste(' '), '-  \n  next\n'),
	// A body opened by a line of its own reads the line under that opener as its own, not a block.
	...both(
		'B a callout’s first block takes the line above it',
		'> [!NOTE]\n> ⟦Plan⟧\n>\n> next\n',
		paste(' '),
		'> [!NOTE]\n>\n>  \n> next\n'
	),
	...both(
		'B and so does an admonition’s',
		':::note\n⟦Plan⟧\n\nnext\n:::\n',
		paste(' '),
		':::note\n\n \nnext\n:::\n'
	),
	...both(
		'B a callout’s later block gives its line up',
		'> [!NOTE]\n> a\n>\n> ⟦Plan⟧\n>\n> next\n',
		paste(' '),
		'> [!NOTE]\n> a\n>\n>  \n> next\n'
	),
	live('an ATX heading’s whole text', '# ⟦Plan⟧\n\nnext\n', paste(' '), ' \nnext\n'),
	{
		name: 'B a heading that keeps its `#` keeps the line',
		source: '# ⟦Plan⟧\n\nnext\n',
		gesture: paste(' '),
		expect: { source: '#  \n\nnext\n' }
	}
];

/** Blocks of lines that are not text, each as it stands in a bullet, and the blank line it keeps
 *  over text under it that would read as its own. */
const BULLET_BLOCKS: [name: string, clip: string, held: string, apart: string][] = [
	['a table', TABLE, '| a |\n  | - |', '\n'],
	['a fence', FENCE, '```\n  x\n  ```', ''],
	['a $$ block', '$$\nx\n$$', '$$\n  x\n  $$', ''],
	['a callout', CALLOUT, ':::note\n  body\n  :::', '']
];

// Miss-analysis: the to-do rows read "the item gives its checkbox up" as the item giving way, and
// no row pasted a block of lines at a to-do's text start with text left after the caret.
const TODO_BOX_ROWS: NamedRow[] = [
	...BULLET_BLOCKS.flatMap(([name, clip, held, apart]) => [
		...both(
			`X ${name} over a to-do’s text takes its place in the bullet`,
			'- [ ] ⟦a⟧\n- [x] b\n',
			paste(clip),
			`- ${held}\n- [x] b\n`
		),
		...both(
			`X ${name} at a to-do’s text start, the text under it`,
			'- [ ] ⟦⟧alpha\n- [x] b\n',
			paste(clip),
			`- ${held}\n${apart}  alpha\n- [x] b\n`
		),
		...both(
			`X ${name} in an empty to-do`,
			'- [ ] ⟦⟧\n- [x] b\n',
			paste(clip),
			`- ${held}\n- [x] b\n`
		),
		...both(
			`X ${name} in a middle to-do, the list one list`,
			'- [x] z\n- [ ] ⟦a⟧\n- [x] c\n',
			paste(clip),
			`- [x] z\n- ${held}\n- [x] c\n`
		)
	]),
	...both(
		'X a to-do that is the whole list holds a table too',
		'- [ ] ⟦alpha⟧\n',
		paste(TABLE),
		'- | a |\n  | - |\n'
	),
	...both(
		'X a quote of lines over a to-do’s text',
		'- [ ] ⟦a⟧\n- [x] b\n',
		paste('> q\n> r'),
		'- > q\n  > r\n- [x] b\n'
	),
	// One line stays the to-do's text beside its box.
	...both('X a heading at its text start', '- [ ] ⟦⟧bc\n', paste('# h'), '- [ ] # hbc\n'),
	...both(
		'X a rule there, on a line of its own',
		'- [ ] ⟦⟧bc\n',
		paste('---'),
		'- [ ] ---\n\n  bc\n'
	)
];

// Miss-analysis: law 5 strips delimiters before it compares, and every live paste row landed its
// blocks over a range, so no row or law saw a caret inside a run leave both halves open.
const RUN_ROWS: NamedRow[] = [
	{
		name: 'live, two paragraphs in a bold run close it above and reopen it below',
		source: 'a **bo⟦⟧ld** z\n',
		mode: 'live',
		gesture: paste('one\n\ntwo'),
		expect: { source: 'a **boone**\n\n**twold** z\n', caret: { at: 18, holds: 'text' } }
	},
	{
		name: 'source mode keeps the run’s bytes',
		source: 'a **bo⟦⟧ld** z\n',
		gesture: paste('one\n\ntwo'),
		expect: { source: 'a **boone\n\ntwold** z\n' }
	},
	live(
		'a paragraph between them lands as written',
		'a **bo⟦⟧ld** z\n',
		paste('one\n\nmid\n\ntwo'),
		'a **boone**\n\nmid\n\n**twold** z\n'
	),
	live(
		'a table in a bold run',
		'a **bo⟦⟧ld** z\n',
		paste(TABLE),
		'a **bo**\n\n| a |\n| - |\n\n**ld** z\n'
	),
	live(
		'a fence in a bold run',
		'a **bo⟦⟧ld** z\n',
		paste(FENCE),
		'a **bo**\n\n```\nx\n```\n**ld** z\n'
	),
	live(
		'a list whose last item takes the reopened half',
		'a **bo⟦⟧ld** z\n',
		paste('- q\n- r'),
		'a **bo**\n\n- q\n- r**ld** z\n'
	),
	live(
		'blank lines alone are Enter’s bytes',
		'a **bo⟦⟧ld** z\n',
		paste('\n\n'),
		'a **bo**\n\n**ld** z\n'
	),
	live(
		'Paste as plain text sets the same boundary',
		'a **bo⟦⟧ld** z\n',
		plain('one\n\ntwo'),
		'a **boone**\n\n**twold** z\n'
	),
	live(
		'a half behind an item’s last line reopens in the marker that opens there',
		'a __bo⟦⟧ld__ z\n',
		paste('- q\n- r'),
		'a __bo__\n\n- q\n- r**ld** z\n'
	),
	live(
		'so does the half behind the last item of a list the caret’s item takes in',
		'- a __bo⟦⟧ld__ z\n',
		paste('- q\n- r'),
		'- a __boq__\n- r**ld** z\n'
	),
	live(
		'a half on punctuation behind a letter opens in no marker, so the cut stays literal',
		'a **bo⟦⟧(ld)** z\n',
		paste('- q\n- r'),
		'a **bo\n\n- q\n- r(ld)** z\n'
	),
	live(
		'so does a run in a run of its own kind',
		'a *b _c⟦⟧d_ e* z\n',
		paste('- q\n- r'),
		'a *b _c\n\n- q\n- rd_ e* z\n'
	),
	live('emphasis', 'a *bo⟦⟧ld* z\n', paste('one\n\ntwo'), 'a *boone*\n\n*twold* z\n'),
	// Miss-analysis: every clipboard here ended on text, so no row kept a trailing blank line apart.
	live(
		'a clipboard ending on a blank line keeps its last paragraph off the text after it',
		'a *⟦⟧b* z\n',
		paste('one\n\ntwo\n\n'),
		'a *one*\n\ntwo\n\n*b* z\n'
	),
	live('strikethrough', 'a ~~bo⟦⟧ld~~ z\n', paste(TABLE), 'a ~~bo~~\n\n| a |\n| - |\n\n~~ld~~ z\n'),
	live('underscores', 'a __bo⟦⟧ld__ z\n', paste('one\n\ntwo'), 'a __boone__\n\n__twold__ z\n'),
	live(
		'nested runs',
		'a ***bo⟦⟧ld*** z\n',
		paste(TABLE),
		'a ***bo***\n\n| a |\n| - |\n\n***ld*** z\n'
	),
	live(
		'a link carries its destination to both halves',
		'a [bo⟦⟧ld](u) z\n',
		paste('one\n\ntwo'),
		'a [boone](u)\n\n[twold](u) z\n'
	),
	live('a code span', 'a `bo⟦⟧ld` z\n', paste(TABLE), 'a `bo`\n\n| a |\n| - |\n\n`ld` z\n'),
	live(
		'a code span whose reopened fence would touch a backtick keeps the literal cut',
		'a ``b`⟦⟧c`` z\n',
		paste(TABLE),
		'a ``b`\n\n| a |\n| - |\n\nc`` z\n'
	),
	live(
		'an image’s alt text keeps the literal cut',
		'a ![al⟦⟧t](i.png) z\n',
		paste(TABLE),
		'a ![al\n\n| a |\n| - |\n\nt](i.png) z\n'
	),
	live(
		'in an autolink the cut moves to its nearer edge',
		'a <http://x⟦⟧y.z> w\n',
		paste(TABLE),
		'a <http://xy.z>\n\n| a |\n| - |\n\n w\n'
	),
	live(
		'and the whole paste with it',
		'a <http://x⟦⟧y.z> w\n',
		paste('one\n\ntwo'),
		'a <http://xy.z>one\n\ntwo w\n'
	),
	// Miss-analysis: the move asked about the bytes after the paste, where text that unmakes the
	// construct around the cut left nothing to move out of.
	live(
		'and a paste whose text would unmake the autolink',
		'a <http://x⟦⟧y.z> w\n',
		paste('a b\n\nc'),
		'a <http://xy.z>a b\n\nc w\n'
	),
	// Miss-analysis: a plugin's widget had no policy row, so no row asked where a cut inside one goes.
	live(
		'inside a plugin’s widget the paste moves to its nearer edge: an emoji',
		'a :smi⟦⟧le: z\n',
		paste('one\n\ntwo'),
		'a :smile:one\n\ntwo z\n'
	),
	live('and inline math', 'a $x+⟦⟧y$ z\n', paste('one\n\ntwo'), 'a $x+y$one\n\ntwo z\n'),
	live('and a footnote reference', 'a [^⟦⟧n] z\n', paste('one\n\ntwo'), 'a one\n\ntwo[^n] z\n'),
	live('and an entity', 'a &am⟦⟧p; z\n', paste('one\n\ntwo'), 'a &amp;one\n\ntwo z\n'),
	live('and a line break tag', 'a <b⟦⟧r> z\n', paste('one\n\ntwo'), 'a one\n\ntwo<br> z\n'),
	{
		name: 'source mode writes the same paste where the caret is',
		source: 'a $x+⟦⟧y$ z\n',
		gesture: paste('one\n\ntwo'),
		expect: { source: 'a $x+one\n\ntwoy$ z\n' }
	},
	live(
		'a range over the whole autolink leaves none of it',
		'a ⟦<http://xy.z>⟧ w\n',
		paste('one\n\ntwo'),
		'a one\n\ntwo w\n'
	),
	live(
		'a range that cuts an autolink is the removal then the paste: the remnant is the removal’s',
		'a <http://x⟦y.z> w⟧ v\n',
		paste('one\n\ntwo'),
		'a <http://xone\n\ntwo v\n'
	),
	live(
		'a half with none of the run’s text takes none of its delimiters',
		'a **⟦⟧bold** z\n',
		paste(TABLE),
		'a \n\n| a |\n| - |\n\n**bold** z\n'
	),
	live(
		'at a run’s end the half below takes none',
		'a **bold⟦⟧** z\n',
		paste(TABLE),
		'a **bold**\n\n| a |\n| - |\n\n z\n'
	),
	live(
		'a range that starts in a run, a table',
		'a **b⟦c** d⟧ e\n',
		paste(TABLE),
		'a **b**\n\n| a |\n| - |\n\n e\n'
	),
	live(
		'a range that starts in a run, two paragraphs',
		'a **b⟦c** d⟧ e\n',
		paste('one\n\ntwo'),
		'a **bone**\n\n**two** e\n'
	),
	live(
		'a range that ends in a run, two paragraphs',
		'a ⟦b **c⟧d** e\n',
		paste('one\n\ntwo'),
		'a one\n\ntwo**d** e\n'
	),
	live(
		'a range over a run’s inner text, a table',
		'a **⟦b⟧** c\n',
		paste(TABLE),
		'a \n\n| a |\n| - |\n\n c\n'
	),
	live(
		'a range over a run’s inner text, two paragraphs',
		'a **⟦b⟧** c\n',
		paste('one\n\ntwo'),
		'a **one**\n\n**two** c\n'
	),
	live(
		'a list breaking out of an item',
		'- a **bo⟦⟧ld** z\n',
		paste('1. q\n2. r'),
		'- a **bo**\n1. q\n2. r\n- **ld** z\n'
	),
	live(
		'a quote taken in by a quote',
		'> a **bo⟦⟧ld** z\n',
		paste('> q\n>\n> r'),
		'> a **boq**\n>\n> **rld** z\n'
	),
	live(
		'a cut after a space in an underscore run closes before the space, the half behind an item respelled',
		'a __bo ⟦⟧ld__ z\n',
		paste('- q\n- r'),
		'a __bo__ \n\n- q\n- r**ld** z\n'
	),
	live(
		'and in an item under a quote taken in',
		'- a __a (b) ⟦⟧c__ z\n',
		paste('> q\n>\n> r'),
		'- a __a (b)__ \n\n  > q\n  >\n  > r**c** z\n'
	),
	live(
		'a paragraph that ends the clipboard outside the quote taken in lands inside the run too',
		'> a **bo⟦⟧ld** z\n',
		paste('> q\n\nafter'),
		'> a **boq**\n\n**afterld** z\n'
	),
	live(
		'and inside an underscore run in emphasis, which no marker opens behind its last letter',
		'> a *x __t⟦⟧wo words__ y* z\n',
		paste('> q\n\nafter'),
		'> a *x __tq__*\n\n*__afterwo words__ y* z\n'
	),
	live(
		'a run in a setext title keeps the underline above too',
		'a **bo⟦⟧ld** z\n===\n',
		paste(TABLE),
		'a **bo**\n===\n\n| a |\n| - |\n\n**ld** z\n'
	)
];

// Miss-analysis: every plain row pasted into a paragraph, a list or a code block, so no row saw
// the one escape rule meet a title row or a cell.
const PLAIN_ROWS: NamedRow[] = [
	{
		name: 'P plain text in a directive’s title goes in as written, the title being literal',
		source: ':::note Ti⟦⟧tle\nbody\n:::\n',
		gesture: plain('**x**'),
		expect: { source: ':::note Ti**x**tle\nbody\n:::\n' }
	},
	{
		name: 'P and in a summary',
		source: '<details>\n<summary>Ti⟦⟧tle</summary>\n\nbody\n\n</details>\n',
		gesture: plain('**x**'),
		expect: { source: '<details>\n<summary>Ti**x**tle</summary>\n\nbody\n\n</details>\n' }
	},
	{
		name: 'P and in a section with no summary, whose line it writes',
		source: '> <details open>⟦⟧\n>\n> body\n>\n> </details>\n',
		gesture: plain('**x**'),
		expect: { source: '> <details open>\n> <summary>**x**</summary>\n>\n> body\n>\n> </details>\n' }
	},
	{
		name: 'P an alert’s title reads Markdown, so plain text goes in escaped',
		source: '> [!NOTE] Ti⟦⟧tle\n> body\n',
		gesture: plain('**x**'),
		expect: { source: '> [!NOTE] Ti\\*\\*x\\*\\*tle\n> body\n' }
	},
	{
		name: 'P a cell takes plain text escaped, its pipe too',
		source: '| a⟦⟧ | b |\n| - | - |\n| c | d |\n',
		gesture: plain('x|y **z**'),
		expect: { source: '| ax\\|y \\*\\*z\\*\\* | b |\n| - | - |\n| c | d |\n' }
	}
];

// Miss-analysis: every row cut a block at a line's end before a line break, none before a CR
// that ends no line, which the cut then took for one.
const LINE_ROWS: NamedRow[] = [
	...both(
		'S a CR that ends no line is text the cut stands before, not a line break',
		'a⟦⟧\rb\r\nx\n',
		paste('para\n\n- a\n- b\n'),
		'apara\r\n\r\n- a\r\n- b\r\n\r\n\rb\r\nx\n'
	),
	// Miss-analysis: every row cut a paragraph on its first line or at a line's end, so the empty
	// line a cut at a later line's start left above the pasted blocks met no row.
	...both(
		'S blocks pasted at the start of a paragraph’s later line leave one blank line, as Enter does',
		'one\n⟦⟧two\n',
		paste('# T'),
		'one\n\n# Ttwo\n'
	),
	...both(
		'S and in a quote, none of them a marker with a space after it',
		'> one\n> ⟦⟧two\n',
		paste(TABLE),
		'> one\n>\n> | a |\n> | - |\n>\n> two\n'
	),
	...both('S and in an item', '- one\n  ⟦⟧two\n', paste('# T'), '- one\n\n  # Ttwo\n'),
	...both(
		'S and over the later line’s whole text',
		'> one\n> ⟦two⟧\n',
		paste(TABLE),
		'> one\n>\n> | a |\n> | - |\n'
	)
];

// Miss-analysis: no to-do, drawn or named, had text that alone opens a fence, so the closing line
// the block's own write put under it met no row.
const TODO = '- [x] ````t⟦s⟧\n\n  next\n';
const TODO_ROWS: NamedRow[] = [
	...both(
		'T a cut in a to-do’s first line that alone opens a fence writes no closing line',
		TODO,
		'cut',
		'- [x] ````t\n\n  next\n'
	),
	...both('T text pasted over it writes none', TODO, paste('x'), '- [x] ````tx\n\n  next\n'),
	...both(
		'T nor do blocks pasted into it',
		TODO,
		paste('> q\n\nafter'),
		'- [x] ````t\n\n  > q\n\n  after\n\n  next\n'
	)
];

// Miss-analysis: every row cut a block whose container has no write rule for its body, so no cut
// left a half that reads as the container’s own closing line.
const DETAILS = '<details>\n<summary>s</summary>\n\nab⟦⟧</details>\n\nmore\n\n</details>\n';
const BODY_ROWS: NamedRow[] = [
	...both(
		'B a cut that leaves a details closing tag alone on its line escapes it, as Enter does',
		DETAILS,
		paste('one\n\n'),
		'<details>\n<summary>s</summary>\n\nabone\n\n&lt;/details>\n\nmore\n\n</details>\n'
	),
	...both(
		'B and under a pasted table, a blank line apart from it',
		DETAILS,
		paste(TABLE),
		'<details>\n<summary>s</summary>\n\nab\n\n| a |\n| - |\n\n&lt;/details>\n\nmore\n\n</details>\n'
	),
	{
		name: 'B the caret stays after pasted text that completes such a tag',
		source: '<details>\n<summary>s</summary>\n\nab⟦⟧ails>\n\nmore\n\n</details>\n',
		gesture: paste('one\n\n</det'),
		expect: {
			source: '<details>\n<summary>s</summary>\n\nabone\n\n&lt;/details>\n\nmore\n\n</details>\n',
			caret: { at: 47, holds: 'text' }
		}
	}
];

// Miss-analysis: every row that put a block on a line of its own had a blank line or nothing over
// it, so a pasted quote reading into the quote above, and a paragraph into a table, met no row.
const ALERT = '> [!NOTE]\n> body\n';
const GRID = '| a |\n| - |\n';
const SEAM_ROWS: NamedRow[] = [
	// Over a heading's whole text, and at a caret in an empty heading.
	...both('M a quote under a quote stays a quote', '> q\n# ⟦h⟧\n', paste('> p'), '> q\n\n> p\n'),
	...both('M at an empty heading too', '> q\n# ⟦⟧\n', paste('> p'), '> q\n\n> p\n'),
	...both('M and under an alert', `${ALERT}# ⟦h⟧\n`, paste('> p'), `${ALERT}\n> p\n`),
	...both(
		'M and between two quotes, apart from both',
		'> q\n# ⟦h⟧\n> r\n',
		paste('> p'),
		'> q\n\n> p\n\n> r\n'
	),
	...both('M a list under a list of its type joins it', '- a\n# ⟦h⟧\n', paste('- b'), '- a\n- b\n'),
	...both('M at an empty heading too, a list', '- a\n# ⟦⟧\n', paste('- b'), '- a\n- b\n'),
	...both('M an ordered one', '1. a\n# ⟦h⟧\n', paste('1. b'), '1. a\n1. b\n'),
	...both(
		'M and between two lists, joining both',
		'- a\n# ⟦h⟧\n- c\n',
		paste('- b'),
		'- a\n- b\n- c\n'
	),
	...both('M a list of the other kind lands flush', '- a\n# ⟦h⟧\n', paste('1. b'), '- a\n1. b\n'),
	...both('M and a list under a quote', '> q\n# ⟦h⟧\n', paste('- b'), '> q\n- b\n'),
	...both('M and a quote under a table', `${GRID}# ⟦h⟧\n`, paste('> p'), `${GRID}> p\n`),
	...both(
		'M and a quote under a callout',
		':::note\nbody\n:::\n# ⟦h⟧\n',
		paste('> p'),
		':::note\nbody\n:::\n> p\n'
	),
	...both('M a paragraph joins the heading’s text', '> q\n# ⟦h⟧\n', paste('para'), '> q\n# para\n'),
	// Over the block's own range.
	...both('M a quote over a block held whole', '> q\n⟦# h⟧\n', paste('> p'), '> q\n\n> p\n'),
	...both('M a list over one, under its list', '- a\n⟦# h⟧\n', paste('- b'), '- a\n- b\n'),
	...both(
		'M a paragraph over one is no lazy line of the quote',
		'> q\n⟦# h⟧\n',
		paste('para'),
		'> q\n\npara\n'
	),
	...both('M nor of an item', '- a\n⟦# h⟧\n', paste('para'), '- a\n\npara\n'),
	...both('M nor a table’s row', `${GRID}⟦# h⟧\n`, paste('para'), `${GRID}\npara\n`),
	// In an empty paragraph, which a blank line parts from the block above.
	...both('M a quote in an empty paragraph', '> q\n\n⟦⟧\n', paste('> p'), '> q\n\n> p\n'),
	...both(
		'M a list there joins the list above, the blank line gone',
		'- a\n\n⟦⟧\n',
		paste('- b'),
		'- a\n- b\n'
	),
	...both('M inside a quote too', '> - a\n>\n> ⟦⟧\n', paste('- b'), '> - a\n> - b\n'),
	...both('M and the list under it', '- a\n\n⟦⟧\n- c\n', paste('- b'), '- a\n- b\n- c\n'),
	...both(
		'M a list numbered with the same delimiter joins',
		'1) a\n\n⟦⟧\n',
		paste('3) b'),
		'1) a\n3) b\n'
	),
	...both(
		'M a bullet of another glyph joins too, and takes the list’s',
		'- a\n\n⟦⟧\n',
		paste('* b'),
		'- a\n- b\n'
	),
	...both('M an ordered list keeps its blank line', '- a\n\n⟦⟧\n', paste('1. b'), '- a\n\n1. b\n'),
	...both(
		'M only the list joins: a paragraph under it stays apart',
		'- a\n\n⟦⟧\nafter\n',
		paste('- b\n\npara'),
		'- a\n- b\n\npara\n\nafter\n'
	),
	{
		name: 'M the caret stays after the joined list’s last text',
		source: '- a\n\n⟦⟧\n',
		gesture: paste('- b'),
		expect: { source: '- a\n- b\n', caret: { at: 7, holds: 'text' } }
	},
	{
		name: 'M and a list joined to the list under it takes the ending as its next item',
		source: 'top\n\n⟦⟧\n- c\n',
		gesture: paste('para\n\n- a\n- b\n'),
		expect: {
			source: 'top\n\npara\n\n- a\n- b\n- \n- c\n',
			caret: { at: 21, holds: 'text', line: true }
		}
	},
	...both(
		'M a list pasted at a text caret on a list’s marker joins it',
		'top\n\n⟦⟧- c\n',
		paste('- b'),
		'top\n\n- b\n- c\n'
	),
	// On a separator line, which no block holds.
	...both(
		'M a paragraph on a separator line stands apart from both',
		'p\n⟦⟧\nafter\n',
		paste('x'),
		'p\n\nx\n\nafter\n'
	)
];

// Miss-analysis: every live row with a last line ending had visible text after it, so none saw the
// ending land inside a run that closes right behind it, where the run can't close.
const ENDING_ROWS: NamedRow[] = [
	{
		...live('a last line ending at a run’s end', 'a **bc⟦⟧**\n\nAfter\n', paste('one\n'), ''),
		expect: {
			source: 'a **bcone**\n\n\nAfter\n',
			caret: { at: 12, holds: 'boundary', parent: [], line: true }
		}
	},
	{
		...live(
			'a run’s tail at the line’s end, pasted over',
			'a **b⟦c⟧**\n\nAfter\n',
			paste('one\n'),
			''
		),
		expect: {
			source: 'a **bone**\n\n\nAfter\n',
			caret: { at: 11, holds: 'boundary', parent: [], line: true }
		}
	},
	live(
		'a last line ending before text past a run',
		'a **bc⟦⟧** d\n',
		paste('one\n'),
		'a **bcone**\n d\n'
	),
	live(
		'a last paragraph’s ending before text past a run',
		'a **bc⟦⟧** d\n',
		paste('one\n\ntwo\n'),
		'a **bcone**\n\n**two**\n d\n'
	),
	live('a last line ending with run text after it', '**bo⟦⟧ld**\n', paste('x\n'), '**box\nld**\n'),
	{
		name: 'a source run’s closer stays where the bytes put it',
		source: 'a **bc⟦⟧**\n',
		gesture: paste('one\n'),
		expect: { source: 'a **bcone\n**\n' }
	}
];

/** A row in source mode whose caret lands on the empty line the clipboard's last ending opened. */
const onLine = (name: string, source: string, clip: string, out: string, at: number): NamedRow => ({
	name: `the ending stays, ${name}`,
	source,
	gesture: paste(clip),
	expect: { source: out, caret: { at, holds: 'boundary', parent: [], line: true } }
});

// Miss-analysis: the ending rows pasted text, a heading or a list, which take the caret line's
// text; no row ended on a fence or a rule, whose ending stood for the caret line's own.
const KEPT_ENDING_ROWS: NamedRow[] = [
	onLine('a fence at a paragraph’s end', 'abc⟦⟧\n', `${FENCE}\n`, 'abc\n\n```\nx\n```\n\n', 15),
	onLine('a rule', 'abc⟦⟧\n', '---\n', 'abc\n\n---\n\n', 9),
	onLine('a rule after a paragraph', 'abc⟦⟧\n', 'one\n\n---\n', 'abcone\n\n---\n\n', 12),
	onLine(
		'over the blank line under it',
		'abc⟦⟧\n\nnext\n',
		`${FENCE}\n`,
		'abc\n\n```\nx\n```\n\n\nnext\n',
		15
	),
	onLine('on an empty line', 'a\n\n⟦⟧\nb\n', '# h\n', 'a\n\n# h\n\nb\n', 7),
	onLine('on an empty line over a blank one', 'a\n\n⟦⟧\n\nb\n', '# h\n', 'a\n\n# h\n\n\nb\n', 7),
	onLine(
		'a paragraph and a rule on an empty line',
		'Loaded\n\n⟦⟧\n\tcode\n',
		'Plan\n***\n',
		'Loaded\n\nPlan\n***\n\n\tcode\n',
		17
	),
	onLine('over a heading’s whole text', '# ⟦Title⟧\n', `${FENCE}\n`, '```\nx\n```\n\n', 10),
	// Miss-analysis: no row pasted a trailing blank line over a blank line, which stands for it.
	onLine(
		'its blank line is the one under it',
		'abc⟦⟧\n\nnext\n',
		`${FENCE}\n\n`,
		'abc\n\n```\nx\n```\n\n\nnext\n',
		15
	),
	...both(
		'over a paragraph’s whole text too',
		'⟦alpha⟧\n\nnext\n',
		paste('- one\n- two\n\n'),
		'- one\n- two\n\n\nnext\n'
	),
	...both('in a quote', '> abc⟦⟧\n', paste(`${FENCE}\n`), '> abc\n>\n> ```\n> x\n> ```\n>\n'),
	...both('live too', 'abc⟦⟧\n', paste('---\n'), 'abc\n\n---\n\n'),
	{
		name: 'the ending stays, an item’s next item after a fence',
		source: '- abc⟦⟧\n- d\n',
		gesture: paste(`${FENCE}\n`),
		expect: {
			source: '- abc\n\n  ```\n  x\n  ```\n- \n- d\n',
			caret: { at: 25, holds: 'text', line: true }
		}
	},
	...both(
		'numbered on after a rule',
		'1. abc⟦⟧\n2. d\n',
		paste('---\n'),
		'1. abc\n\n   ---\n2. \n3. d\n'
	),
	...both(
		'an unchecked to-do after a table',
		'- [x] abc⟦⟧\n',
		paste(`${TABLE}\n`),
		'- [x] abc\n\n  | a |\n  | - |\n- [ ] \n'
	)
];

/** A row in source mode whose caret ends in the text at byte `at`, on the line the ending's Enter
 *  opened. */
const caretAt = (
	name: string,
	source: string,
	clip: string,
	out: string,
	at: number
): NamedRow => ({
	name,
	source,
	gesture: paste(clip),
	expect: { source: out, caret: { at, holds: 'text', line: true } }
});

// Miss-analysis: the ending rows that opened an item were pasted lists of the host's own kind, and
// no row pasted a list that joins the one under the caret's line, so no row read the line it opened.
const LIST_ENDING_ROWS: NamedRow[] = [
	caretAt(
		'a list joining the list under the paragraph opens its next item',
		'abc⟦⟧\n- c\n',
		'- one\n- two\n',
		'abc\n\n- one\n- two\n- \n- c\n',
		19
	),
	...both(
		'ordered too',
		'abc⟦⟧\n1. c\n',
		paste('1. one\n2. two\n'),
		'abc\n\n1. one\n2. two\n3. \n4. c\n'
	),
	...both(
		'in a quote',
		'> abc⟦⟧\n> - c\n',
		paste('- one\n- two\n'),
		'> abc\n>\n> - one\n> - two\n> - \n> - c\n'
	),
	...both(
		'after a paragraph',
		'abc⟦⟧\n- c\n',
		paste('one\n\n- two\n'),
		'abcone\n\n- two\n- \n- c\n'
	),
	onLine(
		'a list it doesn’t join keeps the line',
		'abc⟦⟧\n1. c\n',
		'- one\n- two\n',
		'abc\n\n- one\n- two\n\n1. c\n',
		17
	),
	caretAt(
		'a list of another glyph joins and takes the list’s glyph',
		'abc⟦⟧\n* c\n',
		'- one\n- two\n',
		'abc\n\n* one\n* two\n* \n* c\n',
		19
	),
	caretAt(
		'a list that broke out opens an item of the host’s kind',
		'- a⟦⟧b\n',
		'1. q\n2. r\n',
		'- a\n1. q\n2. r\n- \n- b\n',
		16
	),
	...both(
		'with nothing after the caret',
		'- a⟦⟧\n',
		paste('1. q\n2. r\n'),
		'- a\n1. q\n2. r\n- \n'
	),
	// Miss-analysis: every opened item began with plain text, where a caret a byte back, on the
	// marker's space, is moved to the same place: no row pinned the caret the ending leaves.
	{
		name: 'an ending before text that opens a heading leaves the caret before that text',
		source: '- a⟦⟧# b\n- c\n',
		gesture: paste('x\n'),
		expect: { source: '- ax\n- # b\n- c\n', caret: { at: 7, holds: 'text', line: true } }
	},
	...both('numbered on', '1. a⟦⟧b\n', paste('- q\n- r\n'), '1. a\n- q\n- r\n2. \n3. b\n'),
	...both(
		'a to-do host opens an unchecked to-do',
		'- [x] a⟦⟧b\n',
		paste('1. q\n2. r\n'),
		'- [x] a\n1. q\n2. r\n- [ ] \n- [x] b\n'
	),
	...both(
		'in a quote too',
		'> - a⟦⟧b\n',
		paste('1. q\n2. r\n'),
		'> - a\n> 1. q\n> 2. r\n> - \n> - b\n'
	),
	...both('over the host’s whole text', '1. ⟦n⟧\n2. c\n', paste('- q\n'), '- q\n1. \n2. c\n'),
	...both(
		'a nested list of another kind opens its own next item',
		'- a⟦⟧b\n',
		paste('- q\n  1. r\n'),
		'- aq\n  1. r\n  2. b\n'
	),
	...both('at its end too', '1. a⟦⟧\n', paste('1. q\n   - r\n'), '1. aq\n   - r\n   - \n'),
	...both(
		'a list joined in opens one too',
		'- [ ] a⟦⟧b\n',
		paste('- q\n- r\n'),
		'- [ ] aq\n- r\n- [ ] b\n'
	),
	// Miss-analysis: the HTML laws at a fresh seed found it; no row ended an item in literal text.
	// The ending's line keeps the item's indent, which keeps it a line of the code.
	...both(
		'in literal text that ends an item the ending is a line of that text',
		'- ```\n  co⟦⟧',
		paste('- x\n- y\n'),
		'- ```\n  co- x\n  - y\n  \n'
	)
];

// Miss-analysis: the taker branch built an ordered list's new items and no row read the numbers of
// the items under them.
const NUMBER_ROWS: NamedRow[] = [
	...both(
		'an ordered list an item takes in numbers on',
		'1. alpha⟦⟧\n2. after\n',
		paste('1. one\n2. two'),
		'1. alphaone\n2. two\n3. after\n'
	)
];

// Miss-analysis: every container pasted before text was a quote or a list, whose last line is
// text, so no row saw the text after the caret glued to a closing `:::` or `</details>` line.
const CLOSED = '<details>\n<summary>s</summary>\n\nbody\n\n</details>';
const CLOSING_LINE_ROWS: NamedRow[] = [
	...both(
		'K text after a pasted callout goes on a line of its own',
		'⟦⟧alpha\n',
		paste(CALLOUT),
		':::note\nbody\n:::\nalpha\n'
	),
	...both(
		'K with text before the caret too',
		'abc⟦⟧def\n',
		paste(CALLOUT),
		'abc\n\n:::note\nbody\n:::\ndef\n'
	),
	...both(
		'K a paragraph then a callout',
		'abc⟦⟧def\n',
		paste(`one\n\n${CALLOUT}`),
		'abcone\n\n:::note\nbody\n:::\ndef\n'
	),
	...both('K in an item', '- ⟦⟧alpha\n', paste(CALLOUT), '- :::note\n  body\n  :::\n  alpha\n'),
	...both('K and after a closing tag', 'abc⟦⟧def\n', paste(CLOSED), `abc\n\n${CLOSED}\ndef\n`)
];

/** A row whose caret lands in text at the `‸` of `marked`, the bytes it leaves. */
const landsAt = (name: string, source: string, clip: string, marked: string): NamedRow[] =>
	(['source', 'live'] as const).map((mode) => ({
		name: mode === 'live' ? `${name}, live` : name,
		source,
		mode,
		gesture: paste(clip),
		expect: {
			source: marked.replace('‸', ''),
			caret: { at: marked.indexOf('‸'), holds: 'text' as const }
		}
	}));

// Miss-analysis: the caret rows pasted text, headings and lists, whose last line takes a caret, and
// no row asked where it goes after a block that ends on a line no caret takes.
const LAST_PLACE_ROWS: NamedRow[] = [
	...landsAt(
		'P a list’s last fence',
		'abc⟦⟧\n',
		'- one\n- ```\n  x\n  ```',
		'abc\n\n- one\n- ```\n  x‸\n  ```\n'
	),
	// A rule holds no text place, and text written on a closing line is that block's own write.
	{
		name: 'P a callout ending in a rule keeps the caret after it',
		source: 'abc⟦⟧\n',
		gesture: paste(':::note\n---\n:::'),
		expect: {
			source: 'abc\n\n:::note\n---\n:::\n',
			caret: { at: 20, holds: 'boundary', parent: [] }
		}
	},
	{
		name: 'P text on a fence’s closing line stays where it went, a closing line under it',
		source: '```\nx\n```⟦⟧\n',
		gesture: paste('y'),
		expect: { source: '```\nx\n```y\n```\n', caret: { at: 10, holds: 'text' } }
	},
	...landsAt('P a fence’s caret stays in its body', 'abc⟦⟧\n', FENCE, 'abc\n\n```\nx‸\n```\n'),
	...landsAt('P in an item', '- a⟦⟧\n- b\n', FENCE, '- a\n\n  ```\n  x‸\n  ```\n- b\n'),
	...landsAt('P in a quote', '> a⟦⟧\n> b\n', FENCE, '> a\n>\n> ```\n> x‸\n> ```\n> b\n'),
	...landsAt('P with text after it', 'abc⟦⟧def\n', FENCE, 'abc\n\n```\nx‸\n```\ndef\n'),
	...landsAt('P an empty fence’s body', 'abc⟦⟧\n', '```\n```', 'abc\n\n```\n‸```\n'),
	...landsAt('P a $$ block’s body', 'abc⟦⟧\n', '$$\nx\n$$', 'abc\n\n$$\nx‸\n$$\n'),
	...landsAt('P a callout’s body', 'abc⟦⟧\n', CALLOUT, 'abc\n\n:::note\nbody‸\n:::\n'),
	...landsAt(
		'P a callout in an item',
		'- a⟦⟧\n- b\n',
		CALLOUT,
		'- a\n\n  :::note\n  body‸\n  :::\n- b\n'
	),
	...landsAt(
		'P a details block’s body',
		'abc⟦⟧\n',
		CLOSED,
		'abc\n\n<details>\n<summary>s</summary>\n\nbody‸\n\n</details>\n'
	),
	...landsAt(
		'P a header-only table’s last cell',
		'abc⟦⟧\n',
		TWO_HEADERS,
		'abc\n\n| a | b‸ |\n| - | - |\n'
	),
	...landsAt(
		'P and in an item',
		'- a⟦⟧\n- b\n',
		TWO_HEADERS,
		'- a\n\n  | a | b‸ |\n  | - | - |\n- b\n'
	)
];

export const SPLIT_ROWS: NamedRow[] = [
	...CLOSING_LINE_ROWS,
	...LAST_PLACE_ROWS,
	...ENDING_ROWS,
	...KEPT_ENDING_ROWS,
	...LIST_ENDING_ROWS,
	...NUMBER_ROWS,
	...STRUCTURE_ROWS,
	...EMPTIED_ROWS,
	...BLANKED_ROWS,
	...TODO_BOX_ROWS,
	...RUN_ROWS,
	...PLAIN_ROWS,
	...LINE_ROWS,
	...TODO_ROWS,
	...BODY_ROWS,
	...SEAM_ROWS
];
