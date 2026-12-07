/**
 * What the modules below editor-actions need from the commit and undo layer: a paste, a drop, a
 * range removal or indent, a list move. Declared here rather than imported, which keeps the
 * `tree-operations -> editor-actions` and `tree-operations -> block-lists` edges out of the graph.
 */

import type {
	ContentWrite,
	CommitMultiScopeArgs,
	LeafTextOptions,
	LeafWriteResult,
	MultiScopeTarget,
	ReplaceFocus,
	ReplaceOptions
} from '../action-contracts';
import type { CstNode } from '../core/nodes';
import type { OpDescriptor } from '../schema/operations';
import type { NodeView } from '../core/node-views';

export type { CommitMultiScopeArgs, MultiScopeTarget };

export interface PasteCommitCoordinator {
	commitMultiScope<const S extends readonly MultiScopeTarget[]>(
		args: CommitMultiScopeArgs<S>
	): Promise<boolean>;
	/** Resolve a container node to its mounted reactive state. */
	resolveState(node: NodeView): MultiScopeTarget['state'] | undefined;
	/** Write `text` into the leaf at `leafPath` as one commit at its parent list, through the write
	 *  every keystroke takes. */
	commitLeafText(leafPath: number[], text: string, opts: LeafTextOptions): Promise<LeafWriteResult>;
	/** Write `text` as the leaf's bytes through the write a keystroke ends in, as edit `op`: in place
	 *  while the block keeps its kind, else a commit at its list. Offsets are the leaf's. */
	writeAsTyped(
		leafPath: readonly number[],
		text: string,
		preEditOffset: number,
		caret: number,
		op: OpDescriptor
	): ContentWrite;
	/** Whether `writeAsTyped` of `text` at `leafPath` leaves those bytes and no others. */
	landsAsWritten(leafPath: readonly number[], text: string): boolean;
	/** Replace the block at `blockPath` as one commit at its parent list, resolving to how many blocks
	 *  landed or null; `snapshotOffset` is undo's caret in the block when nothing is focused. */
	replaceBlock(
		blockPath: number[],
		replacement: CstNode[],
		focus: ReplaceFocus,
		opts: ReplaceOptions
	): Promise<number | null>;
	/** Create a paragraph holding `text` before the child `boundaryPath` names, or after the last
	 *  child when it names one past the end, as one commit at that list; caret after the text. */
	insertParagraph(boundaryPath: number[], text: string): Promise<boolean>;
}
