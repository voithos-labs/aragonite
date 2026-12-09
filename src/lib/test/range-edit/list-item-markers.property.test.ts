// @vitest-environment jsdom
// The renumber walk reads an ordered item's start and marker without laying the item out; both
// must be what laying it out reads, in any container and any spelling of the list.
// Miss-analysis: the renumber rows drew top-level and quoted lists, so a reading that held only
// where a list's bytes are its own (no alert, box, details or footnote around it) would pass.
// Miss-analysis, the tab containers: every indent was spaces, so a marker placed by its column in
// the item's raw, which a tab the container spends part of moves, passed.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { NodeView } from '#lib/core/node-views.js';
import { metadataIfKind } from '#lib/core/nodes.js';
import { readAsOpened } from '#lib/schema/opened-reading.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import { documentLayout, type LaidBlock } from '#lib/range-edit/layout.js';
import { markerAt } from '#lib/range-edit/list-numbers.js';
import { freshOrFixedSeed } from '#lib/test/invariants/arbitraries/index.js';
import { testReading } from './test-host';

const PARAMS = { numRuns: 300, seed: freshOrFixedSeed(4890) } as const;

/** An ordered item's marker read off its laid first line, inside that line's marker. */
function laidMarker(source: string, item: LaidBlock) {
	const line = item.lineAt!(item.from);
	const digits = /^[ \t]*(\d+)/.exec(source.slice(line.from, line.markerTo));
	if (!digits) return null;
	const from = line.from + digits[0].length - digits[1].length;
	return { number: Number(digits[1]), from, to: from + digits[1].length };
}

const arbItem = fc.record({
	number: fc.oneof(fc.integer({ min: 0, max: 12 }), fc.constantFrom(9, 99, 100, 999999999)),
	text: fc.constantFrom('aa', '', '[ ] task', 'x  y', '2. not a list'),
	more: fc.constantFrom(null, 'indented', 'lazy', 'sublist')
});

const arbList = fc.record({
	items: fc.array(arbItem, { minLength: 1, maxLength: 4 }),
	delimiter: fc.constantFrom('.', ')'),
	indent: fc.constantFrom('', ' ', '   '),
	loose: fc.boolean()
});

type ListShape = typeof arbList extends fc.Arbitrary<infer T> ? T : never;

/** The list written at column zero, its lines unended. */
function listLines({ items, delimiter, indent, loose }: ListShape): string[] {
	const lines: string[] = [];
	for (const [i, item] of items.entries()) {
		if (loose && i > 0) lines.push('');
		const marker = `${indent}${item.number}${delimiter} `;
		lines.push(marker + item.text);
		const pad = ' '.repeat(marker.length);
		if (item.more === 'indented') lines.push(pad + 'more');
		if (item.more === 'lazy') lines.push('lazy');
		if (item.more === 'sublist') lines.push(pad + '1. sub', pad + '2. sub');
	}
	return lines;
}

const CONTAINERS: Record<string, (lines: string[]) => string[]> = {
	none: (lines) => lines,
	quote: (lines) => lines.map((l) => (l === '' ? '>' : `> ${l}`)),
	'bullet item': (lines) => ['- top', ...lines.map((l) => (l === '' ? '' : `  ${l}`))],
	// The item spends part of the tab, so the list's raw holds spaces where its bytes hold a tab.
	'bullet item, tab': (lines) => ['- top', ...lines.map((l) => (l === '' ? '' : `\t${l}`))],
	'bullet item, space and tab': (lines) => [
		'- top',
		...lines.map((l) => (l === '' ? '' : ` \t${l}`))
	],
	'nested bullet items, tabs': (lines) => [
		'- a',
		'\t- top',
		...lines.map((l) => (l === '' ? '' : `\t\t${l}`))
	],
	'ordered item, tab': (lines) => ['1. top', ...lines.map((l) => (l === '' ? '' : `\t${l}`))],
	'quoted bullet item, tab': (lines) => [
		'> - top',
		...lines.map((l) => (l === '' ? '>' : `>\t${l}`))
	],
	alert: (lines) => ['> [!NOTE]', ...lines.map((l) => (l === '' ? '>' : `> ${l}`))],
	box: (lines) => [':::note', ...lines, ':::'],
	details: (lines) => ['<details>', '<summary>s</summary>', '', ...lines, '', '</details>'],
	footnote: (lines) => ['[^1]: top', '', ...lines.map((l) => (l === '' ? '' : `    ${l}`))]
};

/** Every ordered list item in the tree, by path. */
function orderedItems(nodes: readonly NodeView[], prefix: number[] = []): number[][] {
	return nodes.flatMap((node, i) => {
		const path = [...prefix, i];
		const inner = node.children ? orderedItems(node.children, path) : [];
		const own = metadataIfKind(node, 'list')?.ordered
			? (node.children ?? []).map((_, j) => [...path, j])
			: [];
		return [...own, ...inner];
	});
}

describe('an ordered item read where it starts', () => {
	for (const [name, wrap] of Object.entries(CONTAINERS)) {
		it(`is the item laid out, in ${name}`, () => {
			const reading = testReading();
			let seen = 0;
			fc.assert(
				fc.property(arbList, fc.constantFrom('\n', '\r\n'), (list, eol) => {
					const source = wrap(listLines(list)).join(eol) + eol;
					const tree = readAsOpened(source, { grammar: reading.grammar, scope: 'document' });
					const layout = documentLayout(measured(tree));
					const paths = orderedItems(tree.children);
					seen += paths.length;
					for (const path of paths) {
						const laid = layout.block(path)!;
						const raw = blockNodeAt(tree, path)!.raw;
						const byteAt = (offset: number) => layout.rawByteOf(path, offset)!;
						expect(byteAt(0)).toBe(laid.from);
						expect(markerAt(raw, byteAt)).toEqual(laidMarker(source, laid));
					}
				}),
				PARAMS
			);
			expect(seen).toBeGreaterThan(0);
		});
	}
});
