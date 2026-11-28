import { describe, expect, it, beforeEach } from 'vitest';
import type { CstNode, PluginBlockKind, PluginInlineKind } from '#lib/core/nodes.js';
import { serialize } from '#lib/core/serializer.js';
import { parseInline } from '#lib/core/inline/index.js';
import { declarePluginKind, declarePluginInlineKind } from '#lib/schema/plugin-kind.js';
import { registerDirective } from '#lib/core/directive/registry.js';
import { DIRECTIVE_LEAF, DIRECTIVE_TEXT } from '#lib/core/directive/kinds.js';
import { directives } from '#lib/components/blocks/directive/directives.js';
import {
	fixtureGrammar,
	parseFixture as parse,
	useFixturePlugins
} from '#lib/test/harness/fixture-grammar.js';

beforeEach(() => useFixturePlugins([directives]));

// Leaf and text directives must dispatch a registered name exactly as a container does
// (pinned in roundtrip-property.test.ts).

let CUSTOM_LEAF: PluginBlockKind;
let FACTORY_LEAF: PluginBlockKind;
let GLOSS: PluginInlineKind;

beforeEach(() => {
	CUSTOM_LEAF = declarePluginKind('directiveCustomLeafProbe');
	FACTORY_LEAF = declarePluginKind('directiveFactoryLeafProbe');
	GLOSS = declarePluginInlineKind('directiveGlossProbe');
	registerDirective('leaf', 'customleaf', { kind: CUSTOM_LEAF });
	registerDirective('leaf', 'factoryleaf', {
		kind: FACTORY_LEAF,
		fromDirective: (parsed) =>
			({ kind: FACTORY_LEAF, leadingTrivia: parsed.leadingTrivia, raw: parsed.raw }) as CstNode
	});
	registerDirective('text', 'gloss', { kind: GLOSS });
});

describe('leaf level registered dispatch', () => {
	it('marks a kind-only registration on the leaf node, not directiveLeaf', () => {
		expect(parse('::customleaf info\n').children[0].kind).toBe('directiveCustomLeafProbe');
	});

	it('delegates to a fromDirective factory when one is registered', () => {
		expect(parse('::factoryleaf x\n').children[0].kind).toBe('directiveFactoryLeafProbe');
	});

	it('round-trips a registered leaf byte-for-byte', () => {
		for (const src of ['::customleaf info\n', '::factoryleaf x\n']) {
			expect(serialize(parse(src))).toBe(src);
		}
	});

	it('leaves an unregistered :: name as the generic directiveLeaf', () => {
		expect(parse('::toc\n').children[0].kind).toBe(DIRECTIVE_LEAF);
	});
});

describe('text level registered dispatch', () => {
	it('marks the registered kind on a matched :name[label] span, not directiveText', () => {
		const src = 'see :gloss[HTML] here';
		const nodes = parseInline(src, 0, src.length, undefined, fixtureGrammar);
		const directive = nodes.find((n) => n.kind === GLOSS);
		expect(directive).toBeDefined();
		expect(src.slice(directive!.start, directive!.end)).toBe(':gloss[HTML]');
		expect(nodes.some((n) => n.kind === DIRECTIVE_TEXT)).toBe(false);
	});

	it('round-trips a registered text directive byte-for-byte', () => {
		const src = 'see :gloss[HTML] here';
		expect(serialize(parse(src))).toBe(src);
	});

	it('leaves an unregistered :name[label] as the generic directiveText', () => {
		const nodes = parseInline(':x[y] z', 0, 7, undefined, fixtureGrammar);
		const directive = nodes.find((n) => n.kind === DIRECTIVE_TEXT);
		expect(directive).toMatchObject({ start: 0, end: 5 });
		expect(nodes.some((n) => n.kind === GLOSS)).toBe(false);
	});
});
