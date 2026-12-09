import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import type { GrammarView } from '#lib/schema/block-openers.js';

/** The grammar of an editor whose `plugins` prop lists exactly `names`. */
export function grammarListing(names: string[]): GrammarView {
	const active = new Set(names);
	return createEditorGrammar({ plugins: { isActive: (name) => active.has(name) } });
}
