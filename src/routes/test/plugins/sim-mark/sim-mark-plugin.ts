// A harmless mark paint that stays listed for the loaded-ops simulations, asked again on every edit.
// Marks are view-only (overlay spans, with no change to the document, the source or the undo stack),
// so the simulation's corruption checks still hold while paints recompute on every keystroke.
// Listed only under `?seed=sim`: in the scripted decoration suite its marks would upset the exact
// overlay counts.
import { definePlugin, type Paint } from '#lib/plugin.js';

// Present as a whole word in both loaded-ops fixtures (PLUGIN_DOC, DIRECTIVE_DOC).
const MARKED_WORD = 'paragraph';
export const SIM_MARK_CLASS = 'sim-standing-mark';

const WORD_CHAR = /[\p{L}\p{N}_]/u;

export const simMarkPlugin = definePlugin({
	name: 'sim-standing-mark',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		paint(block) {
			const marks: Paint[] = [];
			const text = block.text;
			const end = MARKED_WORD.length;
			for (let i = text.indexOf(MARKED_WORD); i !== -1; i = text.indexOf(MARKED_WORD, i + end)) {
				const before = i > 0 ? text[i - 1] : '';
				const after = text[i + end] ?? '';
				if (WORD_CHAR.test(before) || WORD_CHAR.test(after)) continue;
				const from = block.byteAt(i);
				marks.push({ type: 'mark', from, to: from + end, class: SIM_MARK_CLASS });
			}
			return marks;
		}
	})
});
