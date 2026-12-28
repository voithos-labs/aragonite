/**
 * A slide (a child of a container laid out sideways, as a carousel's are) that holds pictures and
 * nothing else: one object, not a line of text. Source mode stacks the slides as text, so it has none.
 */

import { isImageOnlyParagraph } from '../core/inline/picture';
import type { NodeView } from '../core/node-views';
import { laysSideways } from './block-kind-descriptor';
import type { Reading } from './reading';

/** Whether `child` is such a slide of `holder`. */
export function isSlidePicture(
	holder: NodeView | null | undefined,
	child: NodeView | null | undefined,
	reading: Reading
): boolean {
	if (!holder || !child || !laysSideways(holder) || reading.mode() === 'source') return false;
	return isImageOnlyParagraph(child, reading);
}
