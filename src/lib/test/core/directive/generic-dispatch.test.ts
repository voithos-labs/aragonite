// A `::name` leaf and a `:name[label]` span read as the generic directive kinds whatever the name:
// only a `:::` container name can be a type's own (a colon type).
import { describe, expect, it, beforeEach } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { parseInline } from '#lib/core/inline/index.js';
import { DIRECTIVE_LEAF, DIRECTIVE_TEXT } from '#lib/core/directive/kinds.js';
import { directives } from '#lib/components/blocks/directive/directives.js';
import {
	fixtureGrammar,
	parseFixture as parse,
	useFixturePlugins
} from '#lib/test/harness/fixture-grammar.js';

beforeEach(() => useFixturePlugins([directives]));

describe('a leaf directive', () => {
	it('reads as the generic directiveLeaf and round-trips', () => {
		const src = '::toc info\n';
		expect(parse(src).children[0].kind).toBe(DIRECTIVE_LEAF);
		expect(serialize(parse(src))).toBe(src);
	});
});

describe('a text directive', () => {
	it('reads a :name[label] span as the generic directiveText and round-trips', () => {
		const src = 'see :x[y] z';
		const nodes = parseInline(src, 0, src.length, undefined, fixtureGrammar);
		expect(nodes.find((n) => n.kind === DIRECTIVE_TEXT)).toMatchObject({ start: 4, end: 9 });
		expect(serialize(parse(src))).toBe(src);
	});
});
