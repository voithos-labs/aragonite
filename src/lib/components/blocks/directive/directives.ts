/**
 * `directives`: the generic directive grammar as a plugin value, for an editor to list. It reads
 * the `:::name` box, the `::name` leaf and the inline `:name[]` directive behind every type the
 * editor lists, so a type claiming one of those spellings takes it first. Any colon type brings it,
 * so a host lists it only to read directives without one. Lives in `components/` because it binds
 * Svelte components, which core may not import.
 */
import { directiveSyntax } from '#lib/core/directive/kinds.js';
import { svelteBlockView } from '#lib/components/svelte-block-view.js';
import { registerAsCore } from '#lib/schema/plugin-registry.js';
import { FALLBACK_SYNTAX, type FallbackSyntax } from '#lib/schema/own-syntax.js';
import { defineCorePlugin, type Contribution } from '#lib/schema/plugin-unit.js';
import DirectiveContainerBlock from './DirectiveContainerBlock.svelte';
import { textBlockView } from '../text/text-block-view';

/** The generic `:::`, `::` and `:text[]` directives, read in the editors that list it. Marked
 *  pure, so a host that lists it nowhere drops the grammar from a prebuilt chunk too. */
export const directives = /* @__PURE__ */ defineCorePlugin({
	name: 'directives',
	contributes: () => {
		let syntax!: FallbackSyntax;
		// Core-owned kinds, since a colon type brings this value to an editor without listing it.
		registerAsCore(() => {
			syntax = directiveSyntax({
				container: svelteBlockView(DirectiveContainerBlock),
				// The leaf's descriptor already drives its dimmed marker and split behavior.
				leaf: textBlockView({ blockClass: 'directive-leaf' }),
				// Live mode shows the line's source while the caret is on it, its box's look otherwise.
				openerLine: textBlockView({ blockClass: 'directive-opener-line', sourceAtCaret: true })
			});
		});
		return { [FALLBACK_SYNTAX]: syntax } as Contribution;
	}
});
