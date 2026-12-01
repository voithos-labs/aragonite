/**
 * `%%` memo lines, a plugin value whose one-line block keeps its whole line as editable text, so a
 * suite can type over the marker itself. Mod+Shift+K tags a memo (`%%!`), and Mod+Shift+J runs a
 * command that throws, so the editor's containment shows. Dev and e2e harness only.
 */
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';
import './memo.css';

export interface MemoData {
	tagged: boolean;
}

export const MEMO_KIND = 'memo/memo';
const TAGGED = '%%!';

const tag = command<Block<MemoData>>({
	id: 'tag',
	title: 'Tag the memo',
	when: (_editor, block) => !block.data.tagged,
	run(editor, block) {
		void editor
			.edit()
			.replace({ from: block.from, to: block.from + 2 }, TAGGED)
			.commit();
	}
});

const boom = command<Block<MemoData>>({
	id: 'boom',
	title: 'Throw',
	run() {
		throw new Error('memo/boom: intentional handler failure (harness)');
	}
});

export const memoType = lineBlock<MemoData>({
	name: 'memo',
	label: 'Memo',
	// The bundled parrot's `%%parrot` lines are its own, so the memo declines them.
	match: (line) =>
		line.startsWith('%%') && !line.startsWith('%%parrot')
			? { text: [0, line.length], data: { tagged: line.startsWith(TAGGED) } }
			: null,
	interrupts: true,
	sample: '%%a memo',
	insert: { none: 'a harness block type' },
	chords: { 'Mod+Shift+K': tag, 'Mod+Shift+J': boom },
	edit: 'text',
	draw(_block, ctx) {
		const dom = document.createElement('div');
		dom.className = 'memo-block';
		dom.append(ctx.source);
		return { dom };
	}
});

export const memoPlugin = definePlugin({
	name: 'memo',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [memoType] })
});
