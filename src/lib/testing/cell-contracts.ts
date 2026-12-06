/**
 * What each block and container cell holds a block to, in one sentence. A failed cell's message
 * names the broken contract from here and sends its author to the testing guide's one section.
 */

import type { ConformanceCell } from './container-conformance';
import type { KindCell } from './kind-conformance';

/** The heading in `docs/guide/plugin-testing.md` every failure points to. */
export const CONTRACT_ANCHOR = 'checking-a-plugin-value-check';

export const KIND_CELL_CONTRACTS: Record<KindCell, string> = {
	roundTrip: 'your fixture serializes back to its exact bytes',
	focus: 'a caret can enter and leave your block',
	mergeBackspace: 'Backspace merges into your block only as its mergeRole says',
	selectionPaint: 'a selection across your block paints what it covers',
	searchPaint: 'search skips your block only if it is not editable',
	reorder: 'moving your block moves its bytes whole',
	undo: 'one edit to your block is one undo step',
	clipboard: 'copying your block copies its bytes and nothing else',
	simOracle: "your block answers the editor's simulation",
	rawWrite: 'any bytes written into your block leave the blocks around it alone',
	unfinishedReading: 'an opener still waiting for its closer gives the document back when it closes'
};

export const CONTAINER_CELL_CONTRACTS: Record<ConformanceCell, string> = {
	localIndex: 'children are addressed by their index inside you',
	ancestry: 'an edit deep inside rebuilds every container above it',
	focusBubble: 'a caret leaving your top edge reaches the document once',
	terminatorCollision: 'a body line spelled like your closing line stays inside you',
	titleRow: 'typing in your title row leaves your metadata true',
	openerLine: 'typing your opener above a block keeps the caret on a line it can type in',
	copyMarkers:
		'a copy into or out of you reads back inside you, your markers on every line it holds'
};
