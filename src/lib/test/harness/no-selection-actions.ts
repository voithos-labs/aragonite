// The root menus' plugin and move rows for a suite that lists no plugin value and moves nothing.
import type { SelectionActions } from '#lib/components/editor-root/selection-actions.js';
import type { RootMenusDeps } from '#lib/components/editor-root/menus.js';

export const noSelectionActions: SelectionActions = {
	atSelection: () => [],
	wholeSelection: () => [],
	over: () => null,
	rows: () => ({ entries: () => [], pick: () => false, closed: () => {} })
};

/** The root menus' block type rows for a suite that lists no plugin value. */
export const noBlockTypes: RootMenusDeps['blockTypes'] = {
	blockActions: () => [],
	blockOf: () => {
		throw new Error('no block type rows to read a block for');
	},
	run: () => false,
	can: () => false
};

/** The root menus' move rows for a suite that moves nothing: greyed, and a pick runs nothing. */
export const noMoves: RootMenusDeps['move'] = { can: () => false, run: () => {} };
