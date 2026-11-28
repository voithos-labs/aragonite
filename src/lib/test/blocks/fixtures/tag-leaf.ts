// A plugin value's one-line block on `%%` lines whose data is one flag its bytes spell (`%%!`
// tagged, `%%` not), with `Mod+Shift+K` bound to the command that tags it by rewriting the bytes.
// `text` writes each keystroke; `source` shows the text only while the caret is in it.
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';

export const TAG_KEY: KeyboardEventInit = { key: 'K', ctrlKey: true, shiftKey: true };

/** The class on the leaf's text element, which a `source` leaf shows while the caret is in it. */
export const TAG_SOURCE = 'tag-leaf-source';

interface TagData {
	tagged: boolean;
}

export function tagLeafPlugin(edit: 'text' | 'source' = 'text') {
	const tag = command<Block<TagData>>({
		id: 'tag',
		title: 'Tag',
		when: (_editor, block) => !block.data.tagged,
		run(editor, block) {
			void editor
				.edit()
				.replace({ from: block.from, to: block.from + 2 }, '%%!')
				.commit();
		}
	});
	const leaf = lineBlock<TagData>({
		name: 'leaf',
		label: 'Tag leaf',
		match: (line) =>
			line.startsWith('%%')
				? { text: [0, line.length], data: { tagged: line.startsWith('%%!') } }
				: null,
		sample: '%% a leaf',
		insert: { none: 'a test block type' },
		chords: { 'Mod+Shift+K': tag },
		edit,
		draw(_block, ctx) {
			ctx.source.classList.add(TAG_SOURCE);
			const dom = document.createElement('div');
			dom.append(ctx.source);
			return { dom };
		}
	});
	return definePlugin({
		name: `tag-${edit}`,
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [leaf] })
	});
}
