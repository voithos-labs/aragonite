// A paint for the loaded-ops simulation that depends only on the text. Three sentinels in a block's
// text anchor one kind of paint each: `[>…<]` a replaced range, `WIDGET` a zero-width widget, `BADGE`
// a block paint. They appear in no other `?seed=sim` document, so this does nothing there. Every
// position is worked out from the text again on each edit, so a paint follows its bytes as the user
// types.
import { definePlugin, type Block, type Paint, type PluginView } from '#lib/plugin.js';

const REPLACE_OPEN = '[>';
const REPLACE_CLOSE = '<]';
const WIDGET_SENTINEL = 'WIDGET';
const BLOCK_SENTINEL = 'BADGE';

export const SIM_REPLACE_ISLAND_CLASS = 'sim-replace-island';
export const SIM_BADGED_BLOCK_CLASS = 'sim-badged-block';

const widgetView: PluginView<{ paint: Paint }> = (target) => {
	const el = document.createElement('span');
	el.className = 'sim-widget-island-content';
	target.append(el);
	return {};
};

const badgeView: PluginView<{ paint: Paint }> = (target) => {
	const el = document.createElement('span');
	el.className = 'sim-badge';
	el.textContent = 'B';
	target.append(el);
	return {};
};

export const simIslandPlugin = definePlugin({
	name: 'sim-island',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		paint(block) {
			const paints: Paint[] = [...replaceIslands(block), ...widgetIslands(block)];
			if (block.text.includes(BLOCK_SENTINEL)) {
				paints.push({ type: 'block', class: SIM_BADGED_BLOCK_CLASS, badge: badgeView });
			}
			return paints;
		}
	})
});

function replaceIslands(block: Block): Paint[] {
	const out: Paint[] = [];
	const text = block.text;
	for (let from = 0; ;) {
		const start = text.indexOf(REPLACE_OPEN, from);
		if (start < 0) break;
		const close = text.indexOf(REPLACE_CLOSE, start + REPLACE_OPEN.length);
		if (close < 0) break;
		from = close + REPLACE_CLOSE.length;
		out.push({
			type: 'replace',
			from: block.byteAt(start),
			to: block.byteAt(from - 1) + 1,
			class: SIM_REPLACE_ISLAND_CLASS
		});
	}
	return out;
}

// The widget sits at the front edge of the `WIDGET` sentinel, never inside it, so an insert or
// delete beside it moves the anchor by one without breaking the word up.
function widgetIslands(block: Block): Paint[] {
	const out: Paint[] = [];
	const text = block.text;
	for (let at = text.indexOf(WIDGET_SENTINEL); at !== -1;) {
		out.push({ type: 'widget', at: block.byteAt(at), side: 'before', view: widgetView });
		at = text.indexOf(WIDGET_SENTINEL, at + WIDGET_SENTINEL.length);
	}
	return out;
}
