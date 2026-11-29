// @vitest-environment jsdom
// Miss-analysis: nothing scanned an inline trigger in an editor that left its plugin out (GH #266).
// A plugin value's inline syntax, auto-pair, completer and widget reach only the editors listing
// it: each editor, `grammar(plugins)` and `check` read them from the one install of their own list
// (`schema/own-syntax.ts :: installOwnSyntax`). The listing grammar is built first in each row, so
// a table kept for the page would show in the editor built after it.
import { describe, expect, it } from 'vitest';
import { definePlugin, inline } from '#lib/plugin.js';
import { fencedBlock } from '#lib/components/block-makers/fenced-block.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import type { AnyInlineKind, InlineNode } from '#lib/core/nodes.js';
import { parseInline } from '#lib/core/inline/index.js';
import { inlineTable } from '#lib/core/inline/scan/inline-table.js';
import { renderInlineNodes } from '#lib/core/inline-render.js';
import { mintWidgetShell } from '#lib/core/inline/widget-shell.js';
import { resolveDelimiterAutoPair } from '#lib/components/blocks/text/delimiter-autopair.js';
import { completeLineOnType } from '#lib/schema/block-completions.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';

const FORMULA = 'maths/formula' as AnyInlineKind;
const TEXT = 'a $x$ b';

const maths = definePlugin({
	name: 'maths',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		inlines: [
			inline({
				name: 'formula',
				label: 'Formula',
				prefix: '$',
				sample: TEXT,
				match: /\$([^$\n]+)\$/,
				read: (m) => m[1],
				pair: true,
				widget: { delete: 'whole', arrows: 'over', click: 'none' },
				draw: () => ({})
			})
		],
		blocks: [
			fencedBlock({
				name: 'rule',
				label: 'Rule',
				fence: { open: /^%%%$/, close: '%%%' },
				sample: '%%%\nx\n%%%',
				insert: { none: 'a test block type' },
				complete: {
					on: 'typed',
					line: /^%%%$/,
					complete: () => ({ lines: ['%%%', '', '%%%'], caret: { line: 1, col: 0 } })
				}
			})
		]
	})
});

// The other editor lists a plugin of its own, so its list isn't the empty one.
const other = definePlugin({
	name: 'other',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({})
});

function rendersWidget(grammar: GrammarView): boolean {
	const node: InlineNode = { kind: FORMULA, start: 2, end: 5 };
	const fragment = renderInlineNodes([node], TEXT, {
		grammar,
		acquireViewWidget: (widget) => mintWidgetShell(widget)
	});
	return fragment.querySelector('[data-inline-widget]') !== null;
}

const SHAPES: [string, (grammar: GrammarView) => boolean][] = [
	[
		'scans its inline trigger',
		(grammar) =>
			parseInline(TEXT, 0, TEXT.length, undefined, grammar).some((n) => n.kind === FORMULA)
	],
	[
		'pairs its trigger as it is typed',
		(grammar) =>
			resolveDelimiterAutoPair('a ', { start: 0, end: 2 }, 2, '$', fixtureReading({ grammar }), {
				ownPair: null
			}) !== null
	],
	['completes a typed line', (grammar) => completeLineOnType('%%%', grammar) !== null],
	['draws its inline as a widget', rendersWidget]
];

describe('a plugin value reaches only the editors listing it', () => {
	it.each(SHAPES)('%s where listed, and in no other editor on the page', (_shape, reaches) => {
		const listing = listGrammar([maths], () => {});
		const leaving = listGrammar([other], () => {});
		try {
			expect(reaches(listing.grammar)).toBe(true);
			expect(reaches(leaving.grammar)).toBe(false);
		} finally {
			listing.release();
			leaving.release();
		}
	});
});

describe('a trigger two plugins pair', () => {
	const pairing = (name: string) =>
		definePlugin({
			name,
			version: '1.0.0',
			editor: '*',
			contributes: () => ({
				inlines: [
					inline({
						name: 'tag',
						label: 'Tag',
						prefix: '%',
						sample: 'a %x% b',
						match: /%([^%\n]+)%/,
						read: (m) => m[1],
						pair: true,
						class: 'tag'
					})
				]
			})
		});
	const [first, second] = [pairing('first'), pairing('second')];

	it.each([
		['first', [first], true],
		['second', [second], true],
		['neither', [other], false]
	] as const)('pairs as listed, in an editor listing %s', (_listed, list, pairs) => {
		// Both listing editors built before the one that lists neither.
		const both = [listGrammar([first], () => {}), listGrammar([second], () => {})];
		const listing = listGrammar(list, () => {});
		try {
			expect(inlineTable(listing.grammar).pairs('%')).toBe(pairs);
		} finally {
			[...both, listing].forEach((held) => held.release());
		}
	});
});
