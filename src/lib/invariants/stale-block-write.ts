/**
 * G1.377: a write from a block whose node is not the tree's at its path writes nothing. Only the
 * blur of a block a write tore down makes one, as a repair; a command runs from a live block's own
 * gesture, so a refused command is a live write the check took for a torn-down one.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

export function checkStaleCommand(
	write: { intent: string; source: string },
	path: readonly number[]
): InvariantViolation | null {
	return write.intent === 'command'
		? {
				code: 'stale-block-write',
				message: `a command (${write.source}) came from a block the tree does not hold at [${path.join()}]`
			}
		: null;
}
