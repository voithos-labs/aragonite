// @vitest-environment jsdom
// Miss-analysis: the depth pins stopped at the renderer and the offset walk, never the walks after.
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { describe, expect, it } from 'vitest';
import type { CstNode, InlineNode } from '../../core/nodes';
import { parse, MAX_NESTING_DEPTH } from '../../core/parser';
import { inlineDescendants, parseInline } from '../../core/inline';
import { flattenInlineWidgets } from '../../core/inline/inline-widgets';
import { definitionsOf } from '../../core/inline/scan/definitions';
import { CONTENT_VISIBILITY, visibleRuns, renderedText } from '../../core/inline/visibility';
import { handlerGrammar } from '#lib/test/harness/inline-handlers.js';
import { renderOptions } from '../harness/fixture-grammar';

// Assumes the default V8 stack; raising `--stack-size` turns these pins green against a
// recursive walk.
const MODEL_DEPTH = 32_000;

/**
 * A `strong` chain around `leaf`, over the `**`-run source it parses from. Built rather than
 * parsed: the parse is quadratic in the delimiter run and the walks are the subject here.
 */
function nestedStrong(
	depth: number,
	leaf: (start: number, end: number) => InlineNode
): { nodes: InlineNode[]; raw: string } {
	const raw = '**'.repeat(depth) + 'ab' + '**'.repeat(depth);
	let node = leaf(2 * depth, 2 * depth + 2);
	for (let level = depth - 1; level >= 0; level--) {
		node = { kind: 'strong', start: 2 * level, end: raw.length - 2 * level, children: [node] };
	}
	return { nodes: [node], raw };
}

const textLeaf = (start: number, end: number): InlineNode => ({
	kind: 'text',
	start,
	end,
	text: 'ab'
});

describe('inline tree walks at input-controlled nesting depth', () => {
	it('yields a declined node without its children', () => {
		const { nodes } = nestedStrong(3, textLeaf);
		const starts = [...inlineDescendants(nodes, (node) => node.start !== 2)].map((n) => n.start);
		expect(starts).toEqual([0, 2]);
	});

	it('walks a construct chain past the recursion ceiling, in source order', () => {
		const { nodes } = nestedStrong(MODEL_DEPTH, textLeaf);
		const starts = [...inlineDescendants(nodes)].map((node) => node.start);

		expect(starts).toHaveLength(MODEL_DEPTH + 1);
		expect(starts.findIndex((start, level) => start !== 2 * level)).toBe(-1);
	});

	it('flattens widgets past the recursion ceiling, in document order', () => {
		const { nodes, raw } = nestedStrong(MODEL_DEPTH, (start, end) => ({
			kind: 'image',
			start,
			end,
			alt: '',
			url: 'u'
		}));
		const trailing: InlineNode = { kind: 'image', start: raw.length, end: raw.length, url: 'u' };

		expect(
			flattenInlineWidgets([...nodes, trailing], raw, defaultGrammarView).map((n) => n.start)
		).toEqual([2 * MODEL_DEPTH, raw.length]);
	});

	// A recognizer may build any tree, so a plugin handler's claim record inherits the depth its
	// author chose.
	it('marks an inline syntax handler-created chain past the recursion ceiling', () => {
		const raw = 'Q' + 'x'.repeat(2 * MODEL_DEPTH + 2);
		const recognizer = (_source: string, pos: number, end: number): InlineNode => {
			let node: InlineNode = { kind: 'text', start: pos + MODEL_DEPTH, end: end - MODEL_DEPTH };
			for (let level = MODEL_DEPTH - 1; level >= 0; level--) {
				node = { kind: 'strong', start: pos + level, end: end - level, children: [node] };
			}
			return node;
		};
		const grammar = handlerGrammar([{ kind: 'chain', prefix: 'Q', recognizer }]);

		const claimed = parseInline(raw, 0, raw.length, undefined, grammar);
		let deepest = claimed[0];
		while (deepest.children?.[0]) deepest = deepest.children[0];

		expect(deepest.syntaxClaim).toMatchObject({ prefix: 'Q' });
		// Membership, not just reach: every node of the chain carries the claim.
		const stamped = [...inlineDescendants(claimed)].filter((node) => node.syntaxClaim);
		expect(stamped).toHaveLength(MODEL_DEPTH + 1);
	});

	// Block nesting is capped where inline nesting is not, so the deepest tree the parser will
	// build is this walk's whole range — the pin is that the cap and the walk stay paired.
	it('resolves a reference defined at the deepest container the parser builds', () => {
		const source = '>'.repeat(MAX_NESTING_DEPTH - 1) + ' [a]: /u\n';
		const doc = parse(source, { scope: 'document' });

		expect(definitionsOf(doc.children as CstNode[]).resolve('a')).toEqual({ url: '/u' });
	});

	// `renderedText` reads through `visibleRuns`, whose depth pin is `inline-walk-nesting.deep.test.ts`.
	it('reads the visible text as the fold of its runs', () => {
		const raw = '**ab**';
		const { nodes } = nestedStrong(1, textLeaf);
		const visible = visibleRuns(nodes, raw, CONTENT_VISIBILITY, renderOptions())
			.filter((run) => run.visible)
			.map((run) => run.text)
			.join('');

		expect(visible).toBe('ab');
		expect(renderedText(nodes, raw, CONTENT_VISIBILITY, renderOptions())).toBe(visible);
	});
});
