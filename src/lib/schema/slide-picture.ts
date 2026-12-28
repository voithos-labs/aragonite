/**
 * A slide (a child of a container laid out sideways, as a carousel's are) that holds pictures and
 * nothing else: one object, not a line of text. Source mode stacks the slides as text, so it has none.
 */

import { pictureImages } from '../core/inline/picture';
import type { InlineNode } from '../core/nodes';
import { isBlankText } from '../core/lines';
import type { NodeView } from '../core/node-views';
import { laysSideways } from './block-kind-descriptor';
import type { Reading } from './reading';

/** Whether `child` is such a slide of `holder`. */
export function isSlidePicture(
	holder: NodeView | null | undefined,
	child: NodeView | null | undefined,
	reading: Reading
): boolean {
	return slidePictures(holder, child, reading).length > 0;
}

/** Whether `text`, written over `child`, takes its pictures and leaves nothing. Spaces typed over a
 *  picture are text the person put there. */
export function emptiesSlide(
	holder: NodeView | null | undefined,
	child: NodeView,
	text: string,
	reading: Reading
): boolean {
	if (!isBlankText(text)) return false;
	const pictures = slidePictures(holder, child, reading);
	const held = pictures.reduce((sum, { start, end }) => sum + end - start, 0);
	return held > 0 && text.length <= child.raw.length - held;
}

function slidePictures(
	holder: NodeView | null | undefined,
	child: NodeView | null | undefined,
	reading: Reading
): InlineNode[] {
	if (!holder || !child || !laysSideways(holder) || reading.mode() === 'source') return [];
	return pictureImages(child, reading);
}
