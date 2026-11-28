// The generic directive kinds belong to no plugin, so an editor whose colon type brought
// `directives` without listing it still draws the generic box and leaf.
// Miss-analysis: no test turned directives on from inside a plugin's setup, so nothing showed
// whether the generic components belong to that plugin or to no plugin.
import { describe, expect, it } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { activationFor } from '#lib/schema/plugin-activation.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { declaredPluginKind } from '#lib/schema/plugin-kind.js';
import { DIRECTIVE_CONTAINER, DIRECTIVE_LEAF } from '#lib/core/directive/kinds.js';

describe('the generic directive kinds a colon type brings', () => {
	it('draw in an editor whose list names only the colon type', () => {
		grammar([admonitions]);
		const view = createEditorGrammar({ plugins: activationFor(['admonitions']) });
		expect(view.blockView(declaredPluginKind(DIRECTIVE_CONTAINER))).toBeDefined();
		expect(view.blockView(declaredPluginKind(DIRECTIVE_LEAF))).toBeDefined();
	});
});
