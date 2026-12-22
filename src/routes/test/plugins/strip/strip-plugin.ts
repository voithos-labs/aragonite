/**
 * A `:::strip` container whose drawing lays its children side by side in a scroll-snap strip, one
 * at a time, under its title row. It is laid out as a strip, so its children all stay mounted and
 * its height is the type's own. Its `+` hands the pictures picked to the host's import, after the
 * last child. A paste or a drop of pictures, or of blocks that aren't prose, lands as children, and
 * a picture dragged over it tints the box. The pictures waiting on the import are written on the
 * box. Its `:::stack` twin takes children the same way with them stacked, drawn by the editor. Dev
 * and e2e harness only.
 */

import {
	colonLines,
	container,
	definePlugin,
	type Block,
	type ContainerDrawContext,
	type Doc
} from '#lib/plugin.js';
import { isBlankText } from '#lib/plugin/grammar.js';

type ColonData = { name: string };

/** The strip's frame below its title row, in pixels; `strip.css` holds the same number. */
const STRIP_FRAME = 240;

export const stripPlugin = definePlugin({
	name: 'strip',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container<ColonData>({
				name: 'strip',
				label: 'Strip',
				lines: colonLines({ names: ['strip'], title: { label: 'Strip title' } }),
				sample: ':::strip T\n\none\n\ntwo\n\n:::\n',
				insert: { none: 'a test block type' },
				joins: false,
				layout: 'strip',
				reorders: true,
				height: (_block, metrics) => metrics.lineHeight + STRIP_FRAME,
				takesChildren,
				draw: (block, ctx) => drawStrip(block, ctx)
			}),
			container<ColonData>({
				name: 'stack',
				label: 'Stack',
				lines: colonLines({ names: ['stack'], title: { label: 'Stack title' } }),
				sample: ':::stack T\n\none\n\ntwo\n\n:::\n',
				insert: { none: 'a test block type' },
				joins: false,
				takesChildren
			})
		]
	})
});

const takesChildren = (pasted: Doc) =>
	pasted.blocks.every((block) => !block.prose || isPicture(block));

/** A line holding pictures and nothing else but spaces. */
const isPicture = (block: Block) =>
	block.pieces.some((piece) => piece.kind === 'image') &&
	block.pieces.every((piece) => piece.kind === 'image' || isBlankText(piece.text));

function drawStrip(block: Block, ctx: ContainerDrawContext) {
	const dom = document.createElement('div');
	dom.className = 'strip-box';
	const add = document.createElement('button');
	add.className = 'strip-add';
	add.type = 'button';
	add.contentEditable = 'false';
	add.ariaLabel = 'Add pictures';
	add.textContent = '+';
	const pick = document.createElement('input');
	pick.type = 'file';
	pick.accept = 'image/*';
	pick.multiple = true;
	pick.hidden = true;
	add.addEventListener('click', () => pick.click());
	pick.addEventListener('change', () => {
		const files = [...(pick.files ?? [])];
		pick.value = '';
		if (!files.length) return;
		const ticket = ctx.editor.importImages(files, { into: block, slot: block.children.length });
		dom.dataset.ownListed = String(ctx.imports.includes(ticket));
	});
	dom.append(add, pick, ctx.children);
	// The cue is the slot a dragged picture would land at, and the wait each waiting import's slot
	// and files; the count shows a spec what redrew.
	let updates = 0;
	const cue = () => {
		if (ctx.drag) dom.dataset.dragSlot = String(ctx.drag.slot);
		else delete dom.dataset.dragSlot;
		const waits = ctx.imports.map((t) => `${t.slot()}:${t.files.map((f) => f.name).join('+')}`);
		if (waits.length) dom.dataset.waiting = waits.join(' ');
		else delete dom.dataset.waiting;
	};
	cue();
	return {
		dom,
		update(next: Block) {
			block = next;
			dom.dataset.updates = String(++updates);
			cue();
		}
	};
}
