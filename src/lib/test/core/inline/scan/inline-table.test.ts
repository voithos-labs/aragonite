// One editor's inline table: what its parse asks at each character, built once per change and
// holding only the plugins that editor runs.
// Miss-analysis: the parse read one table for the page and asked each handler's plugin at every
// position, so nothing pinned that an editor's own list decides what it reads.
import { describe, expect, it } from 'vitest';
import { parseInline } from '#lib';
import { definePlugin, installPlugins } from '#lib/schema/plugin-install.js';
import { registerInlineSyntax } from '#lib/core/inline/scan/plugin-syntax.js';
import { addCoreInlineHandler, inlineTable } from '#lib/core/inline/scan/inline-table.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { activationFor } from '#lib/schema/plugin-activation.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { definePlugin as definePluginValue, inline } from '#lib/plugin.js';
import { fixtureGrammar, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import type { InlineNode } from '#lib';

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

// A page-wide registration, which an editor reads behind the core's handlers on its character.
const registeredPercent = definePlugin({
	name: 'percent',
	setup() {
		registerInlineSyntax('%', (raw, pos) => ({
			kind: 'percent' as InlineNode['kind'],
			start: pos,
			end: pos + 1
		}));
	}
});

const registeredListing = (names: string[]) =>
	createEditorGrammar({ plugins: activationFor(names) });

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

	it('gives every editor the core’s handlers, ahead of a plugin’s on the same character', () => {
		installPlugins([registeredPercent]);
		const core = (raw: string, pos: number): InlineNode => ({
			kind: 'core' as InlineNode['kind'],
			start: pos,
			end: pos + 1
		});
		addCoreInlineHandler('%', core);
		expect(
			inlineTable(registeredListing([]))
				.handlers('%')
				.map((h) => h.recognizer)
		).toEqual([core]);
		expect(inlineTable(registeredListing(['percent'])).handlers('%')[0].recognizer).toBe(core);
	});
});
