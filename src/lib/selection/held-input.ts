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
	/** A spellcheck replacement, any input an engine invents: no key matches one, so the
	 *  selection's owner refuses it. The block runs the browser's formatting first, as its chord. */
	| { readonly kind: 'other' }
	/** The keyboard's own edit, aimed past the selection: the owner ends the selection first and
	 *  leaves the edit to the block it lands in. */
	| { readonly kind: 'elsewhere' };

/** Null for input that is not the selection's: an IME's, undo and redo, a paste or a drop, and
 *  the delete half of a cut or a drag. `aimsAtSelection` reads its target, and a delete's way. */
export function heldInputOf(
	e: InputEvent,
	aimsAtSelection: (target: StaticRange, toward: DeleteDirection | null) => boolean
): HeldInput | null {
	const input = askedOf(e);
	if (!input) return null;
	// An input that names no target aims nowhere in particular, so the selection takes it; one no
	// key matches is refused wherever it aims.
	const target = input.kind === 'other' ? null : targetRange(e);
	const toward = input.kind === 'delete' ? input.direction : null;
	return !target || aimsAtSelection(target, toward) ? input : { kind: 'elsewhere' };
}

/** Whether a target from `from` to `to` acts on the selection: inside it, or a delete going outward
 *  as Backspace or Delete at the hidden caret goes. Across an end, it is the keyboard's own edit. */
export function aimsAtSpan<P>(
	from: P,
	to: P,
	{ start, end }: { start: P; end: P },
	order: (a: P, b: P) => number,
	toward: DeleteDirection | null
): boolean {
	if (order(from, start) >= 0 && order(to, end) <= 0) return true;
	// Not only next to the end: the browser's delete steps over hidden markers there.
	if (toward === 'forward') return order(from, end) >= 0;
	return toward === 'backward' && order(to, start) <= 0;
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
