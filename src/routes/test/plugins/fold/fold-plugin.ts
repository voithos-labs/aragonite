// A fixture for a replace paint with a clickable view: a `[>…<]` range collapses to a `…` view that
// reopens it through `editor.repaint`. The collapsed bytes stay in the document; the view stands for
// them on screen.
import { definePlugin, type Block, type Editor, type Paint } from '#lib/plugin.js';

const OPEN = '[>';
const CLOSE = '<]';

export const foldPlugin = definePlugin({
	name: 'fold',
	version: '1.0.0',
	editor: '*',
	contributes: () => {
		let editor: Editor | null = null;
		// A range's document byte, opened until the page reloads.
		const opened = new Set<number>();
		const fold = (block: Block, from: number, to: number): Paint => ({
			type: 'replace',
			from,
			to,
			class: 'fold-island',
			view: (target) => {
				const el = document.createElement('span');
				el.className = 'fold-ellipsis';
				el.textContent = '…';
				el.style.cursor = 'pointer';
				el.addEventListener('click', () => {
					opened.add(from);
					editor?.repaint([block]);
				});
				target.append(el);
				return {};
			}
		});
		return {
			setup(e) {
				editor = e;
			},
			paint: (block) =>
				foldRanges(block)
					.filter(({ from }) => !opened.has(from))
					.map(({ from, to }) => fold(block, from, to))
		};
	}
});

function foldRanges(block: Block): { from: number; to: number }[] {
	const ranges: { from: number; to: number }[] = [];
	const text = block.text;
	for (let from = 0; ;) {
		const start = text.indexOf(OPEN, from);
		if (start < 0) break;
		const close = text.indexOf(CLOSE, start + OPEN.length);
		if (close < 0) break;
		from = close + CLOSE.length;
		ranges.push({ from: block.byteAt(start), to: block.byteAt(from - 1) + 1 });
	}
	return ranges;
}
