/**
 * G1.279: while the editor holds a range, the block text or the held-range input that has focus
 * also holds the page's caret. A caret written outside the focused editable (into a rule, a rendered
 * equation) takes a phone's keyboard down, though focus never left text. Reading mode holds no caret
 * and is exempt.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import { readNativeSelection } from '../browser/selection-read';
import { TEXT_SURFACE_SELECTOR } from '../caret/block-content-selector';

/** `input` is the editor's held-range input, null before it mounts. */
export function checkRangeCaretInFocus(
	root: HTMLElement,
	input: HTMLElement | null,
	holdsRange: boolean,
	reading: boolean
): InvariantViolation | null {
	if (!holdsRange || reading) return null;
	const active = document.activeElement;
	if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
	if (active !== input && !active.matches(TEXT_SURFACE_SELECTOR)) return null;
	const live = readNativeSelection();
	if (live && active.contains(live.anchor.node)) return null;
	return {
		code: 'range-caret-outside-focus',
		message:
			"the editor holds a range and the page's caret sits outside the focused editable, so a phone's keyboard closes: park it through `parkRangeCaret`"
	};
}
