// Miss-analysis: no test parsed a fence or pressed Enter with the owning plugin left out (GH #266).
import { beforeEach, describe, expect, it } from 'vitest';
import { definePlugin, installPlugins } from '#lib/schema/plugin-install.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { registerBlockCompleter } from '#lib/schema/block-completions.js';
import { planEnterCompletion } from '#lib/editor-actions/enter-completion.js';
import { registeredAdmonitions } from '#lib/test/harness/registered-admonitions.js';
import { type GrammarView } from '#lib/schema/block-openers.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import type { CstNode } from '#lib/core/nodes.js';
import { grammarListing } from './grammar-listing';

const unlisted = definePlugin({
	name: 'unlisted',
	setup() {
		registerBlockCompleter(declarePluginKind('rule-box'), {
			tryComplete: (line) =>
				line === '%%%' ? { lines: ['%%%', 'x'], caret: { path: [], line: 1, column: 0 } } : null
		});
	}
});

beforeEach(() => {
	installPlugins([registeredAdmonitions(), unlisted]);
});

const completes = (grammar: GrammarView) =>
	planEnterCompletion(
		{ kind: 'paragraph', leadingTrivia: '', raw: '%%%\n' } as CstNode,
		3,
		grammar,
		'\n'
	);

describe("an unlisted plugin's completer never fires on Enter", () => {
	it('declines where the plugin is left out', () => {
		expect(completes(grammarListing(['admonitions']))).toBeNull();
	});

	it('completes where every installed plugin is active', () => {
		expect(completes(defaultGrammarView)).not.toBeNull();
	});
});
