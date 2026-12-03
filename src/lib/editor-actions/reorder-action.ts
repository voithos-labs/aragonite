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
	resolveNudgeUnit,
	resolveReorderUnit,
	type NudgeUnit,
	type ReorderUnit
} from '../tree-operations/reorder-unit';
import { blockNodeAt, documentBody, nodeAt } from '../tree-operations/node-primitives';
import { numberingOfList, renumberOrderedList } from '../tree-operations/list/ordered-markers';
import { getStateForNode } from '../block-lists/state-registry';
import { containerScopeState } from '../tree-operations/paste/parent-scope';
import { readCurrentSelection } from '../selection/native-bridge';
import { extendDocPath, docPathFrom } from '../core/coordinate-spaces';
import type { SelectionPoint } from '../selection/primitives';
import type { EditorActionsDeps, UndoController } from './deps';

/** Each move resolves to whether it landed. */
export interface ReorderAction {
	moveReorderUnit(fromPath: number[], toIndex: number): Promise<boolean>;
	nudgeReorderUnit(fromPath: number[], dir: -1 | 1): Promise<boolean>;
}

/** Where the caret lands in the moved block: the block below it at `tail`, at `offset`. */
interface CaretRide {
	tail: readonly number[];
	offset: number;
}

const AT_START: CaretRide = { tail: [], offset: CURSOR_START };

export function createReorderAction(
	deps: EditorActionsDeps,
	controller: UndoController
): ReorderAction {
	function caretOffset(): number {
		return readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus.offset ?? 0;
	}

	function commitReorder(
		unit: ReorderUnit,
		to: number,
		snapshot: { path: readonly number[]; offset: number },
		ride: CaretRide | null
	): Promise<boolean> {
		let landedAt = to;
		let settled = (): FixedUpEdit | null => null;
		// Where the moved block stands once the commit's fix-up merged anything around it.
		const movedTo = () => settled()?.moved ?? landedAt;
		// The caret moves with the block, so a block moved off screen scrolls back into view.
		const landing = (parentPath: readonly number[]) => () => {
			if (!ride) return null;
			const moved = extendDocPath(parentPath, movedTo());
			const held = docPathFrom([...moved, ...ride.tail]);
			// The caret's own block, unless the fix-up reshaped the moved block around it.
			if (ride.tail.length > 0 && blockNodeAt(deps.doc, held))
				return { path: held, offset: ride.offset };
			return { path: moved, offset: CURSOR_START };
		};

		if (unit.scope === 'document') {
			return controller.commitStructural({
				snapshot: { path: docPathFrom(snapshot.path), offset: snapshot.offset },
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
				announce: () => movedBlockToPosition(movedTo() + 1, deps.doc.children.length)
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
					movedTo() + 1,
					blockNodeAt(deps.doc, unit.parentPath)?.children?.length ?? 0
				)
		});
	}

	function resolveAndClamp(
		fromPath: number[],
		computeTo: (currentIndex: number) => number
	): { unit: ReorderUnit; to: number } | null {
		const unit = resolveReorderUnit(deps.doc, fromPath);
		if (!unit) return null;
		const parent = unit.scope === 'document' ? deps.doc : nodeAt(deps.doc, unit.parentPath);
		const total = parent?.children?.length ?? 0;
		const to = Math.max(0, Math.min(computeTo(unit.index), total - 1));
		if (to === unit.index) return null;
		return { unit, to };
	}

	async function run(
		fromPath: number[],
		computeTo: (currentIndex: number) => number
	): Promise<boolean> {
		const target = resolveAndClamp(fromPath, computeTo);
		if (!target) return false;
		// Drop any cross-block selection so the overlay does not fight the move; the commit's
		// landing places the caret again when the caller wants it.
		deps.selectionState.collapse();
		// A drag carries no live caret, so undo restores to the moved unit's pre-move path.
		const { unit } = target;
		const snapshot = { path: [...unit.parentPath, unit.index], offset: caretOffset() };
		return commitReorder(unit, target.to, snapshot, null);
	}

	/** A move that climbed out of the caret's block keeps the caret in its text; a block moved
	 *  itself lands it at its start; a caret outside the moved block stays where it is. */
	function rideOf({ unit, escalated }: NudgeUnit, caret: SelectionPoint | undefined) {
		if (!caret) return AT_START;
		const unitPath = [...unit.parentPath, unit.index];
		if (!unitPath.every((index, depth) => caret.path[depth] === index)) return null;
		return escalated ? { tail: caret.path.slice(unitPath.length), offset: caret.offset } : AT_START;
	}

	return {
		// A drop leaves the caret out, since focusing a block opens whatever a caret opens there (an
		// equation's source); the keyboard nudge moves the caret with the block.
		moveReorderUnit: (fromPath, toIndex) => run(fromPath, () => toIndex),
		nudgeReorderUnit: (fromPath, dir) => {
			const nudge = resolveNudgeUnit(deps.doc, fromPath, dir);
			if (!nudge) return Promise.resolve(false);
			deps.selectionState.collapse();
			const caret = readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus;
			const { unit } = nudge;
			// Undo puts the caret back where it was, in the moved block or not.
			const snapshot = caret ?? { path: [...unit.parentPath, unit.index], offset: 0 };
			return commitReorder(unit, unit.index + dir, snapshot, rideOf(nudge, caret));
		}
	};
}
