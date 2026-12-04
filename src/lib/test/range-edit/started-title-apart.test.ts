// @vitest-environment jsdom
// Miss-analysis: the started-title rows removed a block under a container with the lower side
// untouched, and the one that emptied the lower block ran at the top level only.
import { describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import { removalOf } from '#lib/range-edit/edit-range.js';
import { rangeOf, unmark } from './named-rows';
import { checkHost } from './test-host';

const kinds = (nodes: readonly NodeView[]): string =>
	nodes.map((n) => (n.children ? `${n.kind}(${kinds(n.children)})` : n.kind)).join(' ');

/** Lines under a definition whose title has started, the range emptying the heading below it. */
const SHAPES: [name: string, lines: string[], blocks: string][] = [
	[
		'a definition below',
		['[a]: /u', "    'co⟦de", '# h⟧', '[b]: /v', "end'"],
		'linkReferenceDefinition indentedCode linkReferenceDefinition paragraph'
	],
	[
		'a paragraph below',
		['[a]: /u', "    'co⟦de", '# h⟧', 'text', "end'"],
		'linkReferenceDefinition indentedCode paragraph'
	]
];

const PLACES: [place: string, first: string, rest: string, wrap: (blocks: string) => string][] = [
	['at the top level', '', '', (b) => b],
	['in a quote', '> ', '> ', (b) => `blockquote(${b})`],
	['in a list item', '- ', '  ', (b) => `list(listItem(${b}))`]
];

describe('a removal under a started title parts the blocks it leaves touching, in any container', () => {
	for (const [name, lines, blocks] of SHAPES)
		for (const [place, first, rest, wrap] of PLACES)
			for (const mode of ['source', 'live'] as const)
				it(`${name}, ${place}, ${mode}`, () => {
					const marked = lines.map((l, i) => (i === 0 ? first : rest) + l + '\n').join('');
					const host = checkHost();
					const left = removalOf(unmark(marked), rangeOf(marked), 'cut', mode, host).source;
					expect(kinds(host.read(left).children)).toBe(wrap(blocks));
				});
});
