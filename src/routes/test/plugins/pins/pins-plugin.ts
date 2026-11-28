// `@@ ` pins and `%% ` notes, one-line block types whose keys run over a selection in both ways a
// placed command can: Mod+Shift+K on each selected pin, Mod+Shift+Enter and Enter after the
// selection's removal where its text would land, and a note's Enter on each selected note. Each run
// appends its mark (`!`, `#`, `=`) to its block's line, so where it ran, and how often, shows.
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';

function marking(id: string, mark: string, overRange: 'eachBlock' | 'afterRemoval') {
	return command<Block<never>>({
		id,
		title: id,
		overRange,
		run(editor, block) {
			const end = block.from + block.text.replace(/\r?\n$/, '').length;
			void editor.edit().replace({ from: end, to: end }, mark).commit();
		}
	});
}

const pin = lineBlock({
	name: 'pin',
	label: 'Pin',
	match: /^@@ (?<text>.*)$/,
	sample: '@@ a pin',
	insert: { none: 'a harness block type' },
	role: 'object',
	chords: {
		'Mod+Shift+K': marking('mark', '!', 'eachBlock'),
		'Mod+Shift+Enter': marking('stamp', '#', 'afterRemoval'),
		Enter: marking('enter', '=', 'afterRemoval')
	}
});

const note = lineBlock({
	name: 'note',
	label: 'Note',
	match: /^%% (?<text>.*)$/,
	sample: '%% a note',
	insert: { none: 'a harness block type' },
	role: 'object',
	chords: { Enter: marking('note-enter', '!', 'eachBlock') }
});

export const pinsPlugin = definePlugin({
	name: 'pins',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [pin, note] })
});
