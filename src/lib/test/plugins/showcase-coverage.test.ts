import { beforeEach, describe, it, expect } from 'vitest';
import { bundledPluginDirs } from '../invariants/lint/scan-source';
import { parse } from '#lib/core/parser.js';
import { getAllRegisteredKinds } from '#lib/schema/block-kind-descriptor.js';
import {
	ALL_BLOCK_KINDS,
	isBuiltinBlockKind,
	type CstNode,
	type Document,
	type InlineNode
} from '#lib/core/nodes.js';
import { grammar, type Piece } from '#lib/plugin.js';
import { computeInlineContent, isProseKind } from '#lib/core/inline/index.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { ADMONITION, ALERT } from '#lib/test/harness/admonitions-grammar.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { DEFINITION, REFERENCE } from '#lib/test/harness/footnotes-grammar.js';
import { wordSpans } from '#packages/spellcheck/src/words.js';
import { DEMO_PLUGINS, SHOWCASE_DICTIONARY } from '../../../routes/demo-plugins';
import SHOWCASE_DOCUMENT from '../../../../examples/showcase/showcase-content.md?raw';

/**
 * What the `/` tour demonstrates, derived from the registries rather than from the
 * document's prose: the owner rewrites `showcase-content.md` by hand, and a suite that
 * pins its sentences reds on every rewrite while saying nothing about coverage.
 */

const EMOJI = 'emoji/emoji';
const MATH = 'latex/math';

/** A kind the tour does not reach today. Both directions are asserted, so an entry
 *  whose kind is demonstrated, or names nothing expected, fails. */
const NOT_YET_DEMONSTRATED: Record<string, string> = {
	// Gaps the owner can close by editing the document.
	setextHeading: 'GAP: every heading is ATX; the underlined form is unshown',
	indentedCode: 'GAP: code is fenced throughout; the four-space form is unshown',
	linkReferenceDefinition: 'GAP: every link is inline; the reference form is unshown',
	'carousel/carousel': 'GAP: no carousel on the tour yet; the owner adds one to the document',
	// Kinds a finished tour must not contain.
	htmlBlock:
		'BY DESIGN: the only raw HTML is the `<details>` block, which the details plugin claims',
	unrecognized: 'BY DESIGN: the parser mints this for input it cannot place; a valid tour has none',
	directiveContainer:
		'BY DESIGN: the `:::name` fallback for a name no plugin claims; the tour shows claimed names',
	directiveLeaf: 'BY DESIGN: the leaf half of the same unclaimed-directive fallback'
};

/** Bundled plugin directory → a kind whose presence proves its syntax is on the tour, checked
 *  against the directory listing so a plugin dropped from the demo set fails here. */
const PLUGIN_DEMONSTRATED_BY: Record<string, string[]> = {
	admonitions: [ADMONITION, ALERT],
	carousel: ['carousel/carousel'],
	details: ['details/details'],
	emoji: [EMOJI],
	footnotes: [DEFINITION, REFERENCE],
	mermaid: ['mermaid/diagram'],
	// Inline math reads through the demo's plugin values, as emoji does; its block is a block type.
	latex: [MATH],
	// Block types, read only by an editor running their plugin, so no page-wide parse holds them;
	// `plugins/showcase-route.spec.ts` sees them on the page.
	parrot: [],
	toc: [],
	// Declares no kind at all: its demonstration is a paragraph repeating a word, asserted
	// on its own below and chosen the same way by `plugins/showcase-occurrences.spec.ts`.
	'highlight-occurrences': [],
	// Declares no kind either: typing `/` opens it, which a document's bytes cannot show.
	'slash-commands': [],
	// Declares no kind: its marks paint over any prose, which a document's bytes cannot show.
	spellcheck: [],
	// Declares no kind: it paints the tour's code fences, which a document's bytes cannot show.
	highlight: []
};

/** The inline kinds the bundled plugins add. No registry lists them, so their names stand in. */
const PLUGIN_INLINE_KINDS = [EMOJI, REFERENCE, MATH];

const PLUGIN_VALUES = DEMO_PLUGINS;

function kindsIn(document: Document): Set<string> {
	const found = new Set<string>();
	const collectInline = (nodes: readonly InlineNode[]): void => {
		for (const node of nodes) {
			found.add(node.kind);
			if (node.children) collectInline(node.children);
		}
	};
	const walk = (nodes: readonly CstNode[]): void => {
		for (const node of nodes) {
			found.add(node.kind);
			if (isProseKind(node.kind))
				collectInline(computeInlineContent(node, undefined, defaultGrammarView));
			if (node.children) walk(node.children);
		}
	};
	walk(document.children);
	return found;
}

/** The kinds the demo's plugin values read in `source`, which no page-wide parse sees; each is
 *  named after its plugin (`emoji/emoji`). */
function valueKindsIn(source: string): Set<string> {
	const found = new Set<string>();
	const add = (kind: string) => kind.includes('/') && found.add(kind);
	const collect = (pieces: readonly Piece[]): void => {
		for (const piece of pieces) {
			add(piece.kind);
			collect(piece.children);
		}
	};
	for (const top of grammar(PLUGIN_VALUES).parse(source).blocks) {
		for (const block of top.walk()) {
			add(block.type.name);
			collect(block.pieces);
		}
	}
	return found;
}

let demonstrated: Set<string>;
let expected: Set<string>;

beforeEach(() => {
	// The demo editor's reading: every page-wide kind beside its plugin values' block types.
	const values = listGrammar(PLUGIN_VALUES, ({ cause }) => {
		throw cause;
	});
	const grammar = createEditorGrammar({
		blocks: () => values.blocks,
		inlines: () => values.inlines
	});
	demonstrated = new Set([
		...kindsIn(parse(SHOWCASE_DOCUMENT, { grammar })),
		...valueKindsIn(SHOWCASE_DOCUMENT)
	]);
	expected = new Set([
		...ALL_BLOCK_KINDS,
		...getAllRegisteredKinds().filter((kind) => !isBuiltinBlockKind(kind)),
		...PLUGIN_INLINE_KINDS
	]);
});

describe('the showcase document demonstrates the surface it ships with', () => {
	it('installs the plugin grammar it is written against', () => {
		// Vacuity guard: with no plugin kind registered the expected set is built-ins only
		// and every assertion below passes on a document that renders as prose.
		expect(expected.size).toBeGreaterThan(ALL_BLOCK_KINDS.length + PLUGIN_INLINE_KINDS.length);
	});

	it('holds a node of every kind the demo installs', () => {
		const missing = [...expected].filter(
			(kind) => !demonstrated.has(kind) && !(kind in NOT_YET_DEMONSTRATED)
		);
		expect(
			missing,
			`kinds the tour installs but never shows: demonstrate them in showcase-content.md, or list them in NOT_YET_DEMONSTRATED with a reason:
  ${missing.join('\n  ')}`
		).toEqual([]);
	});

	it('lists no gap the tour has since closed', () => {
		const closed = Object.keys(NOT_YET_DEMONSTRATED).filter((kind) => demonstrated.has(kind));
		expect(
			closed,
			`NOT_YET_DEMONSTRATED entries the document now demonstrates (drop them: the list only shrinks):
  ${closed.join('\n  ')}`
		).toEqual([]);
	});

	it('lists no gap for a kind the demo does not install', () => {
		const dangling = Object.keys(NOT_YET_DEMONSTRATED).filter((kind) => !expected.has(kind));
		expect(
			dangling,
			`NOT_YET_DEMONSTRATED entries naming a kind nothing installs, so the gap they report is unreadable:\n  ${dangling.join('\n  ')}`
		).toEqual([]);
	});

	// The registry cannot see a plugin that left the demo set: its kinds leave the expected
	// set with it, and every assertion above stays green on a tour that lost a plugin.
	it.each(Object.entries(PLUGIN_DEMONSTRATED_BY))(
		'the %s plugin has something to show',
		(dir, kinds) => {
			expect(
				kinds.filter((kind) => !expected.has(kind)),
				`${dir} names kinds the demo set does not install`
			).toEqual([]);
			const unshown = kinds.filter(
				(kind) => !demonstrated.has(kind) && !(kind in NOT_YET_DEMONSTRATED)
			);
			expect(unshown, `${dir} installs kinds the document never uses`).toEqual([]);
		}
	);

	it('gives the kind-less occurrence plugin a paragraph to work on', () => {
		const repeated = parse(SHOWCASE_DOCUMENT).children.filter(
			(block) => block.kind === 'paragraph' && repeatedWord(block.raw) !== null
		);
		expect(
			repeated.length,
			'no paragraph repeats a four-letter word, so a caret has nothing to light up'
		).toBeGreaterThan(0);
	});

	it('enrolls every bundled plugin directory, and only those', () => {
		const dirs = bundledPluginDirs();
		const enrolled = Object.keys(PLUGIN_DEMONSTRATED_BY);
		expect(
			dirs.filter((dir) => !enrolled.includes(dir)),
			'bundled plugins the tour never claims to demonstrate'
		).toEqual([]);
		expect(
			enrolled.filter((dir) => !dirs.includes(dir)),
			'entries with no plugin directory'
		).toEqual([]);
	});

	// A plugin that declares no kind leaves no trace in the kind checks above, so only its name
	// shows it missing from the set.
	it('installs every bundled plugin in the demo set', () => {
		const installed = new Set(PLUGIN_VALUES.map((plugin) => plugin.name));
		expect(
			bundledPluginDirs().filter((dir) => !installed.has(dir)),
			'bundled plugins missing from DEMO_PLUGINS'
		).toEqual([]);
	});
});

describe('the showcase document under spell check', () => {
	const documentWords = (): string[] =>
		grammar(PLUGIN_VALUES)
			.parse(SHOWCASE_DOCUMENT)
			.blocks.flatMap((top) => [...top.walk()])
			.flatMap((block) => wordSpans(block).map(({ word }) => word));

	it('shows no wave, its real words seeded', async () => {
		const flagged: string[] = [];
		for (const word of documentWords()) {
			if (!(await SHOWCASE_DICTIONARY.check(word))) flagged.push(word);
		}
		expect(
			flagged,
			'flagged on the showcase: add a real word to SHOWCASE_WORDS in demo-plugins.ts, fix a misspelling in showcase-content.md'
		).toEqual([]);
	}, 30_000);

	// Miss: every row for "Remove from dictionary" added its word through the menu first, so none
	// asked about a word the host itself seeded.
	it('offers a visitor none of its own words to take back, and still theirs', async () => {
		expect(documentWords().filter((word) => SHOWCASE_DICTIONARY.added?.(word))).toEqual([]);

		await SHOWCASE_DICTIONARY.add?.('Tset');
		expect(SHOWCASE_DICTIONARY.added?.('tset')).toBe(true);
		await SHOWCASE_DICTIONARY.remove?.('tset');
		expect(SHOWCASE_DICTIONARY.added?.('tset')).toBe(false);
	});
});

/** The first word of four letters or more a paragraph repeats; `showcase-occurrences.spec.ts`
 *  picks its click target the same way, over the same tokenization the plugin scans with. */
function repeatedWord(raw: string): string | null {
	const counts = new Map<string, number>();
	for (const [token] of raw.matchAll(/[\p{L}\p{N}_]+/gu)) {
		if (!/^[A-Za-z]{4,}$/.test(token)) continue;
		counts.set(token, (counts.get(token) ?? 0) + 1);
	}
	for (const [word, count] of counts) if (count >= 2) return word;
	return null;
}
