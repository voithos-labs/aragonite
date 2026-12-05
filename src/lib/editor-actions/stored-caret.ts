/** Builds the value every `updateBlockContent` returns: the write's promise, carrying its caret. */

import type { AdmittedContentWrite, ContentWrite } from '../action-contracts';

/** An admitted write. `storedOffset` defaults to the identity, right for a write no rule rewrites;
 *  `keepsCaret` is false when the write places the caret itself. */
export function withStoredCaret(
	done: Promise<boolean>,
	caret: number,
	storedOffset: (offset: number) => number = (offset) => offset,
	keepsCaret = true,
	openLines = 0
): Promise<boolean> & AdmittedContentWrite {
	const admitted = { admitted: true as const, caret, storedOffset, keepsCaret };
	return Object.assign(done, openLines ? { ...admitted, openLines } : admitted);
}

/** A write the reading-mode check refused, or one with no block to write: no bytes, no caret. */
export function refusedWrite(): ContentWrite {
	return Object.assign(Promise.resolve(false), { admitted: false as const });
}
