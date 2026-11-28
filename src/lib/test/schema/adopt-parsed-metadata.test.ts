// Miss-analysis: every re-read test compared metadata by value, so none noticed a re-read that
// replaced an unchanged object and re-ran everything reading it.
import { describe, it, expect, beforeEach } from 'vitest';
import { adoptParsedMetadata } from '#lib/schema/container-raw.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { parseFixture } from '#lib/test/harness/fixture-grammar.js';

beforeEach(() => {
	useFixturePlugins([admonitions]);
});

describe('adoptParsedMetadata', () => {
	it('keeps the metadata object when no key changed', () => {
		const node = parse(':::spoiler\nhidden\n:::\n').children[0];
		const before = node.metadata;

		expect(adoptParsedMetadata(node, parse(node.raw).children)).toBe(true);
		expect(node.metadata).toBe(before);
	});

	it('takes the parse’s object when a key changed', () => {
		const node = parse(':::spoiler\nhidden\n:::\n').children[0];
		const reparsed = parse(':::secret\nhidden\n:::\n').children;

		expect(adoptParsedMetadata(node, reparsed)).toBe(true);
		expect(node.metadata).toBe(reparsed[0].metadata);
	});

	it('takes nothing from a parse of another kind', () => {
		const node = parse(':::spoiler\nhidden\n:::\n').children[0];
		const before = node.metadata;

		expect(adoptParsedMetadata(node, parse('plain\n').children)).toBe(false);
		expect(node.metadata).toBe(before);
	});
});

// The suite's rows read the plugins it lists; a list lost on the way would leave them green.
it('reads with the plugins it lists', () => {
	expect(parseFixture(':::note\nx\n:::\n').children[0].kind).toBe('admonitions/admonition');
});
