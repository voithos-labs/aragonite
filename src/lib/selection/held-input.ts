/**
 * What an input event asks of a selection the editor holds (a range across blocks, a widget
 * selected whole): the browser would send it to the hidden caret under that selection, so the
 * selection's owner reads it here and acts as the matching key does. Input a soft keyboard aims
 * past the selection (a suggestion tapped over a long-pressed word) is its own edit there.
 */

import { imeOwnsInput } from '../browser/composition';
import { readInput, targetRange, type DeleteDirection } from '../browser/input';

export type HeldInput =
	| { readonly kind: 'text'; readonly text: string }
	| { readonly kind: 'delete'; readonly direction: DeleteDirection }
	| { readonly kind: 'break'; readonly paragraph: boolean }
	/** A spellcheck replacement, the browser's own formatting, any input an engine invents: no key
	 *  matches one, so the selection's owner refuses it. */
	| { readonly kind: 'other' }
	/** The keyboard's own edit, aimed past the selection: the owner ends the selection first and
	 *  leaves the edit to the block it lands in. */
	| { readonly kind: 'elsewhere' };

/** Null for input that is not the selection's: an IME's, undo and redo, a paste or a drop, and
 *  the delete half of a cut or a drag. `aimsAtSelection` reads the input's target range. */
export function heldInputOf(
	e: InputEvent,
	aimsAtSelection: (target: StaticRange) => boolean
): HeldInput | null {
	const input = askedOf(e);
	if (!input) return null;
	// An input that names no target aims nowhere in particular, so the selection takes it.
	const target = targetRange(e);
	return !target || aimsAtSelection(target) ? input : { kind: 'elsewhere' };
}

/** Whether a target from `from` to `to` acts on the selection from `start` to `end`: inside it, or
 *  ending at its start, where a Backspace at a caret parked there aims. */
export function aimsAtSpan<P>(
	from: P,
	to: P,
	{ start, end }: { start: P; end: P },
	order: (a: P, b: P) => number
): boolean {
	return (order(from, start) >= 0 && order(to, end) <= 0) || order(to, start) === 0;
}

function askedOf(e: InputEvent): HeldInput | null {
	if (imeOwnsInput(e)) return null;
	const read = readInput(e);
	if (read.kind === 'insert') return { kind: 'text', text: e.data ?? '' };
	if (read.kind === 'break') return read;
	if (read.kind === 'replace' || read.kind === 'format' || read.kind === 'other') {
		return { kind: 'other' };
	}
	if (read.kind !== 'delete' || read.source !== 'keys') return null;
	return { kind: 'delete', direction: read.decided?.direction ?? 'backward' };
}
