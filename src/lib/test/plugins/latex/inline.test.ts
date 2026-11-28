// @vitest-environment jsdom
import { beforeEach, describe, it, expect } from 'vitest';
import { serialize, parseInline, type CstNode, type InlineNode } from '#lib';
import { computeInlineContent } from '#lib/core/inline/index.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { buildCoreInlineWidget, getInlineWidgetEditing } from '#lib/core/inline/inline-widgets.js';
import { latex } from '#packages/latex/src/index.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';

const MATH = 'latex/math';
const isMath = (n: InlineNode) => n.kind === MATH;

/** An editor running latex reads with this; made per row, since the suite's reset after each row
 *  drops what an install held. */
let math: GrammarView;
beforeEach(() => {
	math = listGrammar([latex], ({ cause }) => {
		throw cause;
	}).grammar as GrammarView;
});

const mathNodesIn = (raw: string) =>
	parseInline(raw, 0, raw.length, undefined, math).filter(isMath);

// Recognition starts only once the plugin registers the `$` trigger: without it the scanner
// leaves `$` as literal text, exactly as plain GFM does.
describe('inline math is dormant where latex is not listed', () => {
	it('leaves $x$ as plain text in an editor without it', () => {
		expect(parseInline('$x$', 0, 3)).toEqual([{ kind: 'text', start: 0, end: 3, text: '$x$' }]);
	});
});

// `$` flanking: no whitespace inside either delimiter, no digit after the closer, no pure number.
// Miss-analysis: no case paired a digit opener with a valid closer or held a non-breaking space.
describe('$ flanking recognition', () => {
	const cases: Array<[string, boolean]> = [
		['$x$', true],
		['$x^2$', true],
		['$10^5$', true],
		['$3x$', true],
		['$5-2$', true],
		['$ x$', false],
		['$x $', false],
		['$5', false],
		['$5 and $10', false],
		// A span that is only a number is money; the range needs the closer's digit guard.
		['$5$', false],
		['$1,000$', false],
		['$5.00$', false],
		['$10-$20', false],
		['$x$5', false],
		['a$b', false],
		// A tab or a line break is Markdown whitespace, the same as a space.
		['$\tx$', false],
		['$x\n$', false]
	];
	for (const [raw, recognized] of cases) {
		it(`${raw} → ${recognized ? 'math' : 'no math'}`, () => {
			expect(mathNodesIn(raw).length > 0).toBe(recognized);
		});
	}

	// The flanking rule reads Unicode whitespace, as emphasis does, so French prices stay prose.
	it('reads a non-breaking space beside either delimiter as whitespace', () => {
		expect(mathNodesIn('$\u00a0x$')).toHaveLength(0);
		expect(mathNodesIn('$x\u00a0$')).toHaveLength(0);
	});

	// Miss-analysis: the cases drew only ASCII and the non-breaking space, never a character where
	// JS `\s` and Markdown's Unicode whitespace disagree.
	for (const ch of [' ', ' ', '　', '\u000b', ' ', '﻿', '​']) {
		const code = `U+${ch.codePointAt(0)?.toString(16).padStart(4, '0')}`;
		it(`reads ${code} beside a delimiter as emphasis does`, () => {
			const emphasis = parseInline(`*${ch}x*`, 0, 3 + ch.length).some((n) => n.kind === 'emphasis');
			expect(mathNodesIn(`$${ch}x$`).length > 0).toBe(emphasis);
			expect(mathNodesIn(`$x${ch}$`).length > 0).toBe(emphasis);
		});
	}

	it('spans the full $…$ with start at the open $', () => {
		const [node] = mathNodesIn('a $x^2$ b');
		expect(node).toMatchObject({ start: 2, end: 7 });
	});
});

/**
 * These read the span, which the count above cannot: a match may swallow the prose before it.
 * Miss-analysis: no case put two `$` runs in one line with prose between them.
 */
describe('a claim ends at the first later $, or not at all', () => {
	const spansOf = (raw: string) => mathNodesIn(raw).map((n) => [n.start, n.end]);

	const claims: Array<[string, number[][]]> = [
		['It costs $5 and the ratio is $x$.', [[29, 32]]],
		['We paid $20 for $n$ shards.', [[16, 19]]],
		['Budget $5, formula $x^2$ here.', [[19, 24]]],
		['$5 and $10, plus $x$', [[17, 20]]],
		['costs $9 and $x$', [[13, 16]]],
		// The closer's digit guard declines at `$x$`; the retry from the next `$` must not then
		// reach across the prose to `$y$`'s closer.
		['$x$5 and $y$', [[9, 12]]],
		// A space before a `$` ends the attempt where it stands: `$a` stays literal.
		['$a $b$', [[3, 6]]],
		// Miss-analysis: no price used the non-breaking space a French keyboard types before `$`.
		['Prix : 5\u00a0$, puis 10\u00a0$.', []]
	];
	for (const [raw, spans] of claims) {
		it(`${raw} → ${JSON.stringify(spans)}`, () => {
			expect(spansOf(raw)).toEqual(spans);
		});
	}
});

describe('inline math round-trip', () => {
	it('serializes $x$ byte-for-byte', () => {
		expect(serialize(parse('$x$'))).toBe('$x$');
	});

	it('recognizes $x$ through the real parse path', () => {
		const paragraph = parse('$x$', { grammar: math }).children[0];
		const claims = computeInlineContent(paragraph, undefined, math).filter(isMath);
		expect(claims).toHaveLength(1);
		expect(claims[0]).toMatchObject({ start: 0, end: 3 });
	});
});

// A directive's prose reaches the same recognizer a top-level paragraph does, so both agree.
describe('a directive container reaches the same recognizer', () => {
	beforeEach(() => {
		useFixturePlugins([admonitions]);
	});

	// The rows read the plugins listed above; a list lost on the way would leave them green.
	it('reads with the plugins it lists', () => {
		expect(parse(':::note\nx\n:::\n').children[0].kind).toBe('admonitions/admonition');
	});

	const PROSE = 'One part in $10^5$ here.\n';
	const mathIn = (node: CstNode) => computeInlineContent(node, undefined, math).filter(isMath);

	it('answers for a `:::tip` body exactly as for a top-level paragraph', () => {
		const body = parse(`:::tip Measure\n${PROSE}:::\n`).children[0].children?.[1];
		expect(body?.kind).toBe('paragraph');
		const inDirective = mathIn(body!);
		expect(inDirective).toEqual(mathIn(parse(PROSE, { grammar: math }).children[0]));
		expect(inDirective).toHaveLength(1);
	});
});

// Math renders through a view, so the render layer builds the shell (asserted in the e2e); a
// unit test can still pin the reveal-source policy and the dispatch.
describe('math widget dispatch', () => {
	it('a view kind builds nothing without the widget pool, and takes its shell verbatim', () => {
		const node = { kind: MATH, start: 0, end: 3 } as InlineNode;
		// No pool → null (the render layer falls back to the raw span).
		expect(buildCoreInlineWidget(node, '$x$', { grammar: math })).toBeNull();
		const portal = document.createElement('span');
		expect(
			buildCoreInlineWidget(node, '$x$', {
				acquireViewWidget: () => portal,
				grammar: math
			})
		).toBe(portal);
	});

	// `revealSource` is what the widget-interaction code reads to swap the rendered math
	// for its editable source; its exact shape is pinned here.
	it('registers the reveal-source editing policy', () => {
		const policy = getInlineWidgetEditing(MATH as InlineNode['kind'], math);
		expect(policy).toMatchObject({
			revealSource: true,
			deleteGranularity: 'select-then-delete',
			claimsActivationClick: false
		});
		expect(policy?.onEdge).toBeUndefined();
		expect(policy?.revealOn).toBeUndefined();
	});

	// The span bounds a caret entering the source, and is where a click the glyph measurement
	// cannot answer for goes; either way the caret stays inside the `$` delimiters.
	it('reports its content span inside the `$` delimiters', () => {
		const span = getInlineWidgetEditing(MATH as InlineNode['kind'], math)?.revealContentSpan;
		expect(span?.('$x^2$')).toEqual({ start: 1, end: 4 });
		expect(span?.('$a$')).toEqual({ start: 1, end: 2 });
		// Too short to hold delimiters plus content: no span rather than a nonsense one.
		expect(span?.('$')).toBeNull();
	});
});
