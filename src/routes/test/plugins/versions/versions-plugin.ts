// Several versions of some words, one shown: `<alt>big</alt><!--2 / quiet / silent -->` shows `big`,
// the second of three. Alt+. shows the next one.
import { command, definePlugin, wrap, type Block, type Piece } from '#lib/plugin.js';

const read = ([, at, rest]: RegExpExecArray) => ({ at: Number(at), rest: rest.split(' / ') });

export const versions = wrap({
	name: 'set',
	label: 'Versions',
	class: 'versions-set',
	copy: 'content',
	open: { prefix: '<alt>', match: /<alt>/, read: () => ({}) },
	close: { prefix: '</alt><!--', match: /<\/alt><!--(\d+) \/ (.*?) -->/, read },
	sample: 'a <alt>one</alt><!--1 / two --> b'
});

function* setsIn(pieces: Block['pieces']): Generator<Piece> {
	for (const piece of pieces) {
		if (piece.is(versions)) yield piece;
		yield* setsIn(piece.children);
	}
}

const next = command({
	id: 'next',
	title: 'Next version',
	chord: 'Alt+.',
	run(editor) {
		const at = editor.selection?.head ?? -1;
		const sets = [...editor.doc.walk()].flatMap((block) => [...setsIn(block.pieces)]);
		const set = sets.find((each) => at >= each.from && at <= each.to);
		if (!set?.is(versions) || !set.content) return false;
		const all = [...set.data.close.rest];
		all.splice(set.data.close.at - 1, 0, editor.doc.text.slice(set.content.from, set.content.to));
		const place = set.data.close.at % all.length;
		const [shown] = all.splice(place, 1);
		const closing = `</alt><!--${place + 1} / ${all.join(' / ')} -->`;
		void editor
			.edit()
			.replace({ from: set.content.from, to: set.to }, shown + closing)
			.commit({ caret: set.content.from + shown.length });
	}
});

export const versionsPlugin = definePlugin({
	name: 'versions',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [versions], commands: [next] })
});
