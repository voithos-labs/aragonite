// A slide moved among its carousel's slides, by its dot or a menu row: each slide from its old place
// to its new one takes its neighbour's text, and the lines between them stay where they stand.

import { command, type Block, type Doc } from '@voithos-labs/aragonite/plugin';
import type { CarouselData } from './carousel-plugin';

/** What a drawn carousel does for its menu rows, on the picture the menu is about; `by` is a step. */
interface PictureSteps {
	can(by: number): boolean;
	move(by: number): void;
}

/** Each drawn carousel's steps, under the block it draws: a command's `when` is handed no controls. */
export const pictureSteps = new WeakMap<Block, PictureSteps>();

const stepCommand = (id: string, title: string, by: number) =>
	command<Block<CarouselData>>({
		id,
		title,
		when: (_, box) => pictureSteps.get(box)?.can(by) ?? false,
		run: (_, box) => pictureSteps.get(box)?.move(by)
	});

export const moveLeft = stepCommand('move-picture-left', 'Move picture left', -1);
export const moveRight = stepCommand('move-picture-right', 'Move picture right', 1);

interface SlideMove {
	/** One per slide that changes text, in document bytes. */
	writes: { from: number; to: number; text: string }[];
	/** The byte the moved slide starts at once they land. */
	at: number;
}

/** The writes that move slide `from` to stand at index `to`. */
export function slideMove(
	slides: readonly Block[],
	from: number,
	to: number,
	{ text: source, eol }: Pick<Doc, 'text' | 'eol'>
): SlideMove {
	const [first, last] = from < to ? [from, to] : [to, from];
	const room = (slide: Block) => unended(source.slice(slide.from, slide.to)).length;
	// Slides with no blank line between them get one, or a new neighbour could read into the other.
	const touches = (i: number) =>
		i >= 0 &&
		i < slides.length - 1 &&
		!source.slice(slides[i].to, slides[i + 1].from).includes('\n');
	const move: SlideMove = { writes: [], at: 0 };
	let grown = 0;
	for (let i = first; i <= last; i++) {
		const slide = slides[i];
		const taken = slides[i === to ? from : from < to ? i + 1 : i - 1];
		const before = i === first && touches(i - 1) ? eol : '';
		const after = touches(i) ? eol : '';
		if (i === to) move.at = slide.from + grown + before.length;
		const text = before + unended(taken.text) + after;
		move.writes.push({ from: slide.from, to: slide.from + room(slide), text });
		grown += before.length + room(taken) + after.length - room(slide);
	}
	return move;
}

/** The index a slide at `from` lands at when it's dropped at `slot`, the gap before slide `slot`. */
export const landsAt = (from: number, slot: number) => (slot > from ? slot - 1 : slot);

/** `text` without the line ending it closes with. */
const unended = (text: string) => text.replace(/\r?\n$/, '');
