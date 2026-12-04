/**
 * Writes the ancestor fix-up's results to state (`tree-operations/chain-rebuild.ts`): a
 * container that collapsed after an edit (an `AncestrySeamFold`) splices its parent's children,
 * a list the commit's own change never covers, so that list's ids and refs are resynced here.
 * It also says where the caret goes once a container read its bytes again: at the same byte,
 * in whichever block those bytes now read as.
 */

import type { CstNode } from '../core/nodes';
import type { AncestrySeamFold } from '../tree-operations/chain-rebuild';
import {
	applyStructuralChangeToIdsRefs,
	type StructuralChange
} from '../tree-operations/structural-change';
import { spliceMany } from '../tree-operations/splice-many';
import { assignIds } from '../block-id';
import { getStateForNode } from '../block-lists/state-registry';
import { replaceRefs } from '../block-lists/child-refs';
import type { BlockComponent } from '../block-component';
import type { EditorActionsDeps } from './deps';
import type { NodeView } from '../core/node-views';
import type { Relanding } from '../action-contracts';
import { docPathFrom } from '../core/coordinate-spaces';
import { assertInvariant, type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import { blockByteOfLeaf, leafAtBlockByte } from '../tree-operations/container-offsets';
import { blockNodeAt, nodeAt } from '../tree-operations/node-primitives';
import { caretTargetFor } from '../selection/caret-target';
import type { CaretPosition } from '../selection/primitives';

/** Where the collapsed container's first byte ended up, as a document path. */
export interface FoldLanding {
	path: number[];
	offset: number;
}

/**
 * Resync ids and refs for every collapse and return the function that undoes them, which a
 * commit rolling back runs beside its own restores.
 */
export function publishAncestryFolds(
	deps: EditorActionsDeps,
	folds: readonly AncestrySeamFold[]
): () => void {
	const unpublish = folds.map((fold) =>
		publishScopeChange(deps, fold.owner ?? undefined, fold.change)
	);
	return () => {
		for (let i = unpublish.length - 1; i >= 0; i--) unpublish[i]();
		restoreFoldedChildren(folds);
	};
}

/** Puts back every array the collapses spliced, newest first; alone, for a rollback that runs
 *  before their publish. A collapse recreates several nodes, so nothing narrower restores them. */
export function restoreFoldedChildren(folds: readonly AncestrySeamFold[]): void {
	for (let i = folds.length - 1; i >= 0; i--) {
		const fold = folds[i];
		spliceMany(fold.siblings, 0, fold.siblings.length, fold.before);
	}
}

/** Where the caret goes after a collapse recreated the blocks in its range. The last collapse is
 *  the outermost (innermost rebuilds first), so its index is the only one still addressable. */
export function foldLandingFor(
	folds: readonly AncestrySeamFold[],
	scopePath: readonly number[]
): FoldLanding | null {
	const fold = folds[folds.length - 1];
	if (!fold) return null;
	return {
		path: [...scopePath.slice(0, fold.depth), fold.landing.index],
		offset: fold.landing.offset
	};
}

/** The byte of `container`'s raw that offset `offset` of its leaf at `leafPath` sits at, an opaque
 *  body included (G1.237); 0, the container's first byte, where none does. */
export function leafByteIn(
	container: NodeView,
	leafPath: readonly number[],
	offset: number
): number {
	const byte = blockByteOfLeaf(container, leafPath, offset);
	assertInvariant('relanding-byte', () => checkRelandingByte(byte, leafPath));
	return byte ?? 0;
}

/** The caret at byte `byte` of the block at `path`, read on into the blocks after it where the
 *  byte lies past that block's bytes, with the blocks it crossed as the window. */
export function relandAt(
	deps: EditorActionsDeps,
	path: readonly number[],
	byte: number
): Relanding {
	const list = nodeAt(deps.doc, path.slice(0, -1))?.children ?? [];
	let index = path[path.length - 1];
	let rest = byte;
	// Each later block's bytes start after its own leading blank lines.
	while (index + 1 < list.length && rest >= list[index].raw.length) {
		rest = Math.max(0, rest - list[index].raw.length - list[index + 1].leadingTrivia.length);
		index++;
	}
	const at = [...path.slice(0, -1), index];
	const node = blockNodeAt(deps.doc, at);
	const inner = node?.children?.length ? leafAtBlockByte(node, rest) : null;
	return {
		caret: inner ? caretAt(deps, [...at, ...inner.path], inner.offset) : caretAt(deps, at, rest),
		window: windowAt(path, index - path[path.length - 1] + 1)
	};
}

/** The position at `path` resolved to a leaf. */
export function caretAt(
	deps: EditorActionsDeps,
	path: readonly number[],
	offset: number
): CaretPosition {
	const block: CaretPosition = { path: docPathFrom(path), offset };
	const leaf = caretTargetFor(deps.doc, block);
	return leaf ? { path: leaf.leafPath, offset: leaf.offset } : block;
}

/** `count` blocks from `at` (the path's own index by default) in the list that holds `path`. */
export function windowAt(path: readonly number[], count: number, at = path[path.length - 1]) {
	return { list: docPathFrom(path.slice(0, -1)), at, count };
}

/** G1.237: a relanding found the leaf's byte in its container; null means the leaf is not in that
 *  container, and the caret would go to the container's first byte. */
function checkRelandingByte(
	byte: number | null,
	leafPath: readonly number[]
): InvariantViolation | null {
	if (byte !== null) return null;
	return {
		code: 'relanding-byte',
		message: `relanding: no byte for the leaf at [${leafPath.join(',')}] in its container`
	};
}

/** A splice made outside a structural commit, written to ids and refs as a commit writes its
 *  change; returns their undo. `owner` is the container whose children moved, or none. */
export function publishScopeChange(
	deps: EditorActionsDeps,
	owner: CstNode | undefined,
	change: StructuralChange
): () => void {
	if (change.op === 'noop') return () => {};
	if (!owner) {
		const savedIds = [...deps.blockIds];
		const savedRefs = [...deps.blockRefs];
		publishDocScope(deps, change);
		return () => {
			deps.setBlockIds(savedIds);
			deps.setBlockRefs(savedRefs);
		};
	}
	const state = getStateForNode(owner);
	const savedIds = owner.childIds;
	const savedRefs: (BlockComponent | undefined)[] = state ? [...state.innerBlockRefs] : [];
	publishContainerScope(owner, change);
	return () => {
		owner.childIds = savedIds;
		if (state) replaceRefs(state.innerBlockRefs, savedRefs);
	};
}

function publishDocScope(deps: EditorActionsDeps, change: StructuralChange): void {
	const ids = [...deps.blockIds];
	const refs = [...deps.blockRefs];
	applyStructuralChangeToIdsRefs(change, ids, refs);
	deps.setBlockIds(ids);
	deps.setBlockRefs(refs);
}

/**
 * Ids live on the owner node, which is what an unmounted container's BlockListState reads back;
 * refs live on the state and only exist while the container is mounted.
 */
function publishContainerScope(owner: CstNode, change: StructuralChange): void {
	const state = getStateForNode(owner);
	// A never-mounted container has no ids to keep, so fresh ids for the surviving children are
	// the whole answer; the change applied to an array that never held them misshapes it (G1.36).
	if (!owner.childIds) {
		owner.childIds = assignIds(owner.children ?? []);
		return;
	}
	const ids = [...owner.childIds];
	const refs: (BlockComponent | undefined)[] = state ? [...state.innerBlockRefs] : [];
	applyStructuralChangeToIdsRefs(change, ids, refs);
	owner.childIds = ids;
	if (state) replaceRefs(state.innerBlockRefs, refs);
}
