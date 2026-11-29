// Miss-analysis: the auto-pair and completer suites never ran with their owning plugin left out.
import { beforeEach, describe, expect, it } from 'vitest';
import { definePlugin, installPlugins } from '#lib/schema/plugin-install.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { registerInlineSyntax } from '#lib/core/inline/scan/plugin-syntax.js';
import { completeLineOnType, registerBlockCompleter } from '#lib/schema/block-completions.js';
import { resolveDelimiterAutoPair } from '#lib/components/blocks/text/delimiter-autopair.js';
import { type GrammarView } from '#lib/schema/block-openers.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { grammarListing } from './grammar-listing';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';

const unlisted = definePlugin({
	name: 'unlisted',
	setup() {
		registerInlineSyntax('%', () => null, { autoPair: true });
		registerBlockCompleter(declarePluginKind('rule-box'), {
			onType: true,
			tryComplete: (line) =>
				line === '%%%' ? { lines: ['%%%', 'x'], caret: { path: [], line: 1, column: 0 } } : null
		});
	}
});
const listed = definePlugin({ name: 'listed', setup() {} });

beforeEach(() => {
	installPlugins([listed, unlisted]);
});

const typedPercent = (grammar: GrammarView) =>
	resolveDelimiterAutoPair('a ', { start: 0, end: 2 }, 2, '%', fixtureReading({ grammar }), {
		ownPair: null
	});

describe("an unlisted plugin's delimiter does not auto-pair", () => {
	it('types a lone `%` where the plugin is left out', () => {
		expect(typedPercent(grammarListing(['listed']))).toBeNull();
	});

	it('pairs it where every installed plugin is active', () => {
		expect(typedPercent(defaultGrammarView)).toMatchObject({ kind: 'write', text: 'a %%' });
	});
});

describe("an unlisted plugin's on-type completer never fires", () => {
	it('declines where the plugin is left out', () => {
		expect(completeLineOnType('%%%', grammarListing(['listed']))).toBeNull();
	});

	it('completes where every installed plugin is active', () => {
		expect(completeLineOnType('%%%', defaultGrammarView)).not.toBeNull();
	});
});
