/**
 * The copy and cut every block and the editor root share. Each kind of selection a surface can
 * copy is one `ClipboardArm`, written where that selection lives; `runClipboardCut` writes its
 * copy before anything awaits, then deletes what that copy read. A copy that writes nothing
 * leaves a caret's event to the browser, whose own copy does nothing there.
 */

import { holdsNativeRange, shownSelectionText } from '../../../browser/selection-read';
import { writeClipboardEvent, type ClipboardWrite } from '../../../browser/clipboard';

/**
 * One kind of selection a surface can copy: its copy says what to write and reads what its
 * removal deletes, so a cut writes exactly what a copy of the same selection writes.
 */
export interface ClipboardArm<Held = unknown> {
	/** What to write and what the removal needs; null when the selection isn't its kind.
	 *  Synchronous: a scripted cut's data closes as its dispatch ends. */
	copy(): ClipboardTake<Held> | null;
	/** Deletes what `copy` wrote, from what it read. Runs after a shown source is hidden. */
	remove(held: Held): void | Promise<void>;
}

/** What a `ClipboardArm`'s copy writes, and what it hands its removal. */
export interface ClipboardTake<Held = unknown> {
	write: ClipboardWrite;
	held: Held;
}

/** The first `ClipboardArm` that takes the selection, with its copy; null when none does. */
export function takeArm(
	arms: readonly ClipboardArm[]
): { arm: ClipboardArm; take: ClipboardTake } | null {
	for (const arm of arms) {
		const take = arm.copy();
		if (take) return { arm, take };
	}
	return null;
}

/** Writes the copy of the first `ClipboardArm` that takes the selection into `e` and cancels the
 *  browser's own; null when nothing was written. */
export function takeCopy(
	e: ClipboardEvent,
	arms: readonly ClipboardArm[]
): { arm: ClipboardArm; held: unknown } | null {
	const taken = takeArm(arms);
	if (taken && writeClipboardEvent(e, taken.take.write)) {
		e.preventDefault();
		return { arm: taken.arm, held: taken.take.held };
	}
	// The browser's own command over a range would write or delete text no arm read.
	if (holdsNativeRange()) e.preventDefault();
	return null;
}

/** Writes the copy and cancels the native cut, then waits for a shown source to hide (when
 *  `hideSource` showed one) and removes what the copy read. */
export async function runClipboardCut(
	e: ClipboardEvent,
	arms: readonly ClipboardArm[],
	hideSource?: () => { settled: Promise<void> } | null
): Promise<void> {
	const taken = takeCopy(e, arms);
	if (taken === null) return;
	// Already cancelled with the write; stated again where the removal starts.
	e.preventDefault();
	await hideSource?.()?.settled;
	await taken.arm.remove(taken.held);
}

/** What the user sees selected, for a selection that copies its shown text rather than its raw
 *  bytes. Copy only: no cut lists it, since it reads no bytes to remove. */
export const shownSelectionArm: ClipboardArm<null> = {
	copy: () => ({ write: { text: shownSelectionText() }, held: null }),
	remove: () => {}
};
