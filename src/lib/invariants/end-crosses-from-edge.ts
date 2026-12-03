/**
 * G1.281: a key over a range across blocks moves the end into another block only from its own
 * block's edge, the one stop the same key takes there inside one block; anywhere else it skipped
 * the stops between.
 */

import type { InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import type { SelectionPoint } from '../selection/primitives';

/** `from` is where the end stood, `to` where the key put it, `atEdge` whether the block's own
 *  character key from `from` faced its edge. */
export function checkEndCrossesFromEdge(
	from: SelectionPoint,
	to: SelectionPoint,
	atEdge: boolean
): InvariantViolation | null {
	const sameBlock =
		from.path.length === to.path.length && from.path.every((step, i) => step === to.path[i]);
	if (sameBlock || atEdge) return null;
	return {
		code: 'end-crossed-mid-block',
		message: 'a key moved a range end out of its block past stops it takes inside one block',
		detail: { from, to }
	};
}
