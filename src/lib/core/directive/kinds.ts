/**
 * The generic directive kinds (the `:::name` box, the `::name` leaf, the `:name[]` text), stored
 * page-wide beside the built-ins, and the syntax an editor listing `directives` reads them with.
 * Every `:::` container is written from the colon line shape, which keeps its first child, the
 * opener line, as it stands.
 */

import type { FallbackSyntax } from '../../schema/own-syntax';
import { recognizeTextDirective } from './text-recognizer';
import { isBlockKindRegistered, registerKindWithView } from '../../schema/block-kind-descriptor';
import type { BlockView } from '../../schema/block-view';
import { titleRowRegistration } from '../../schema/title-row-leaf';
import type { KeyBinding } from '../../schema/keybindings';
import type { InlineNode, PluginBlockKind, PluginInlineKind } from '../nodes';
import type { NodeView } from '../node-views';
import { displayLength, trimTrailingLineEnding } from '../lines';
import { registerCoreInlineWidget } from '../inline/inline-widgets';
import { mintWidgetShell } from '../inline/widget-shell';
import { matchDirectiveOpener } from './grammar';
import { directiveContainerOpener } from './container-opener';
import { DIRECTIVE_CONTAINER, DIRECTIVE_OPENER_LINE } from './container-shape';
import { COLON_LINES } from '../../schema/colon-lines';

export { DIRECTIVE_CONTAINER, DIRECTIVE_OPENER_LINE };
export const DIRECTIVE_LEAF = 'directiveLeaf' as PluginBlockKind;
export const DIRECTIVE_TEXT = 'directiveText' as PluginInlineKind;

/** What draws the generic directive kinds and every `:::` container's opener line; core can't
 *  import components, so they arrive here. */
export interface DirectiveViews {
	container: BlockView;
	leaf: BlockView;
	openerLine: BlockView;
}

export function registerDirectiveKinds(views: DirectiveViews): void {
	if (isBlockKindRegistered(DIRECTIVE_CONTAINER)) return; // idempotent for HMR / re-import
	// The container's own component styles the line, so the row kind has one look for all.
	registerKindWithView(DIRECTIVE_OPENER_LINE, {
		view: views.openerLine,
		...titleRowRegistration({
			label: 'Title',
			contentStart: { range: directiveLineContentRange }
		})
	});

	registerKindWithView(DIRECTIVE_CONTAINER, {
		// No opener: `directiveSyntax` hands it to the editors that read directives.
		view: views.container,
		label: 'Directive',
		mergeRole: 'container',
		editable: true,
		supportsInline: false,
		// An opaque container has no text of its own at either edge, so both take the gap caret.
		gapEdges: 'both',
		container: { lines: COLON_LINES },
		samples: [':::spoiler\n\nhidden\n\n:::\n']
	});

	registerKindWithView(DIRECTIVE_LEAF, {
		view: views.leaf,
		label: 'Directive',
		gapEdges: 'none',
		mergeRole: 'not-mergeable',
		editable: true,
		supportsInline: false,
		contentStart: { range: directiveLineContentRange },
		keymap: DIRECTIVE_LEAF_KEYMAP,
		samples: ['::spoiler\n']
	});

	// The `:` recognizer gives the text kind to the span it delimits; focus swaps the widget for
	// its editable source.
	registerCoreInlineWidget(DIRECTIVE_TEXT, {
		isWidget: () => true,
		draw: buildDirectiveTextWidget,
		editing: { revealSource: true }
	});
}

/** The three generic tiers as one editor's grammar holds them, behind every type it lists: the
 *  `:::`/`::` opener and the `:` claim. Stores the kinds page-wide first, so it runs as core. */
export function directiveSyntax(views: DirectiveViews): FallbackSyntax {
	registerDirectiveKinds(views);
	const opener = directiveContainerOpener(DIRECTIVE_CONTAINER, DIRECTIVE_LEAF);
	return {
		blocks: [
			{ kind: DIRECTIVE_CONTAINER, openers: [opener], view: views.container, completer: null }
		],
		inlines: [
			{
				kind: DIRECTIVE_TEXT,
				trigger: ':',
				handler: {
					prefix: ':',
					priority: 0,
					recognizer: (raw, pos, end, grammar) =>
						recognizeTextDirective(raw, pos, end, DIRECTIVE_TEXT, grammar),
					owner: null
				},
				pair: false,
				after: [],
				split: 'whole',
				samples: [],
				widget: null,
				className: null,
				follow: null,
				mark: null,
				marker: null,
				fallback: true
			}
		]
	};
}

// ── Text tier: inline `:name[label]{attrs}` ────────────────────────────────────

/** Renders the verbatim `:name[...]` source dimmed inside the shared widget shell. */
function buildDirectiveTextWidget(node: InlineNode, raw: string): HTMLElement {
	const shell = mintWidgetShell(node, 'directive-text-widget');
	shell.textContent = raw.slice(node.start, node.end);
	return shell;
}

// Enter opens a paragraph sibling, since a leaf never holds a line break; Backspace and Delete at
// an edge move focus without joining, as for any block that doesn't merge.
const DIRECTIVE_LEAF_KEYMAP: KeyBinding[] = [
	{ chord: 'Enter', command: 'block.split' },
	{ chord: 'Tab', command: 'block.insertTab' },
	{ chord: 'Backspace', command: 'block.mergePrev' },
	{ chord: 'Delete', command: 'block.mergeNext' },
	{ chord: 'Alt+ArrowUp', command: 'block.moveUp' },
	{ chord: 'Alt+ArrowDown', command: 'block.moveDown' }
];

/** The `::name` or `:::name` fence of a leaf or an opener line, with the spaces after it, is a
 *  dimmed marker prefix like a heading's `# `; a line that stops opening a fence has none. */
export function directiveLineContentRange(node: NodeView): { start: number; end: number } {
	const fence = matchDirectiveOpener(trimTrailingLineEnding(node.raw));
	if (!fence) return { start: 0, end: displayLength(node.raw) };
	const gap = /^[ \t]*/.exec(fence.info)![0].length;
	return { start: fence.colonCount + fence.name.length + gap, end: displayLength(node.raw) };
}
