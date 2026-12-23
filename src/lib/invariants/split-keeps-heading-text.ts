/**
 * G1.432: a split never leaves an ATX heading that had text as an empty heading above the cut. A
 * cut with no text before it moves the whole heading down; an emptied `# ` left above draws
 * nothing and is cleared on blur in an undo step of its own.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import type { NodeView } from '../core/node-views';
import { getContentRange } from '../core/inline';
import { isBlankText } from '../core/lines';

export function checkSplitKeepsHeadingText(
	before: NodeView,
	firstHalf: readonly NodeView[]
): InvariantViolation | null {
	const empty = (node: NodeView) => {
		const { start, end } = getContentRange(node);
		return start === end;
	};
	if (before.kind !== 'heading' || empty(before)) return null;
	const [first] = firstHalf;
	if (firstHalf.length !== 1 || first.kind !== 'heading' || !empty(first)) return null;
	// A `#` of the text left at the end reads as a closing mark, but it is still there.
	if (!isBlankText(first.raw.slice(getContentRange(first).end))) return null;
	return {
		code: 'split-keeps-heading-text',
		message: `a split of ${JSON.stringify(before.raw)} left the empty heading ${JSON.stringify(first.raw)} above`
	};
}
