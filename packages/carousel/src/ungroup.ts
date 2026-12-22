// Ungroup: a carousel's pictures back as plain blocks, the way deleting its opening colons unwraps
// the box by hand, its title kept as a paragraph.

import { command, type Block } from '@voithos-labs/aragonite/plugin';
import { trimWhitespace } from '@voithos-labs/aragonite/plugin/grammar';
import type { CarouselData } from './carousel-plugin';
import { isEmpty } from './strip';

/** The Markdown a carousel ungroups to, and the offset of its first picture in it. */
export function ungrouped(box: Block, source: string): { text: string; picture: number | null } {
	const title = box.title ? trimWhitespace(source.slice(box.title.from, box.title.to)) : '';
	const first = box.children[0];
	const body = isEmpty(box)
		? ''
		: source.slice(first.from, box.children[box.children.length - 1].to);
	const head = title && body ? `${title}\n\n` : title ? `${title}\n` : '';
	const image = body ? first.pieces.find((piece) => piece.kind === 'image') : undefined;
	return { text: head + body, picture: image ? head.length + image.from - first.from : null };
}

export const ungroup = command<Block<CarouselData>>({
	id: 'ungroup',
	title: 'Ungroup pictures',
	run(editor, box) {
		const { text, picture } = ungrouped(box, editor.doc.text);
		const draft = editor.edit().replace({ from: box.from, to: box.to }, text);
		return draft.commit(picture === null ? undefined : { caret: box.from + picture });
	}
});
