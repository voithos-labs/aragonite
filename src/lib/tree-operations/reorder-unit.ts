/**
 * Which block a reorder moves. A block is a reorder unit where its parent declares
 * `reorderChildren` (a capability, so a plugin container opts in as the built-ins do) or is the
 * root. A drag stops at an opaque container, whose children never leave it; a one-step move takes
 * the nearest enclosing unit that has a sibling on its side, so a block with nothing to trade places
 * with moves what holds it, an opaque container whole.
 */

import type { Document } from '../core/nodes';
import { tryGetBlockKindDescriptor } from '../schema/block-kind-descriptor';
import { nodeAt } from './node-primitives';

export interface ReorderUnit {
	parentPath: number[];
	index: number;
	/** The root reorders structurally; a container reorders through its own commit scope. */
	scope: 'document' | 'container';
}

/** A one-step move's unit; `escalated` when it is not the unit a drag from the same path takes. */
export interface NudgeUnit {
	unit: ReorderUnit;
	escalated: boolean;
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

/** The unit Alt+Arrow or a menu's move takes from `path` one step towards `dir`, or null where no
 *  enclosing unit has a sibling on that side. */
export function resolveNudgeUnit(doc: Document, path: number[], dir: -1 | 1): NudgeUnit | null {
	const dragged = resolveReorderUnit(doc, path);
	for (let depth = path.length; depth >= 1; depth--) {
		const parentPath = path.slice(0, depth - 1);
		if (!parentRole(doc, parentPath).reorders) continue;
		const to = path[depth - 1] + dir;
		const count = (parentPath.length === 0 ? doc : nodeAt(doc, parentPath))?.children?.length ?? 0;
		if (to < 0 || to >= count) continue;
		return { unit: unitAt(path, depth), escalated: dragged?.parentPath.length !== depth - 1 };
	}
	return null;
}

/* ---- Internal ---- */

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
