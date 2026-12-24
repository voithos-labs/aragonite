// A slide moved among its carousel's slides, by its dot or a menu row: each slide from its old place
// to its new one takes its neighbour's text, and the lines between them stay where they stand.

import { command, type Block, type Doc } from '@voithos-labs/aragonite/plugin';
import { isBlankText } from '@voithos-labs/aragonite/plugin/grammar';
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
	const order = [...slides];
	order.splice(to, 0, ...order.splice(from, 1));
	// Read off the document, so a slide's later lines keep the marks of a quote or a list around it.
	const linesOf = (slide: Block) => source.slice(slide.from, slide.to).replace(/\r?\n$/, '');
	/** The blank line two slides put side by side with none between them need after index `i`, or one
	 *  could read into the other. */
	const parting = (i: number) => {
		const [above, below] = [slides[i], slides[i + 1]];
		if (!above || !below || isBlankText(order[i].text) || isBlankText(order[i + 1].text)) return '';
		if (source.slice(above.to, below.from).includes('\n')) return '';
		return eol + source.slice(source.lastIndexOf('\n', below.from - 1) + 1, below.from);
	};
	const move: SlideMove = { writes: [], at: 0 };
	const first = Math.min(from, to);
	let grown = 0;
	for (let i = first; i <= Math.max(from, to); i++) {
		const start = slides[i].from;
		const old = linesOf(slides[i]);
		const before = i === first ? parting(i - 1) : '';
		const text = before + linesOf(order[i]) + parting(i);
		if (i === to) move.at = start + grown + before.length;
		move.writes.push({ from: start, to: start + old.length, text });
		grown += text.length - old.length;
	}
	return move;
}

/** The index a slide at `from` lands at when it's dropped at `slot`, the gap before slide `slot`. */
export const landsAt = (from: number, slot: number) => (slot > from ? slot - 1 : slot);
