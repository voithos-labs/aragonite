// One editor's inline table: what its parse asks at each character, built once per change and
// holding only the plugins that editor runs.
// Miss-analysis: the parse read one table for the page and asked each handler's plugin at every
// position, so nothing pinned that an editor's own list decides what it reads.
import { describe, expect, it } from 'vitest';
import { parseInline } from '#lib';
import { inlineTable } from '#lib/core/inline/scan/inline-table.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { definePlugin as definePluginValue, inline } from '#lib/plugin.js';
import { fixtureGrammar, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';

const percent = definePluginValue({
	name: 'percent',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		inlines: [
			inline({
				name: 'sign',
				label: 'Percent',
				prefix: '%',
				match: /%/,
				read: () => ({}),
				sample: '%',
				class: 'pct'
			})
		]
	})
});

const listing = (plugins: (typeof percent)[]) =>
	listGrammar(plugins, ({ cause }) => {
		throw cause;
	}).grammar;

describe('an editor’s inline table', () => {
	it('is the same object until the plugin list changes', () => {
		const before = inlineTable(fixtureGrammar);
		expect(inlineTable(fixtureGrammar)).toBe(before);
		useFixturePlugins([percent]);
		const after = inlineTable(fixtureGrammar);
		expect(after).not.toBe(before);
		expect(inlineTable(fixtureGrammar)).toBe(after);
	});

	it('holds a plugin’s handler only where the editor runs the plugin', () => {
		const on = listing([percent]);
		const off = listing([]);
		expect(inlineTable(on).handlers('%')).toHaveLength(1);
		expect(inlineTable(off).handlers('%')).toHaveLength(0);
		const kinds = (grammar: ReturnType<typeof listing>) =>
			parseInline('a % b', 0, 5, undefined, grammar).map((n) => n.kind);
		expect(kinds(on)).toEqual(['text', 'percent/sign', 'text']);
		expect(kinds(off)).toEqual(['text']);
	});
});
