import { describe, it, expect } from 'vitest';

import fc from 'fast-check';
import type { InlineNode, InlineNodeKind } from '#lib';
import { isInlineKindDeclared } from '../../schema/plugin-kind';
import { parseInline } from '#lib';
import type { AnyInlineKind } from '#lib/core/nodes.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { emoji } from '#packages/emoji/src/index.js';
import {
	arbInlineSource,
	arbLargeDoc,
	arbPluginInlineSource,
	freshOrFixedSeed
} from './arbitraries';
import { enumerateCorpus, loadSpecExamples, sampleCorpus } from '../gfm-conformance/corpus';
import {
	assertTotalCoverage,
	assertConstructCoverage
} from '../core/inline/scan/scan-test-helpers';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { REFERENCE as FOOTNOTE_REF_KIND } from '#lib/test/support/footnotes-grammar.js';
import { MATH_INLINE } from '#lib/test/support/latex-grammar.js';

// Every byte of [start, end) lands in exactly one top-level node range, construct children cover
// their parent minus its markers, and every kind is one the editor knows (G2.11). A conformance
// comparison cannot judge this, because CommonMark carries no offsets.

// `satisfies` keeps this runtime mirror exhaustive: a union change without a matching
// edit here is a type error.
const KIND_VOCABULARY = {
	text: true,
	emphasis: true,
	strong: true,
	strikethrough: true,
	inlineCode: true,
	link: true,
	image: true,
	autolink: true,
	hardLineBreak: true,
	escape: true,
	entityReference: true,
	unresolvedReference: true,
	rawHtml: true
} satisfies Record<InlineNodeKind, true>;

const KNOWN_KINDS: ReadonlySet<string> = new Set(Object.keys(KIND_VOCABULARY));

/** The kind-name half, split from tiling because a registered inline handler emits its own
 *  declared kind, which the built-in union alone would reject before tiling is tested. */
function assertKindVocabulary(nodes: InlineNode[], grammar?: GrammarView): void {
	for (const node of nodes) {
		const own = grammar?.inlines?.().has(node.kind) ?? false;
		if (!KNOWN_KINDS.has(node.kind) && !isInlineKindDeclared(node.kind) && !own) {
			throw new Error(`unknown inline kind '${node.kind}' at [${node.start},${node.end})`);
		}
		if (node.children) assertKindVocabulary(node.children, grammar);
	}
}

/** The tiling half: every byte covered once, constructs covering their parent. */
function assertScanContract(raw: string, start: number, end: number, grammar?: GrammarView): void {
	const nodes = parseInline(raw, start, end, undefined, grammar);
	assertTotalCoverage(nodes, start, end);
	assertConstructCoverage(nodes);
	assertKindVocabulary(nodes, grammar);
}

const PARAMS = { numRuns: 1000, seed: freshOrFixedSeed(424242) } as const;

describe('G2.11 scanner total coverage + construct tiling + kind vocabulary', () => {
	it('holds over adversarial inline sources', () => {
		fc.assert(
			fc.property(arbInlineSource, (source) => {
				assertScanContract(source, 0, source.length);
			}),
			PARAMS
		);
	});

	it('holds under a non-zero content start (heading-style offset)', () => {
		fc.assert(
			fc.property(arbInlineSource, (content) => {
				const raw = '## ' + content;
				assertScanContract(raw, 3, raw.length);
			}),
			PARAMS
		);
	});

	it('holds with the bundled inline constructs listed', () => {
		const grammar = useFixturePlugins([footnotes, latex]);
		// Without this a failed listing leaves the bare grammar running and the case passes
		// for the wrong reason.
		for (const kind of [FOOTNOTE_REF_KIND, MATH_INLINE]) {
			expect(grammar.inlines?.().has(kind as AnyInlineKind), `not listed: ${kind}`).toBe(true);
		}

		fc.assert(
			fc.property(arbPluginInlineSource, (source) => {
				assertScanContract(source, 0, source.length, grammar);
			}),
			PARAMS
		);
	});

	it("holds with a plugin value's inline constructs listed", () => {
		const { grammar } = listGrammar([emoji], ({ cause }) => {
			throw cause;
		});
		expect(grammar.inlines?.().has('emoji/emoji' as AnyInlineKind)).toBe(true);

		fc.assert(
			fc.property(arbPluginInlineSource, (source) => {
				assertScanContract(source, 0, source.length, grammar);
			}),
			PARAMS
		);
	});

	// The large sizes: a boundary error appearing only past some index (a quadratic decline's
	// bail-out, an offset overflowing a scan window) is unreachable at a few hundred bytes.
	it('holds over ~60KB single-line inputs', () => {
		fc.assert(
			fc.property(arbLargeDoc, (doc) => {
				const line = doc.slice(0, Math.min(doc.length, 60_000));
				assertScanContract(line, 0, line.length);
			}),
			{ numRuns: 5, seed: freshOrFixedSeed(424242), endOnFailure: true }
		);
	}, 60_000);

	it('holds over the seeded conformance corpus', () => {
		// Generated corpora statistically miss image-construct tiling (nested labels,
		// dimension suffixes), so the spec examples are drawn in too.
		const inputs = [
			...loadSpecExamples().map((example) => example.markdown.replace(/\n$/, '')),
			...enumerateCorpus(3),
			...sampleCorpus(20260706, 2000, 4, 12)
		];
		for (const input of inputs) {
			assertScanContract(input, 0, input.length);
		}
	});
});
