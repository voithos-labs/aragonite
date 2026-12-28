// Which slide a carousel's strip shows, where a step or a caret takes it, and what its slides hold:
// plain reads, so the rules hold without mounting a carousel.

import type { Block, Piece, Selection } from '@voithos-labs/aragonite/plugin';
import { isBlankText, trimWhitespace } from '@voithos-labs/aragonite/plugin/grammar';

/** The slide a strip of `count` slides, each `width` wide, shows at horizontal scroll `left`. */
export function slideAt(left: number, width: number, count: number): number {
	if (count === 0 || width <= 0) return 0;
	return clamp(Math.round(left / width), count);
}

/** The slide a step of `by` from `shown` lands on: never past either end, since a document doesn't wrap. */
export function stepTarget(shown: number, by: number, count: number): number {
	return clamp(shown + by, count);
}

/** The index of the slide holding document byte `at`, or -1 where none does; a slide's `to` is the
 *  first byte past it. */
export function slideHolding(
	slides: readonly { readonly from: number; readonly to: number }[],
	at: number
): number {
	let index = slides.length - 1;
	while (index >= 0 && slides[index].from > at) index--;
	return index >= 0 && at < slides[index].to ? index : -1;
}

/** Whether a selection is one inside `box`: a caret or a range among its slides, not one that takes
 *  them all, which holds the box from outside. */
export function isWithin(box: Block, { from, to }: Selection): boolean {
	const first = box.children[0];
	const last = box.children.at(-1);
	if (!first || !last || from < box.from || to > box.to) return false;
	return from === to || from > first.from || to < last.from + trimWhitespace(last.text).length;
}

const clamp = (index: number, count: number) => Math.min(Math.max(index, 0), count - 1);

/** A carousel with nothing in it yet: no child holds any text. */
export const isEmpty = (box: Block) => box.children.every((child) => isBlankText(child.text));

/** A line of pictures, linked or not, and spaces: a slide its caption names by the alt. A write can
 *  take a slide away before the caret or the strip has moved off it, so none is no picture. */
export const isPicture = (slide: Block | undefined) => !!slide && holdsPictures(slide.pieces);

const holdsPictures = (pieces: readonly Piece[]): boolean =>
	pieces.some(isPicturePiece) &&
	pieces.every((piece) => isPicturePiece(piece) || isBlankText(piece.text));

const isPicturePiece = (piece: Piece): boolean =>
	piece.kind === 'image' || (piece.kind === 'link' && holdsPictures(piece.children));
