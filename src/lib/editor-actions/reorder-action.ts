/**
 * Moving a block among its siblings, for drag-and-drop and the keyboard nudge, as one commit.
 * A move can make two neighbours merge, so the caret and the announcement use the index the
 * reorder reports, not the destination the clamp picked.
 */

import { CURSOR_START } from '../block-component';
import { movedBlockToPosition } from '../a11y-strings';
import { reorderChildrenWithTrivia } from '../tree-operations/reorder';
import type { FixedUpEdit } from '../tree-operations/fix-up/apply';
import {
	placeInList,
	resolveDrop,
	resolveNudgeUnit,
	type NudgeMove,
	type ReorderUnit
} from '../tree-operations/reorder-unit';
import { blockNodeAt, documentBody } from '../tree-operations/node-primitives';
import {
	numberingOfList,
	renumberOrderedList,
	standMovedItem
} from '../tree-operations/list/ordered-markers';
import { getStateForNode } from '../block-lists/state-registry';
import { containerScopeState } from '../tree-operations/parent-scope';
import { readCurrentSelection } from '../selection/native-bridge';
import { extendDocPath, docPathFrom } from '../core/coordinate-spaces';
import type { SelectionPoint } from '../selection/primitives';
import type { EditorActionsDeps, UndoController } from './deps';
import type { ByteChange } from '../tree-operations/byte-changes';
import { blockRange, byteIn } from './commit/change-record';

/** Each move resolves to whether it landed. */
export interface ReorderAction {
	moveReorderUnit(fromPath: number[], toIndex: number): Promise<boolean>;
	nudgeReorderUnit(fromPath: number[], dir: -1 | 1): Promise<boolean>;
}

/** Where the caret lands: the path of its own block once the moved block stands at `movedTo`. */
interface CaretRide {
	path(movedTo: number): readonly number[];
	offset: number;
}

type Snapshot = { path: readonly number[]; offset: number };

/** How far a loose list's runs shift as the block beside them hops to their other side. */
const groupShift = (move: Extract<NudgeMove, { kind: 'reorder' }>) =>
	move.to > move.unit.index ? -1 : 1;

export function createReorderAction(
	deps: EditorActionsDeps,
	controller: UndoController
): ReorderAction {
	function caretOffset(): number {
		return readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus.offset ?? 0;
	}

	/** `shown` is the index the announcement names once the moved block stands at `movedTo`. */
	function commitReorder(
		unit: ReorderUnit,
		to: number,
		snapshot: Snapshot,
		ride: CaretRide | null,
		shown: (movedTo: number) => number
	): Promise<boolean> {
		let landedAt = to;
		let settled = (): FixedUpEdit | null => null;
		// Where the moved block stands once the commit's fix-up merged anything around it.
		const movedTo = () => settled()?.moved ?? landedAt;
		// The caret moves with the block, so a block moved off screen scrolls back into view.
		const landing = (parentPath: readonly number[]) => () => {
			if (!ride) return null;
			const moved = extendDocPath(parentPath, movedTo());
			const held = docPathFrom(ride.path(movedTo()));
			// The caret's own block, unless the fix-up reshaped the moved block around it.
			if (blockNodeAt(deps.doc, held)) return { path: held, offset: ride.offset };
			return { path: moved, offset: CURSOR_START };
		};

		const child = (i: number) => [...unit.parentPath, i];
		const exact = () =>
			movedBytes(child(unit.index), child(unit.index + Math.sign(to - unit.index)), child(to));
		if (unit.scope === 'document') {
			return controller.commitStructural({
				snapshot: { path: docPathFrom(snapshot.path), offset: snapshot.offset },
				exact,
				op: {
					kind: 'reorder',
					detail: { from: unit.index, to },
					eventPath: docPathFrom([unit.index])
				},
				mutate: (children, docScope) => {
					const moved = reorderChildrenWithTrivia(
						documentBody(deps.doc, children),
						unit.index,
						to,
						deps.sharing,
						deps.reading.grammar
					);
					landedAt = moved.landing;
					settled = docScope.describeEdit({
						moved: { to: landedAt, uncovered: moved.uncovered }
					});
					return moved.change;
				},
				landing: landing([]),
				announce: () => movedBlockToPosition(shown(movedTo()) + 1, deps.doc.children.length)
			});
		}

		const parent = blockNodeAt(deps.doc, unit.parentPath);
		if (!parent) return Promise.resolve(false);
		return controller.commitContainerStructural({
			containerNode: parent,
			path: unit.parentPath,
			// A drop can land after autoscroll carried the parent's mounted part out of the window.
			state: containerScopeState({ resolveState: getStateForNode }, parent),
			snapshot: { path: docPathFrom(snapshot.path), offset: snapshot.offset },
			exact,
			op: {
				kind: 'reorder',
				detail: { from: unit.index, to },
				eventPath: docPathFrom(unit.parentPath)
			},
			mutate: (scope) => {
				// Read before the move, which can take the first two items and their numbers elsewhere.
				// The document stands nowhere and holds no numbers.
				const numbering = scope.place && numberingOfList(scope.place);
				const moved = reorderChildrenWithTrivia(
					scope.body,
					unit.index,
					to,
					scope.sharing,
					deps.reading.grammar
				);
				landedAt = moved.landing;
				standMovedItem(scope.node, landedAt, scope.place, scope.sharing, deps.reading.grammar);
				settled = scope.describeEdit({ moved: { to: landedAt, uncovered: moved.uncovered } });
				// Only an ordered list renumbers, from the first place the move touched.
				const from = Math.min(unit.index, landedAt);
				if (numbering)
					renumberOrderedList(scope.node, from, numbering, scope.sharing, deps.reading.grammar);
				return moved.change;
			},
			landing: landing(unit.parentPath),
			// Re-resolved, not `parent`: the commit's copy-before-write replaced that node, so the
			// one resolved above still holds the pre-move children.
			announce: () =>
				movedBlockToPosition(
					shown(movedTo()) + 1,
					blockNodeAt(deps.doc, unit.parentPath)?.children?.length ?? 0
				)
		});
	}

	/** The block at `moved` moved past the one at `over`, as bytes before the move: its bytes and the
	 *  blank lines up to `next`, the block beside it, go out, and come in on the far side of `over`. */
	function movedBytes(moved: number[], next: number[], over: number[]): ByteChange[] | null {
		const [own, beside, past] = [moved, next, over].map(bytesOf);
		if (!own || !past || !beside) return null;
		const down = beside.from > own.from;
		const text = deps.bytes.source();
		const [lo, hi, cut, at] = down
			? [own.from, beside.from, own.to, past.to]
			: [beside.to, own.to, own.from, past.from];
		const out = { from: lo, to: hi, insert: '' };
		const into = { from: at, to: at, insert: text.slice(cut, hi) + text.slice(lo, cut) };
		return down ? [out, into] : [into, out];
	}

	/** Where the bytes of the block at `path` start and end, past its blank lines. */
	function bytesOf(path: readonly number[]): { from: number; to: number } | null {
		const of = deps.bytes.measured();
		const range = blockRange(of.doc, path);
		return range && { from: byteIn(of, range.from), to: byteIn(of, range.to) };
	}

	async function run(fromPath: number[], toIndex: number): Promise<boolean> {
		const target = resolveDrop(deps.doc, fromPath, toIndex);
		if (!target) return false;
		// Drop any cross-block selection so the overlay does not fight the move; the commit's
		// landing places the caret again when the caller wants it.
		deps.selectionState.collapse();
		// A drag carries no live caret, so undo restores to the moved unit's pre-move path.
		const { unit } = target;
		const snapshot = { path: [...unit.parentPath, unit.index], offset: caretOffset() };
		return commitReorder(unit, target.to, snapshot, null, (at) => at);
	}

	/** The caret keeps its place in its own text as its block moves, alone, with what holds it or
	 *  with a loose list's runs; a caret outside stays put, and one nothing reports goes to the start. */
	function rideOf(
		move: Extract<NudgeMove, { kind: 'reorder' }>,
		caret: SelectionPoint | undefined
	): CaretRide | null {
		const { unit, group } = move;
		const at = unit.parentPath.length;
		if (!caret) return { path: (movedTo) => [...unit.parentPath, movedTo], offset: CURSOR_START };
		if (!unit.parentPath.every((index, depth) => caret.path[depth] === index)) return null;
		const tail = caret.path.slice(at + 1);
		const mine = caret.path[at];
		if (group && mine >= group.first && mine <= group.last) {
			const shifted = mine + groupShift(move);
			return { path: () => [...unit.parentPath, shifted, ...tail], offset: caret.offset };
		}
		if (mine !== unit.index) return null;
		return { path: (movedTo) => [...unit.parentPath, movedTo, ...tail], offset: caret.offset };
	}

	/** Two runs of a loose list trade their facing items, one commit over both lists, each renumbered
	 *  from the place the trade touched. */
	function swapAcrossRuns(
		move: Extract<NudgeMove, { kind: 'swap' }>,
		snapshot: Snapshot,
		caret: SelectionPoint | undefined
	): Promise<boolean> {
		const { item, facing } = move;
		const scopeAt = (listPath: number[]) => {
			const node = blockNodeAt(deps.doc, listPath)!;
			const state = containerScopeState({ resolveState: getStateForNode }, node);
			return { node, path: listPath, state };
		};
		const itemPath = [...item.listPath, item.index];
		const rides = !caret || itemPath.every((index, depth) => caret.path[depth] === index);
		const tail = caret ? caret.path.slice(itemPath.length) : [];
		const facingPath = [...facing.listPath, facing.index];
		const down = item.listPath.at(-1)! < facing.listPath.at(-1)!;
		const [upper, lower] = down ? [item, facing] : [facing, item];
		return controller.commitMultiScope({
			// The lower run goes first, so the upper run's fix-up reads the bytes the trade left below it.
			scopes: [scopeAt(lower.listPath), scopeAt(upper.listPath)],
			snapshot: { path: docPathFrom(snapshot.path), offset: snapshot.offset },
			exact: () => movedBytes(itemPath, facingPath, facingPath),
			mutate: ([low, up]) => {
				const [own, other] = down ? [up, low] : [low, up];
				// Read before the trade, which changes the numbers both runs show.
				const ownNumbering = own.place && numberingOfList(own.place);
				const otherNumbering = other.place && numberingOfList(other.place);
				const [moving] = own.children.splice(item.index, 1, other.children[facing.index]);
				other.children.splice(facing.index, 1, moving);
				const { grammar } = deps.reading;
				// The upper item stands first, so the lower one stands at its new indent.
				standMovedItem(up.node, upper.index, up.place, up.sharing, grammar);
				standMovedItem(low.node, lower.index, low.place, low.sharing, grammar);
				if (ownNumbering)
					renumberOrderedList(own.node, item.index, ownNumbering, own.sharing, grammar);
				if (otherNumbering)
					renumberOrderedList(other.node, facing.index, otherNumbering, other.sharing, grammar);
				const traded = (at: number) => ({ op: 'replace', at, count: 1, newCount: 1 }) as const;
				return [traded(lower.index), traded(upper.index)];
			},
			op: {
				kind: 'reorder',
				detail: { from: item.index, to: facing.index },
				eventPath: docPathFrom(item.listPath)
			},
			announce: () => {
				const { at, of } = placeInList(deps.doc, facing);
				return movedBlockToPosition(at, of);
			},
			landing: () =>
				rides
					? {
							path: docPathFrom([...facingPath, ...tail]),
							offset: caret?.offset ?? CURSOR_START
						}
					: null
		});
	}

	return {
		// A drop leaves the caret out, since focusing a block opens whatever a caret opens there (an
		// equation's source); the keyboard nudge moves the caret with the block.
		moveReorderUnit: run,
		nudgeReorderUnit: (fromPath, dir) => {
			const move = resolveNudgeUnit(deps.doc, fromPath, dir);
			if (!move) return Promise.resolve(false);
			deps.selectionState.collapse();
			const caret = readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus;
			// Undo puts the caret back where it was, in the moved block or not.
			const snapshot = caret ?? { path: fromPath, offset: 0 };
			if (move.kind === 'swap') return swapAcrossRuns(move, snapshot, caret);
			// Runs of a loose list moved together are what was moved, not the block they passed.
			const { group } = move;
			const shown = group ? () => group.first + groupShift(move) : (at: number) => at;
			return commitReorder(move.unit, move.to, snapshot, rideOf(move, caret), shown);
		}
	};
}
