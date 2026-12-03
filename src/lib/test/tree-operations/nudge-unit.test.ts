// Which block a one-step move takes: the nearest enclosing unit with a sibling on its side.
// Miss-analysis: every resolver row asked for the nearest unit alone, never for a block with
// nothing to trade places with, so a quote's only child and a note's body moved nothing.
import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { resolveNudgeUnit } from '#lib/tree-operations/reorder-unit.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { testChromeContainer } from '#lib/test/harness/test-kinds.js';

const at = (parentPath: number[], index: number, escalated: boolean) => ({
	unit: { parentPath, index, scope: parentPath.length === 0 ? 'document' : 'container' },
	escalated
});

describe('resolveNudgeUnit over built-in containers', () => {
	const rows: [string, string, number[], -1 | 1, ReturnType<typeof at> | null][] = [
		['a top-level block moves itself', 'a\n\nb\n', [0], 1, at([], 0, false)],
		['the first block up moves nothing', 'a\n\nb\n', [0], -1, null],
		["a quote's only child moves the quote down", '> q\n\npara\n', [0, 0], 1, at([], 0, true)],
		["a quote's only child moves the quote up", 'para\n\n> q\n', [1, 0], -1, at([], 1, true)],
		["a quote's last child moves the quote", '> a\n>\n> b\n\npara\n', [0, 1], 1, at([], 0, true)],
		["a quote's first child trades places inside", '> a\n>\n> b\n', [0, 0], 1, at([0], 0, false)],
		['a last child with no sibling anywhere moves nothing', '> a\n>\n> b\n', [0, 1], 1, null],
		[
			'a quote in a quote climbs to the outer quote',
			'> > q\n\npara\n',
			[0, 0, 0],
			1,
			at([], 0, true)
		],
		['a list item trades places in its list', '- a\n- b\n', [0, 0, 0], 1, at([0], 0, false)],
		['a lone item moves its list', '- a\n\npara\n', [0, 0, 0], 1, at([], 0, true)],
		["a list's last item moves the list", '- a\n- b\n\npara\n', [0, 1, 0], 1, at([], 0, true)],
		[
			'a nested lone item moves the item holding it',
			'- a\n  - b\n- c\n',
			[0, 0, 1, 0, 0],
			1,
			at([0], 0, true)
		],
		[
			'a cell climbs past its table to the quote',
			'> | a |\n> | - |\n> | 1 |\n\npara\n',
			[0, 0, 0, 0],
			1,
			at([], 0, true)
		]
	];
	for (const [name, source, path, dir, expected] of rows) {
		it(name, () => {
			expect(resolveNudgeUnit(parse(source), path, dir)).toEqual(expected);
		});
	}
});

describe('resolveNudgeUnit over an opaque container', () => {
	// TOP, then a container whose child 0 is its title row, then BOTTOM.
	function boxed(body: CstNode[]): Document {
		const { container, chrome } = testChromeContainer('nudge-box', 'nudge-box-title');
		const box: CstNode = {
			kind: container,
			leadingTrivia: '',
			raw: '',
			children: [{ kind: chrome, leadingTrivia: '', raw: '\n' }, ...body]
		};
		const para = (raw: string): CstNode => ({ kind: 'paragraph', leadingTrivia: '', raw });
		return {
			kind: 'document',
			prefix: '',
			children: [para('TOP\n'), box, para('BOTTOM\n')],
			suffix: ''
		};
	}
	const body = (...raws: string[]): CstNode[] =>
		raws.map((raw) => ({ kind: 'paragraph', leadingTrivia: '', raw }));

	it('a body child, even one with siblings, moves the box whole', () => {
		const doc = boxed(body('one\n', 'two\n', 'three\n'));
		expect(resolveNudgeUnit(doc, [1, 2], 1)).toEqual(at([], 1, true));
		expect(resolveNudgeUnit(doc, [1, 2], -1)).toEqual(at([], 1, true));
	});

	it('the title row moves the box whole', () => {
		expect(resolveNudgeUnit(boxed(body('one\n')), [1, 0], -1)).toEqual(at([], 1, true));
	});

	it('a quote inside the body trades its own children before the box moves', () => {
		const quote: CstNode = {
			kind: 'blockquote',
			leadingTrivia: '',
			raw: '',
			metadata: { quoteDepth: 1 },
			children: body('a\n', 'b\n')
		};
		const doc = boxed([quote]);
		expect(resolveNudgeUnit(doc, [1, 1, 0], 1)).toEqual(at([1, 1], 0, false));
		expect(resolveNudgeUnit(doc, [1, 1, 1], 1)).toEqual(at([], 1, true));
	});
});
