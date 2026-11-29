import { describe, expect, it } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { blockViewFor, getBlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';
import type { BlockOpener } from '#lib/schema/block-openers.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import type { PluginBlockKind } from '#lib/core/nodes.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';

const stubView = testView();

// An opener that takes a single `@x`-prefixed line as this kind, with byte-exact raw so the
// parser's dev-mode opener check passes.
const lineOpener = (kind: PluginBlockKind): BlockOpener => ({
	priority: 5,
	tryOpen: (ctx) =>
		ctx.line.text.startsWith('@x')
			? {
					node: { kind, leadingTrivia: ctx.leadingTrivia, raw: ctx.line.raw },
					consumed: 1
				}
			: null,
	interruptsParagraph: (t) => t.startsWith('@x')
});

function registerCallout(): PluginBlockKind {
	const kind = testLeaf('callout-x', (kind) => ({ opener: lineOpener(kind), view: stubView }));
	return kind;
}

// The default grammar is the global read, which the rest of the unit suite (mounting BlockHost on
// its own) relies on.
describe('defaultGrammarView resolves every installed definition', () => {
	it('component + descriptor + grammar match the global registry', () => {
		const kind = registerCallout();
		expect(defaultGrammarView.blockView(kind)).toBe(blockViewFor(kind, noPlugins));
		expect(defaultGrammarView.descriptor(kind)).toBe(getBlockKindDescriptor(kind));
		expect(parse('@x hi\n', { grammar: defaultGrammarView }).children[0].kind).toBe(kind);
	});
});
