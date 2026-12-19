/**
 * A `:::strip` container whose drawing lays its children side by side in a scroll-snap strip, one
 * at a time, under its title row. It is laid out as a strip, so its children all stay mounted and
 * its height is the type's own. Its `+` hands the pictures picked to the host's import, after the
 * last child. Dev and e2e harness only.
 */

import {
	colonLines,
	container,
	definePlugin,
	type Block,
	type ContainerDrawContext
} from '#lib/plugin.js';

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
				draw: (block, ctx) => drawStrip(block, ctx)
			})
		]
	})
});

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
		if (files.length) ctx.editor.importImages(files, { into: block, slot: block.children.length });
	});
	dom.append(add, pick, ctx.children);
	return {
		dom,
		update(next: Block) {
			block = next;
		}
	};
}
