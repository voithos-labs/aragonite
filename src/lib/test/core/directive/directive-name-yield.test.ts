// An editor listing admonitions reads its five names as boxes even where a `setup` plugin registered
// one of them page-wide, which an editor listing `directives` alone still reads as its own.
// Miss-analysis: the package's `setup` registration yielded a name another plugin held first, and
// once its names were the editor's own nothing said which of the two answered.
import { fixtureGrammar, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { describe, it, expect } from 'vitest';
import { parse } from '#lib';
import { directives, type CstNode } from '#lib/plugin.js';
import { registerDirective, type ParsedDirective } from '#lib/core/directive/registry.js';
import { testContainer } from '#lib/test/harness/test-kinds.js';
import { ADMONITION, admonitionsGrammar } from '#lib/test/support/admonitions-grammar.js';

const PROBE = 'directiveYieldProbe';

function claimNoteDirective(): void {
	useFixturePlugins([directives]);
	const kind = testContainer(PROBE, { rebuildRaw: () => {} });
	registerDirective('container', 'note', {
		kind,
		fromDirective: (parsed: ParsedDirective): CstNode => ({
			kind,
			leadingTrivia: parsed.leadingTrivia,
			raw: parsed.raw,
			children: []
		})
	});
}

describe('a name a `setup` plugin registered page-wide', () => {
	it('reads as a box in an editor listing admonitions', () => {
		claimNoteDirective();
		const grammar = admonitionsGrammar();
		expect(parse(':::note\nbody\n:::\n', { grammar }).children[0].kind).toBe(ADMONITION);
		expect(parse(':::tip\nbody\n:::\n', { grammar }).children[0].kind).toBe(ADMONITION);
	});

	it('stays the plugin’s in an editor listing `directives` alone', () => {
		claimNoteDirective();
		expect(parse(':::note\nbody\n:::\n', { grammar: fixtureGrammar }).children[0].kind).toBe(PROBE);
	});
});
