/**
 * The descriptor every title-row leaf kind registers: editable text at a container's reserved
 * child 0 (a callout title, a details summary, a `:::` container's opener line). Only for such
 * rows, never for a kind with its own parser (`docs/design/plugin-contract.md`).
 */

import type { BuiltinRegistration, ContentStart } from './block-kind-descriptor';
import type { KeyBinding } from './keybindings';
import type { AnyBlockKind, PluginBlockKind } from '../core/nodes';

/** What a title row declares beyond the defaults: its accessible name, and where its title starts
 *  on a row whose bytes open with a marker (the `:::name` of an opener line). */
export interface RowLeafOptions {
	/** What a screen reader and the block menu call the row; defaults to the kind in words. */
	label?: string;
	contentStart?: ContentStart;
}

// A title row is one line: Enter moves into the body, Shift+Enter is taken on its keydown to write
// nothing whatever input event the engine sends, Backspace and Delete take the merge path.
const TITLE_ROW_KEYMAP: KeyBinding[] = [
	{ chord: 'Enter', command: 'chrome.descendToBody' },
	{ chord: 'Shift+Enter', command: 'block.hardBreak' },
	{ chord: 'Backspace', command: 'block.mergePrev' },
	{ chord: 'Delete', command: 'block.mergeNext' }
];

/** What a title row's kind declares. */
export function titleRowRegistration(opts: RowLeafOptions = {}): BuiltinRegistration {
	return {
		...(opts.contentStart ? { contentStart: opts.contentStart } : {}),
		...(opts.label !== undefined ? { label: opts.label } : {}),
		gapEdges: 'none',
		// Body prose never merges into a title row.
		mergeRole: 'not-mergeable',
		editable: true,
		supportsInline: false,
		contextDependentKind: true,
		keymap: [...TITLE_ROW_KEYMAP]
		// No sample: the container's parser creates child 0, so a title-row leaf
		// never comes out of a document parse on its own.
	};
}

/** The kind of the title row a container on fenced lines reads under its opening line, one per
 *  container type and named after it (`details/details.title`): a local name never holds a `.`. */
export const titleRowKind = (container: AnyBlockKind): PluginBlockKind =>
	`${container}.title` as PluginBlockKind;
