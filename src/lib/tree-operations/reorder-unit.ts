/**
 * Which block a reorder moves. A block is a reorder unit where its parent declares
 * `reorderChildren` (a capability, so a plugin container opts in as the built-ins do) or is the
 * root, unless it is a title row, which nothing trades places with. A drag stops at an opaque
 * container, whose children never leave it; a one-step move takes the nearest enclosing unit that
 * has a sibling on its side, so a block with nothing to trade places with moves what holds it, an
 * opaque container whole. The runs of a loose list are one list to it: an item at a run's edge
 * trades places across the blank line, and the runs move together.
 */

import type { AnyBlockKind, Document } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { tryGetBlockKindDescriptor } from '../schema/block-kind-descriptor';
import { reservedChromeKindOf } from '../schema/reserved-chrome';
import { nodeAt } from './node-primitives';
import { facingRun, firstRun, lastRun, nextRun, type ItemAt } from './list/list-runs';

export interface ReorderUnit {
	parentPath: number[];
	index: number;
	/** The root reorders structurally; a container reorders through its own commit scope. */
	scope: 'document' | 'container';
}

/** The unit a drag from `path` moves, or null inside an opaque container. */
export function resolveReorderUnit(doc: Document, path: number[]): ReorderUnit | null {
	return dragged(doc, path)?.unit ?? null;
}

/** A drag from `path` dropped before child `to` of its unit's parent, as the place the unit lands,
 *  or null where nothing moves. */
export function resolveDrop(
	doc: Document,
	path: number[],
	to: number
): { unit: ReorderUnit; to: number } | null {
	const found = dragged(doc, path);
	if (!found) return null;
	const { unit, first } = found;
	const last = childrenAt(doc, unit.parentPath).length - 1;
	const at = Math.max(first, Math.min(to, last));
	return at === unit.index ? null : { unit, to: at };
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
		const { first } = parentRole(doc, parentPath);
		const index = path[depth - 1];
		if (first === null || index < first) continue;
		const siblings = childrenAt(doc, parentPath);
		const group = runGroup(siblings, index);
		const ends = group ?? { first: index, last: index };
		const beside = dir > 0 ? ends.last + 1 : ends.first - 1;
		if (beside >= first && beside < siblings.length) {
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

/** The first child of a `kind` block that moves among its siblings, or null where none does: a
 *  title row is no unit, and nothing trades places with it. */
export function firstMovingChild(kind: AnyBlockKind): number | null {
	if (!tryGetBlockKindDescriptor(kind)?.reorderChildren) return null;
	return reservedChromeKindOf(kind) === undefined ? 0 : 1;
}

/* ---- Internal ---- */

function dragged(doc: Document, path: number[]): { unit: ReorderUnit; first: number } | null {
	for (let depth = path.length; depth >= 1; depth--) {
		const { first, opaque } = parentRole(doc, path.slice(0, depth - 1));
		if (first !== null && path[depth - 1] >= first) return { unit: unitAt(path, depth), first };
		if (opaque) return null;
	}
	return null;
}

function childrenAt(doc: Document, parentPath: number[]): readonly NodeView[] {
	return (parentPath.length === 0 ? doc : nodeAt(doc, parentPath))?.children ?? [];
}

/** The first and last run of the loose list `siblings[index]` belongs to, or null for one run. */
function runGroup(siblings: readonly NodeView[], index: number) {
	if (siblings[index]?.kind !== 'list') return null;
	const first = firstRun(siblings, index);
	const last = lastRun(siblings, index);
	return first === last ? null : { first, last };
}

function unitAt(path: number[], depth: number): ReorderUnit {
	const parentPath = path.slice(0, depth - 1);
	const scope = parentPath.length === 0 ? 'document' : 'container';
	return { parentPath, index: path[depth - 1], scope };
}

// The root is identified structurally, never by kind: a plugin may register 'document' as a block
// kind, and such a node is just another container.
function parentRole(
	doc: Document,
	parentPath: number[]
): { first: number | null; opaque: boolean } {
	if (parentPath.length === 0) return { first: 0, opaque: false };
	const kind = nodeAt(doc, parentPath)?.kind;
	if (!kind || kind === 'document') return { first: null, opaque: false };
	const opaque = tryGetBlockKindDescriptor(kind)?.containerContract === 'opaque';
	return { first: firstMovingChild(kind), opaque };
}
