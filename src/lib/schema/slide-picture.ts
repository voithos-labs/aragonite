/**
 * A slide (a child of a container laid out sideways, as a carousel's are) that holds pictures and
 * nothing else: one object, not a line of text, so a paste of pictures lands beside it in every mode.
 * Source mode stacks the slides as text, so only there a caret and a delete treat it as a line.
 */

import { pictureImages } from '../core/inline/picture';
import type { InlineNode } from '../core/nodes';
import { isBlankText } from '../core/lines';
import type { NodeView } from '../core/node-views';
import { laysSideways } from './block-kind-descriptor';
import type { Reading } from './reading';

type MaybeNode = NodeView | null | undefined;

/** Whether `child` is such a slide of `holder`. */
export function holdsSlidePicture(holder: MaybeNode, child: MaybeNode, reading: Reading): boolean {
	return slidePictures(holder, child, reading).length > 0;
}

/** Whether `child` is one drawn as a slide, whose picture stands for it. */
export function isSlidePicture(holder: MaybeNode, child: MaybeNode, reading: Reading): boolean {
	return reading.mode() !== 'source' && holdsSlidePicture(holder, child, reading);
}

/** Whether a click anywhere in `child` means its picture: a slide of one, which reading mode, with
 *  nothing to edit, leaves unselected. */
export function clickPicksPicture(holder: MaybeNode, child: MaybeNode, reading: Reading): boolean {
	const drawn = isSlidePicture(holder, child, reading) && reading.mode() !== 'reading';
	return drawn && slidePictures(holder, child, reading).length === 1;
}

/** Whether `text`, written over `child`, takes its pictures and leaves nothing. Spaces typed over a
 *  picture are text the person put there. */
export function emptiesSlide(
	holder: MaybeNode,
	child: NodeView,
	text: string,
	reading: Reading
): boolean {
	if (!isBlankText(text) || !isSlidePicture(holder, child, reading)) return false;
	const pictures = slidePictures(holder, child, reading);
	const held = pictures.reduce((sum, { start, end }) => sum + end - start, 0);
	return text.length <= child.raw.length - held;
}

function slidePictures(holder: MaybeNode, child: MaybeNode, reading: Reading): InlineNode[] {
	return holder && child && laysSideways(holder) ? pictureImages(child, reading) : [];
}
