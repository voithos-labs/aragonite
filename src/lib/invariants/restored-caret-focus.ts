/**
 * G1.280: a caret the editor puts back (a collapse, an undo, the host's `select`, the find bar
 * closing) leaves focus inside the block it was put in, or no key reaches the caret.
 */

import { documentForCheck, type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

/** `box` is the block the caret was put in, null where it isn't mounted. */
export function checkRestoredCaretFocus(box: HTMLElement | null): InvariantViolation | null {
	if (!box) return null;
	const doc = documentForCheck('restored-caret-focus');
	if (!doc || box.contains(doc.activeElement)) return null;
	return {
		code: 'restored-caret-without-focus',
		message:
			'a caret put back left focus outside its block, so no key reaches it: a block with no text takes the caret through its own `parkCaret`'
	};
}
