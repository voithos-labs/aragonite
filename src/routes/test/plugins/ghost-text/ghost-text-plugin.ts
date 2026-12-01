// A widget paint drawn by a Svelte component: one ghost at the end of the paragraph the caret is in,
// moved by `editor.repaint` on each selection change. Its e2e suite is the proof that no bytes leak:
// typing next to the widget never picks up the ghost text.
import { builtin, definePlugin, type Block, type Editor } from '#lib/plugin.js';
import { svelteView } from '#lib/svelte.js';
import GhostText from './GhostText.svelte';

const ghostText = svelteView(GhostText);

/** Whether a caret at `head` sits in `block`. */
const holds = (block: Block, head: number) => head >= block.from && head <= block.to;

export const ghostTextPlugin = definePlugin({
	name: 'ghost-text',
	version: '1.0.0',
	editor: '*',
	contributes: () => {
		let editor: Editor | null = null;
		return {
			setup(e) {
				editor = e;
				return e.on('selection', () => e.repaint());
			},
			paint(block) {
				const head = editor?.selection?.head;
				if (head === undefined || !block.is(builtin.blocks.paragraph) || !holds(block, head))
					return [];
				// The widget sits after the text, before the line ending.
				const end = block.text.replace(/\r?\n$/, '').length;
				const at = end === 0 ? block.from : block.byteAt(end - 1) + 1;
				return [{ type: 'widget', at, view: ghostText }];
			}
		};
	}
});
