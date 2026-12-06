// Hand-made inline claims for suites about the scan's claim path itself: a recognizer may return any
// node, built-in kinds and nesting included, which no `inline()` arm makes. Each is stored in the
// grammar's inline map as the generic `:text[]` directive is, so the parse reads it as it reads an
// editor's own construct.
import type { AnyInlineKind, InlineNode, PluginInlineKind } from '#lib/core/nodes.js';
import type { WidgetEntry } from '#lib/core/inline/inline-widgets.js';
import type { InstalledInline } from '#lib/schema/inline-type.js';
import { createEditorGrammar, type EditorGrammar } from '#lib/schema/editor-grammar.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { fixtureGrammar } from '#lib/test/harness/fixture-grammar.js';
import { listedPlugins, setListed } from '#lib/test/harness/fixture-list.js';

export interface TestHandler {
	/** The map key and the order on one character; a claim may still name any kind. */
	kind: string;
	/** Where a claim starts; its first character is the trigger. */
	prefix: string;
	recognizer: (raw: string, pos: number, end: number) => InlineNode | null;
	widget?: WidgetEntry;
	pair?: boolean;
}

/** `base` with `handlers` on its inline map, beside the constructs it already holds. */
export function handlerGrammar(
	handlers: readonly TestHandler[],
	base: GrammarView = fixtureGrammar
): EditorGrammar {
	const own = new Map<AnyInlineKind, InstalledInline>(base.inlines?.() ?? []);
	for (const { kind, prefix, recognizer, widget, pair } of handlers) {
		own.set(kind as AnyInlineKind, {
			kind: kind as PluginInlineKind,
			trigger: prefix[0],
			handler: { prefix, recognizer },
			pair: pair ?? false,
			after: [],
			split: 'whole',
			samples: [],
			widget: widget ?? null,
			className: null,
			follow: null,
			mark: null,
			marker: null
		});
	}
	return createEditorGrammar({ inlines: () => own });
}

/** Adds `handlers` to the fixture editor's grammar for the current test, beside its inlines; for a
 *  test whose plugins list no block types, which the grammar it makes leaves out. */
export function useFixtureHandlers(handlers: readonly TestHandler[]): void {
	setListed({ plugins: listedPlugins(), grammar: handlerGrammar(handlers) });
}
