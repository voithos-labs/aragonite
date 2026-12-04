/**
 * Whether a paragraph is a picture on the page: it holds images and nothing else a user reads,
 * so it is an object picked up whole rather than prose. Read from the editor's inline parse, so
 * the answer is the one render draws: a reference image counts only once its definition exists.
 */

import type { InlineNode } from '../nodes';
import type { NodeView } from '../node-views';
import { isBlankText } from '../lines';
import { resolvedInlineContent, type InlineReading } from './inline-cache';
import { inlineDescendants } from './walk';

export function isImageOnlyParagraph(node: NodeView, reading: InlineReading): boolean {
	return pictureImageCount(node, reading) > 0;
}

/** How many images a paragraph of pictures holds; 0 for any block that is not one. */
export function pictureImageCount(node: NodeView, reading: InlineReading): number {
	return pictureImages(node, reading).length;
}

/** The images a paragraph of pictures holds, in order; none for any block that is not one. */
export function pictureImages(node: NodeView, reading: InlineReading): InlineNode[] {
	// Most paragraphs hold no image at all, and this runs for every block that renders.
	if (node.kind !== 'paragraph' || !node.raw.includes('![')) return [];
	const nodes = resolvedInlineContent(node, reading);
	if (!nodes.every(isPictureOrBlank)) return [];
	return [...inlineDescendants(nodes)].filter((part) => part.kind === 'image');
}

// A linked image is still a picture: the link is where a click on it goes.
function isPicturePart(node: InlineNode): boolean {
	if (node.kind === 'image') return true;
	const children = node.children ?? [];
	return node.kind === 'link' && children.some(isPicturePart) && children.every(isPictureOrBlank);
}

function isPictureOrBlank(node: InlineNode): boolean {
	return isPicturePart(node) || isBlank(node);
}

function isBlank(node: InlineNode): boolean {
	if (node.kind === 'hardLineBreak') return true;
	return node.kind === 'text' && isBlankText(node.text ?? '');
}
