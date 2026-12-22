/**
 * G1.156: an undo or redo leaves the document at its entry's bytes. A write that lands while the
 * entry is being installed (a block repairing itself as the caret leaves it, say) would be a new
 * edit inside the undo, and would clear the redo stack.
 *
 * G1.358: once a peer has written, an entry's trail is its step, and the text it leaves is checked.
 *
 * G1.246: a drawing's save lands before the undo reads its step, so that undo takes it back.
 */
import type { Document } from '../core/nodes';
import { serialize } from '../core/serializer';
import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

export function checkInstalledEntry(
	op: 'undo' | 'redo',
	snapshot: Document,
	doc: Document
): InvariantViolation | null {
	const off = offBytes(serialize(snapshot), doc);
	if (off === null) return null;
	return {
		code: 'history-install',
		message: `${op} left the document off its entry's bytes ${off}`
	};
}

/** G1.358: an entry with a trail leaves the text before it with the trail's step undone. */
export function checkTrailInstalled(
	op: 'undo' | 'redo',
	expected: string,
	doc: Document
): InvariantViolation | null {
	const off = offBytes(expected, doc);
	if (off === null) return null;
	return { code: 'trail-install', message: `${op} left the document off its trail's bytes ${off}` };
}

/** Where `doc` first differs from `expected`, with both texts from there; null where it doesn't. */
function offBytes(expected: string, doc: Document): string | null {
	const installed = serialize(doc);
	if (installed === expected) return null;
	let at = 0;
	while (installed[at] === expected[at]) at++;
	const excerpt = (text: string) => JSON.stringify(text.slice(at, at + 40));
	return `at ${at}: ${excerpt(installed)}, not ${excerpt(expected)}`;
}

/** `waiting` drafts a save opened and left uncommitted when it returned. */
export function checkSavesCommitted(waiting: number): InvariantViolation | null {
	if (waiting === 0) return null;
	return {
		code: 'save-before-swap',
		message: `a drawing's save returned with ${waiting} draft(s) not yet committed; commit before save returns, or the undo can't take the write back`
	};
}
