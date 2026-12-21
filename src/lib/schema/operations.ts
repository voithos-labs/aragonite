/**
 * The one list of structural operations: `OperationKind`, `OpDescriptor` and `EditEvent` all come
 * from `OperationDetailMap`, so a mismatch is a compile error rather than an edit someone missed
 * in one place.
 */

export interface OperationDetailMap {
	split: { at: number; itemIndex?: number; innerIndex?: number };
	merge: { direction: 'prev' | 'next' };
	reorder: { from: number; to: number };
	delete: { crossBlock?: true; table?: 'whole' } | undefined;
	/** A write into one block that kept its kind (a keystroke, mostly); read the block for its text. */
	input: undefined;
	/** `crossBlock` marks a write that also covered the range's other blocks. `length` is the named
	 *  block's, or for an endpoint carrying a cell index, its table's length before the write. */
	updateContent: { length: number; crossBlock?: true };
	replaceBlock:
		| { count: number }
		| {
				action: 'indentItem' | 'promoteNestedItem';
				itemIndex?: number;
				parentItemIdx?: number;
				nestedItemIdx?: number;
				/** A press over a range that moved more than the item named, which is its first. */
				crossBlock?: true;
		  }
		| { source: 'cross-block-covered-block' | 'draft' };
	/** `drop` marks a selection dragged and dropped inside this editor. A drop from outside or another
	 *  editor reports its landing's plain op; the editor it was dragged from reports a `delete`. */
	paste: { count: number; drop?: 'move' | 'copy' };
	appendBlock: { itemIndex?: number } | undefined;
	/** Insert at an index inside the list; `appendBlock`'s sibling for a block created between two. */
	insertBlock: undefined;
	metadataUpdate: { fields: string[] };
	undo: undefined;
	redo: undefined;
	/** Changes another editor made, written as given (`applyChanges`). */
	applyChanges: undefined;
	tableInsertRow: { rowIdx: number; side: 'above' | 'below' };
	tableDeleteRow: { rowIdx: number; crossBlock?: true };
	tableInsertColumn: { colIdx: number; side: 'left' | 'right' };
	/** A grid pasted from `rowIdx`/`colIdx`, the table grown to hold it. */
	tablePasteGrid: { rowIdx: number; colIdx: number; rows: number; cols: number };
	tableDeleteColumn: { colIdx: number; crossBlock?: true };
	tableReorderRow: { from: number; to: number };
	tableReorderColumn: { from: number; to: number };
	tableCycleAlignment: { colIdx: number };
	tableSetAlignment: { colIdx: number };
}

import type { DocPath } from '../core/coordinate-spaces';

export type OperationKind = keyof OperationDetailMap;

/** Correlated kind↔detail pair; detail is optional only where the map allows undefined. */
export type OpDescriptor = {
	[K in OperationKind]: undefined extends OperationDetailMap[K]
		? { kind: K; detail?: OperationDetailMap[K] }
		: { kind: K; detail: OperationDetailMap[K] };
}[OperationKind];

/**
 * `OpDescriptor` plus the document-absolute path that container and multi-list commits carry.
 * `eventPath` is a `DocPath` so the code that builds it cannot fall back to a plain `number[]`.
 */
export type ScopedOpDescriptor = OpDescriptor & { eventPath: DocPath };
