// Which block a one-step move takes: the nearest enclosing unit with a sibling on its side.
// Miss-analysis: every resolver row asked for the nearest unit alone, never for a block with
// nothing to trade places with, so a quote's only child and a note's body moved nothing.
import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { resolveNudgeUnit, type NudgeMove } from '#lib/tree-operations/reorder-unit.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { testChromeContainer } from '#lib/test/harness/test-kinds.js';

/** The unit a one-step move takes, or the move itself where it is no single unit. */
const unitOf = (move: NudgeMove | null) =>
	move?.kind === 'reorder' && !move.group ? move.unit : move;

const at = (parentPath: number[], index: number) => ({
	parentPath,
	index,
	scope: parentPath.length === 0 ? 'document' : 'container'
});

describe('resolveNudgeUnit over built-in containers', () => {
	const rows: [string, string, number[], -1 | 1, ReturnType<typeof at> | null][] = [
		['a top-level block moves itself', 'a\n\nb\n', [0], 1, at([], 0)],
		['the first block up moves nothing', 'a\n\nb\n', [0], -1, null],
		["a quote's only child moves the quote down", '> q\n\npara\n', [0, 0], 1, at([], 0)],
		["a quote's only child moves the quote up", 'para\n\n> q\n', [1, 0], -1, at([], 1)],
		["a quote's last child moves the quote", '> a\n>\n> b\n\npara\n', [0, 1], 1, at([], 0)],
		["a quote's first child trades places inside", '> a\n>\n> b\n', [0, 0], 1, at([0], 0)],
		['a last child with no sibling anywhere moves nothing', '> a\n>\n> b\n', [0, 1], 1, null],
		['a quote in a quote climbs to the outer quote', '> > q\n\npara\n', [0, 0, 0], 1, at([], 0)],
		['a list item trades places in its list', '- a\n- b\n', [0, 0, 0], 1, at([0], 0)],
		['a lone item moves its list', '- a\n\npara\n', [0, 0, 0], 1, at([], 0)],
		["a list's last item moves the list", '- a\n- b\n\npara\n', [0, 1, 0], 1, at([], 0)],
		[
			'a nested lone item moves the item holding it',
			'- a\n  - b\n- c\n',
			[0, 0, 1, 0, 0],
			1,
			at([0], 0)
		],
		[
			'a cell climbs past its table to the quote',
			'> | a |\n> | - |\n> | 1 |\n\npara\n',
			[0, 0, 0, 0],
			1,
			at([], 0)
		]
	];
	for (const [name, source, path, dir, expected] of rows) {
		it(name, () => {
			expect(unitOf(resolveNudgeUnit(parse(source), path, dir))).toEqual(expected);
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
		expect(unitOf(resolveNudgeUnit(doc, [1, 2], 1))).toEqual(at([], 1));
		expect(unitOf(resolveNudgeUnit(doc, [1, 2], -1))).toEqual(at([], 1));
	});

	it('the title row moves the box whole', () => {
		expect(unitOf(resolveNudgeUnit(boxed(body('one\n')), [1, 0], -1))).toEqual(at([], 1));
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
		expect(unitOf(resolveNudgeUnit(doc, [1, 1, 0], 1))).toEqual(at([1, 1], 0));
		expect(unitOf(resolveNudgeUnit(doc, [1, 1, 1], 1))).toEqual(at([], 1));
	});
});

// A loose list's runs are one list to a move: an item at a run's edge trades places across the
// blank line, and the runs move together past the block beside them.
describe('resolveNudgeUnit over a loose list', () => {
	it("an item at its run's edge trades places with the next run's facing item", () => {
		const doc = parse('- a\n\n- b\n\n- c\n');
		expect(resolveNudgeUnit(doc, [1, 0, 0], 1)).toEqual({
			kind: 'swap',
			item: { listPath: [1], index: 0 },
			facing: { listPath: [2], index: 0 }
		});
		expect(resolveNudgeUnit(doc, [1, 0, 0], -1)).toMatchObject({
			kind: 'swap',
			facing: { listPath: [0], index: 0 }
		});
	});

	it('the last item of a tight run trades with the loose run below it, not its own run', () => {
		const doc = parse('- a\n- b\n\n- c\n');
		expect(resolveNudgeUnit(doc, [0, 1, 0], 1)).toMatchObject({
			kind: 'swap',
			item: { listPath: [0], index: 1 },
			facing: { listPath: [1], index: 0 }
		});
	});

	it("the whole list's last item moves every run past the block below", () => {
		const doc = parse('- a\n\n- b\n\npara\n');
		expect(resolveNudgeUnit(doc, [1, 0, 0], 1)).toEqual({
			kind: 'reorder',
			unit: { parentPath: [], index: 2, scope: 'document' },
			to: 0,
			group: { first: 0, last: 1 }
		});
	});

	it('a bullet list and an ordered list beside it are two lists', () => {
		const doc = parse('- a\n\n1. b\n');
		expect(unitOf(resolveNudgeUnit(doc, [0, 0, 0], 1))).toEqual(at([], 0));
	});
});
