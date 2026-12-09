// @vitest-environment jsdom
// Two blocks a removal leaves touching keep the readings the fix-up's join question gives them, and
// an end block taken whole goes with its line. Miss-analysis: the laws hold bytes, not the blocks
// they read as, and the pair a removal uncovers had rows on the structural route only.
import { describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import { editRange } from '#lib/range-edit/edit-range.js';
import { rangeOf, unmark } from './named-rows';
import { checkHost } from './test-host';

const kinds = (nodes: readonly NodeView[]): string =>
	nodes.map((n) => (n.children ? `${n.kind}(${kinds(n.children)})` : n.kind)).join(' ');

const ROWS: [name: string, marked: string, left: string, blocks: string][] = [
	[
		'an HTML block a blank line ends',
		'<div>\nx\n</div>⟦\n\nal⟧pha\n',
		'<div>\nx\n</div>\n\npha\n',
		'htmlBlock paragraph'
	],
	['from inside its text', '<div>\nx⟦\n\nal⟧pha\n', '<div>\nx\n\npha\n', 'htmlBlock paragraph'],
	[
		'into a heading',
		'<div>\nx\n</div>⟦\n\n# He⟧ad\n',
		'<div>\nx\n</div>\n\n# ad\n',
		'htmlBlock heading'
	],
	[
		'inside a quote, out of it',
		'> <div>\n> x⟦\n\nal⟧pha\n',
		'> <div>\n> x\n\npha\n',
		'blockquote(htmlBlock) paragraph'
	],
	[
		'inside a quote, the tail in it too',
		'> <div>\n> x⟦\n>\n> al⟧pha\n',
		'> <div>\n> x\n>\n> pha\n',
		'blockquote(htmlBlock paragraph)'
	],
	[
		'an HTML comment, closed on its line, keeps no blank line',
		'<!-- c -->⟦\n\nal⟧pha\n',
		'<!-- c -->\npha\n',
		'htmlBlock paragraph'
	],
	[
		'a definition with no title yet',
		'[x]: /u⟦\n\nx⟧"t"\n',
		'[x]: /u\n\n"t"\n',
		'linkReferenceDefinition paragraph'
	],
	[
		'a table, its last row',
		'| a |\n| - |\n| 1 |⟦\n\nal⟧pha\n',
		'| a |\n| - |\n| 1 |\n\npha\n',
		'table(tableRow(tableCell) tableRow(tableCell)) paragraph'
	],
	[
		'a code block to the end of a rule adds no line ending',
		'```\nx\n```⟦\n\n---⟧\n\nb\n',
		'```\nx\n```\n\nb\n',
		'fencedCode paragraph'
	],
	[
		'an HTML block to the end of a rule adds no line ending either',
		'<div>\nx\n</div>⟦\n\n---⟧\n\nb\n',
		'<div>\nx\n</div>\n\nb\n',
		'htmlBlock paragraph'
	],
	[
		'a code block keeps its closer and no blank line',
		'```\nx⟦\n```\n\nal⟧pha\n',
		'```\nx\n```\npha\n',
		'fencedCode paragraph'
	],
	[
		'a rule a heading parted from the paragraph above',
		'a\n⟦# h⟧\n---\n',
		'a\n\n---\n',
		'paragraph thematicBreak'
	],
	[
		'the same, from the paragraph’s end',
		'a⟦\n# h⟧\n---\n',
		'a\n\n---\n',
		'paragraph thematicBreak'
	],
	[
		'a table a heading parted from the paragraph above, which it interrupts',
		'a⟦\n# h⟧\n| A | B |\n| - | - |\n',
		'a\n| A | B |\n| - | - |\n',
		'paragraph table(tableRow(tableCell tableCell))'
	],
	[
		'a rule a heading parted inside a quote',
		'> a\n> ⟦# h⟧\n> ---\n',
		'> a\n>\n> ---\n',
		'blockquote(paragraph thematicBreak)'
	],
	[
		'a table a range out of a quote parted from it',
		'> a⟦b\n\n# h⟧\n| A |\n| - |\n',
		'> a\n\n| A |\n| - |\n',
		'blockquote(paragraph) table(tableRow(tableCell))'
	],
	[
		'a tail taking a heading’s place under a table',
		'| a |\n| - |\n⟦# h\n\nal⟧pha\n',
		'| a |\n| - |\n\npha\n',
		'table(tableRow(tableCell)) paragraph'
	],
	[
		'a tail taking a heading’s place under prose stays apart, as it stood from the heading',
		'a\n⟦# h\n\nal⟧pha\n',
		'a\n\npha\n',
		'paragraph paragraph'
	],
	[
		'an ordered list the range shortened, numbered on, stays apart from the paragraph',
		'p⟦p\n\n8. aa\n9. b⟧b\n10. cc\n',
		'pb\n\n8. cc\n',
		'paragraph list(listItem(paragraph))'
	],
	// Miss-analysis: each lower block above held the range's end, so none stood untouched under a
	// block the range took whole, nor flush under one it entered.
	[
		'a paragraph flush under a heading the range took runs on into the paragraph above',
		'a⟦\n# h⟧\nb\n',
		'a\nb\n',
		'paragraph'
	],
	[
		'the same under a quote runs on into the quote',
		'> q⟦\n# h⟧\np\n',
		'> q\np\n',
		'blockquote(paragraph)'
	],
	[
		'a quote flush under the text joined out of it stands, with no blank line added',
		'alpha ⟦bravo\n\n> Ithaka\n> By ⟧C\n> > inner\n',
		'alpha C\n> > inner\n',
		'paragraph blockquote(blockquote(paragraph))'
	],
	[
		'a code block entered flush under a list item keeps its opening line, outside the list',
		'- a⟦\n```\nx⟧\n```\n',
		'- a\n```\n\n```\n',
		'list(listItem(paragraph)) fencedCode'
	],
	// Miss-analysis: no row started in a block's text and took the blank line under it, so a block
	// left flush under the start's ran on into it and nothing failed.
	[
		'the start keeps the blank line the range took, over a heading',
		'a⟦ b\n\n## h⟧\nc d\n',
		'a\n\nc d\n',
		'paragraph paragraph'
	],
	[
		'the same in a quote',
		'> a⟦ *b\n\n## h⟧\nc* d\n',
		'> a\n\nc* d\n',
		'blockquote(paragraph) paragraph'
	],
	[
		'the same in an item',
		'- a⟦ b\n\n## h⟧\nc d\n',
		'- a\n\nc d\n',
		'list(listItem(paragraph)) paragraph'
	],
	['the same over a fence', 'a⟦ b\n\n```\nx\n```⟧\nc d\n', 'a\n\nc d\n', 'paragraph paragraph'],
	[
		'the same where the range ends on an empty line',
		'a\n\nb⟦*foo*\n\n⟧\nc\n',
		'a\n\nb\n\nc\n',
		'paragraph paragraph paragraph'
	],
	[
		'an empty line of spaces makes no hard break',
		'a\r\n\r\nb⟦*foo*\r\n\r\n⟧  \r\nc\r\n',
		'a\r\n\r\nb  \r\n\r\nc\r\n',
		'paragraph paragraph paragraph'
	],
	[
		'an empty quote line likewise',
		'> a\n>\n> b⟦*foo*\n>\n> ⟧\n> c\n',
		'> a\n>\n> b\n>\n> c\n',
		'blockquote(paragraph paragraph paragraph)'
	],
	['a start flush over the heading still runs on', 'a⟦ b\n## h⟧\nc d\n', 'a\nc d\n', 'paragraph'],
	[
		'a blank line further into the range is not the start’s',
		'a⟦ b\n## h\n\nmid\n## k⟧\nc d\n',
		'a\nc d\n',
		'paragraph'
	],
	['the end’s rest still joins', 'alpha ⟦bravo\n\ncharlie ⟧delta\n', 'alpha delta\n', 'paragraph'],
	[
		'a heading’s rest joins, and the start keeps its blank line under it',
		'a⟦ b\n\n## ⟧h\nc d\n',
		'ah\n\nc d\n',
		'paragraph paragraph'
	],
	[
		'a rest the range took the blank line above stays apart from the block above',
		'first\n⟦***\n\npa⟧ra\n',
		'first\n\nra\n',
		'paragraph paragraph'
	],
	[
		'a rest flush under a divider flush under the block above runs on',
		'first\n⟦***\npa⟧ra\n',
		'first\nra\n',
		'paragraph'
	],
	// Miss-analysis: every pair here read the same alone and under the blocks above it; none stood
	// under a definition whose title had started, which reads the pair into itself.
	[
		'code and the line that closes a started title stay apart',
		"[a]: /u\n    'code\n⟦# h\n⟧text\nend'\n",
		"[a]: /u\n    'code\n\ntext\nend'\n",
		'linkReferenceDefinition indentedCode paragraph'
	],
	[
		'the same, from the code’s end',
		"[a]: /u\n    'code⟦\n# h⟧\ntext\nend'\n",
		"[a]: /u\n    'code\n\ntext\nend'\n",
		'linkReferenceDefinition indentedCode paragraph'
	],
	[
		'the same inside a quote',
		"> [a]: /u\n>     'code\n> ⟦# h\n> ⟧text\n> end'\n",
		"> [a]: /u\n>     'code\n>\n> text\n> end'\n",
		'blockquote(linkReferenceDefinition indentedCode paragraph)'
	],
	[
		'two paragraphs under a title on its own line stay apart',
		"[a]: /u\n'title\n⟦# h\n⟧text\nend'\n",
		"[a]: /u\n'title\n\ntext\nend'\n",
		'linkReferenceDefinition paragraph paragraph'
	],
	[
		'a definition and a paragraph under a definition that waits stay apart',
		"[a]: /u\n    'code\n[b]: /v\n⟦# h\n⟧end'\n",
		"[a]: /u\n    'code\n[b]: /v\n\nend'\n",
		'linkReferenceDefinition indentedCode linkReferenceDefinition paragraph'
	],
	[
		'a title the upper definition starts itself folds in, as the pair reads',
		'[a]: /u\n⟦# h\n⟧"t"\n',
		'[a]: /u\n"t"\n',
		'linkReferenceDefinition'
	],
	[
		'a blank line above the upper block ends the wait',
		"[a]: /u\n    'code\n\nx\n⟦# h\n⟧text\nend'\n",
		"[a]: /u\n    'code\n\nx\ntext\nend'\n",
		'linkReferenceDefinition indentedCode paragraph'
	]
];

describe('the join a removal leaves', () => {
	for (const mode of ['source', 'live'] as const) {
		for (const gesture of ['backspace', 'delete', 'cut'] as const) {
			it.each(ROWS)(`${mode}, ${gesture}: %s`, (_, marked, left, blocks) => {
				const host = checkHost();
				const got = editRange(unmark(marked), rangeOf(marked), gesture, mode, host);
				expect(got.source).toBe(left);
				expect(kinds(host.read(got.source).children)).toBe(blocks);
			});
		}
	}
});
