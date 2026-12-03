/**
 * Which block a reorder moves. A block is a reorder unit where its parent declares
 * `reorderChildren` (a capability, so a plugin container opts in as the built-ins do) or is the
 * root. A drag stops at an opaque container, whose children never leave it; a one-step move takes
 * the nearest enclosing unit that has a sibling on its side, so a block with nothing to trade places
 * with moves what holds it, an opaque container whole. The runs of a loose list are one list to it:
 * an item at a run's edge trades places across the blank line, and the runs move together.
 */

import type { Document } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { tryGetBlockKindDescriptor } from '../schema/block-kind-descriptor';
import { nodeAt } from './node-primitives';
import { lastRun, nextRun, previousRun } from './list/list-runs';

export interface ReorderUnit {
	parentPath: number[];
	index: number;
	/** The root reorders structurally; a container reorders through its own commit scope. */
	scope: 'document' | 'container';
}

/** The unit a drag from `path` moves, or null inside an opaque container. */
export function resolveReorderUnit(doc: Document, path: number[]): ReorderUnit | null {
	for (let depth = path.length; depth >= 1; depth--) {
		const parentPath = path.slice(0, depth - 1);
		const parent = parentRole(doc, parentPath);
		if (parent.reorders) return unitAt(path, depth);
		if (parent.opaque) return null;
	}
	return null;
}

/** An item of the list at `listPath`. */
export interface ItemAt {
	listPath: number[];
	index: number;
}

/** One step of Alt+Arrow or a menu's move: `unit` goes to `to`, or, where `group` names a loose
 *  list's runs, the block beside them goes to their other side; or two runs trade facing items. */
export type NudgeMove =
	| {
			kind: 'reorder';
			unit: ReorderUnit;
			to: number;
			group: { first: number; last: number } | null;
	  }
	| { kind: 'swap'; item: ItemAt; facing: ItemAt };

/** What one step from `path` towards `dir` moves, or null where nothing around it can move. */
export function resolveNudgeUnit(doc: Document, path: number[], dir: -1 | 1): NudgeMove | null {
	for (let depth = path.length; depth >= 1; depth--) {
		const parentPath = path.slice(0, depth - 1);
		if (!parentRole(doc, parentPath).reorders) continue;
		const siblings = childrenAt(doc, parentPath);
		const index = path[depth - 1];
		const group = runGroup(siblings, index);
		const ends = group ?? { first: index, last: index };
		const beside = dir > 0 ? ends.last + 1 : ends.first - 1;
		if (beside >= 0 && beside < siblings.length) {
			if (!group) return { kind: 'reorder', unit: unitAt(path, depth), to: beside, group };
			const unit = { ...unitAt(path, depth), index: beside };
			return { kind: 'reorder', unit, to: dir > 0 ? ends.first : ends.last, group };
		}
		const facing = facingRun(doc, parentPath, dir);
		if (facing) return { kind: 'swap', item: { listPath: parentPath, index }, facing };
	}
	return null;
}

/** Where `item` stands in its whole Markdown list, every run counted: its place from 1, of how many. */
export function placeInList(doc: Document, item: ItemAt): { at: number; of: number } {
	const siblings = childrenAt(doc, item.listPath.slice(0, -1));
	const run = item.listPath[item.listPath.length - 1];
	const { first, last } = runGroup(siblings, run) ?? { first: run, last: run };
	let at = item.index + 1;
	let of = 0;
	for (let j = first; j >= 0 && j <= last; j = nextRun(siblings, j)) {
		const items = siblings[j].children?.length ?? 0;
		if (j < run) at += items;
		of += items;
	}
	return { at, of };
}

/* ---- Internal ---- */

function childrenAt(doc: Document, parentPath: number[]): readonly NodeView[] {
	return (parentPath.length === 0 ? doc : nodeAt(doc, parentPath))?.children ?? [];
}

/** The first and last run of the loose list `siblings[index]` belongs to, or null for one run. */
function runGroup(siblings: readonly NodeView[], index: number) {
	if (siblings[index]?.kind !== 'list') return null;
	let first = index;
	for (let j = previousRun(siblings, first); j >= 0; j = previousRun(siblings, j)) first = j;
	const last = lastRun(siblings, index);
	return first === last ? null : { first, last };
}

/** The facing item of the next run of the list at `listPath` towards `dir`, if one follows. */
function facingRun(doc: Document, listPath: number[], dir: -1 | 1): ItemAt | null {
	if (listPath.length === 0 || nodeAt(doc, listPath)?.kind !== 'list') return null;
	const outer = listPath.slice(0, -1);
	const siblings = childrenAt(doc, outer);
	const at = listPath[listPath.length - 1];
	const run = dir > 0 ? nextRun(siblings, at) : previousRun(siblings, at);
	if (run < 0) return null;
	const items = siblings[run].children?.length ?? 0;
	return { listPath: [...outer, run], index: dir > 0 ? 0 : items - 1 };
}

function unitAt(path: number[], depth: number): ReorderUnit {
	const parentPath = path.slice(0, depth - 1);
	const scope = parentPath.length === 0 ? 'document' : 'container';
	return { parentPath, index: path[depth - 1], scope };
}

// The root is identified structurally, never by kind: a plugin may register 'document' as a block
// kind, and such a node is just another container.
function parentRole(doc: Document, parentPath: number[]): { reorders: boolean; opaque: boolean } {
	if (parentPath.length === 0) return { reorders: true, opaque: false };
	const kind = nodeAt(doc, parentPath)?.kind;
	const descriptor = kind && kind !== 'document' ? tryGetBlockKindDescriptor(kind) : undefined;
	return {
		reorders: !!descriptor?.reorderChildren,
		opaque: descriptor?.containerContract === 'opaque'
	};
}
