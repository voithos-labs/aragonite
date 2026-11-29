// `@@ ` pins and `%% ` notes, one-line block types whose keys run over a selection in both ways a
// placed command can: Mod+Shift+K on each selected pin, Mod+Shift+Enter and Enter after the
// selection's removal where its text would land, and a note's Enter and Shift+Enter on each selected
// note. Each run appends its mark (`!`, `#`, `=`, `?`) to its block's line, so where it ran, and how
// often, shows.
// `&& ` shut pins bind Enter, Shift+Enter and Mod+B to commands whose `when` always refuses;
// `~~ ` plain pins bind no key.
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';

function marking(
	id: string,
	mark: string,
	overRange: 'eachBlock' | 'afterRemoval',
	when?: () => boolean
) {
	return command<Block<never>>({
		id,
		title: id,
		overRange,
		...(when && { when }),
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
	chords: {
		Enter: marking('note-enter', '!', 'eachBlock'),
		'Shift+Enter': marking('note-break', '?', 'eachBlock')
	}
});

const shut = lineBlock({
	name: 'shut',
	label: 'Shut',
	match: /^&& (?<text>.*)$/,
	sample: '&& a shut pin',
	insert: { none: 'a harness block type' },
	role: 'object',
	chords: {
		Enter: marking('shut-enter', '=', 'afterRemoval', () => false),
		'Shift+Enter': marking('shut-break', '=', 'afterRemoval', () => false),
		'Mod+B': marking('shut-bold', '=', 'eachBlock', () => false)
	}
});

const plain = lineBlock({
	name: 'plain',
	label: 'Plain',
	match: /^~~ (?<text>.*)$/,
	sample: '~~ a plain pin',
	insert: { none: 'a harness block type' },
	role: 'object'
});

export const pinsPlugin = definePlugin({
	name: 'pins',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [pin, note, shut, plain] })
});
