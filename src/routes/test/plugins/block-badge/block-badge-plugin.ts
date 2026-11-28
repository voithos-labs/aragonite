// A fixture for a block paint's class and badge: every heading block gets a class and a badge view,
// at any depth, which each block's own paint carries.
import { builtin, definePlugin, type BlockPaint, type PluginView } from '#lib/plugin.js';

// One view for every badge, so a badge whose heading is still there keeps its element.
const headingBadge: PluginView<{ paint: BlockPaint }> = (target) => {
	const el = document.createElement('span');
	el.className = 'badge-h';
	el.textContent = 'H';
	target.append(el);
	return {};
};

const BADGE: readonly BlockPaint[] = [
	{ type: 'block', class: 'badge-heading', badge: headingBadge }
];

export const blockBadgePlugin = definePlugin({
	name: 'block-badge',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		paint: (block) => (block.is(builtin.blocks.heading) ? BADGE : [])
	})
});
