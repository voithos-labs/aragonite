/**
 * A `:::strip` container whose drawing lays its children side by side in a scroll-snap strip, one
 * at a time, under its title row. It is laid out as a strip, so its children all stay mounted and
 * its height is the type's own. Dev and e2e harness only.
 */

import { colonLines, container, definePlugin, type ContainerDrawContext } from '#lib/plugin.js';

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
				draw: (_block, ctx) => drawStrip(ctx)
			})
		]
	})
});

function drawStrip(ctx: ContainerDrawContext) {
	const dom = document.createElement('div');
	dom.className = 'strip-box';
	dom.append(ctx.children);
	return { dom };
}
