/**
 * G1.377: a write from a block whose node isn't the tree's at its path writes nothing. Only a
 * torn-down block's blur makes one, and that's a repair. A command comes from a live block, so a
 * refused command means the check turned away a write it should have let through.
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
