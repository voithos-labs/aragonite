/**
 * Image carousels: a `:::carousel Title` box whose children, a picture each, show one at a time in
 * a sideways strip under the title line. The bytes are the plain `:::` box, so a reader without the
 * plugin sees the pictures stacked between two colon lines.
 */

import { colonLines, container, definePlugin } from '@voithos-labs/aragonite/plugin';
import { svelteBlock } from '@voithos-labs/aragonite/svelte';
import CarouselBlock from './CarouselBlock.svelte';
import { moveLeft, moveRight } from './reorder';
import { isEmpty, isPicture } from './strip';
import { ungroup } from './ungroup';

/** A carousel's data: the name on its opening line. */
export interface CarouselData {
	name: string;
}

/** Image carousels: list `carousel` in an editor's plugins. */
export const carousel = definePlugin({
	name: 'carousel',
	version: '0.12.1',
	editor: '0.12.1',
	contributes: () => ({
		blocks: [
			container<CarouselData>({
				name: 'carousel',
				label: 'Carousel',
				lines: colonLines({ names: ['carousel'], title: { label: 'Carousel title' } }),
				joins: false,
				layout: 'strip',
				// Pictures pasted in a carousel land as slides of their own; text goes in the line.
				takesChildren: (pasted) => pasted.blocks.length > 0 && pasted.blocks.every(isPicture),
				height: (block, metrics) =>
					isEmpty(block)
						? 2 * metrics.lineHeight
						: 2 * metrics.lineHeight + (metrics.width * 2) / 3,
				sample: ':::carousel Hike\n\n![The ridge](ridge.png)\n\n![The hut](hut.png)\n\n:::\n',
				insert: {
					label: 'Carousel',
					icon: 'columns-2',
					keywords: ['gallery', 'slideshow', 'images', 'pictures', 'photos'],
					insert: ':::carousel\n\n:::\n'
				},
				actions: [
					{ label: moveLeft.title, icon: 'arrow-left', command: moveLeft },
					{ label: moveRight.title, icon: 'arrow-right', command: moveRight },
					{ label: ungroup.title, icon: 'columns-2', command: ungroup }
				],
				draw: svelteBlock(CarouselBlock)
			})
		]
	})
});
