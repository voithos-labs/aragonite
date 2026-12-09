import { describe, it, expect } from 'vitest';
import { inlineTable } from '#lib/core/inline/scan/inline-table.js';
import { calloutPlugin } from '../../../routes/test/plugins/callout/callout-plugin';
import { useFixturePlugins, fixtureGrammar } from '#lib/test/harness/fixture-grammar.js';

// Every other suite turns the inline `:` handler on some other way, so only here does a colon
// type that brings just its `:::` opener fail.
describe('listing a colon type turns on the inline text directive', () => {
	it('registers the `:` inline recognizer, not just the `:::` opener', () => {
		expect(inlineTable(fixtureGrammar).handlers(':')).toHaveLength(0);
		useFixturePlugins([calloutPlugin]);
		expect(inlineTable(fixtureGrammar).handlers(':').length).toBeGreaterThan(0);
	});
});
