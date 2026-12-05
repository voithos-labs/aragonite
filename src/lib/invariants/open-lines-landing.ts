/**
 * G1.311: a caret landing on the open lines of a hard break its edit dropped opens them again as the
 * pending break, so the next letter writes the break back. A landed block with no `openBreak`, or
 * one that can't hold the line, fails it.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

export function checkOpenLinesReopened(lines: number, opened: boolean): InvariantViolation | null {
	if (opened) return null;
	return {
		code: 'open-lines-reopened',
		message:
			'a caret landed on the open lines of a dropped hard break, and the block did not open them',
		detail: { lines }
	};
}
