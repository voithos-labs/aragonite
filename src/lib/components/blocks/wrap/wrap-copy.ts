/**
 * The copy of a wrap that hands other apps its content (`copy: 'content'`): the clipboard's text says
 * what the screen shows, and the editor's own entry carries the Markdown in front of its usual bytes.
 * A paste takes that Markdown back only where it says what the clipboard's text says, so a text
 * changed on the way, or an entry some page made up, never brings other words in.
 */

import { getContentRange, readInline } from '../../../core/inline';
import { resolvedInlineContent } from '../../../core/inline/inline-cache';
import { normalizeLineEndings } from '../../../core/lines';
import type { NodeView } from '../../../core/node-views';
import { hidesDelimitersAtCaret } from '../../../presentation-mode';
import { carriedEnds, copyOf, writtenOver, type CopiedTexts } from '../../../range-edit/copy';
import { leafAt, nodeAt, readDoc, type RangeDoc } from '../../../range-edit/document';
import { rangeHost } from '../../../range-edit/host';
import type { LaidBlock } from '../../../range-edit/layout';
import {
	getInlineConstructPolicy,
	wrapsIn,
	type WrapNode
} from '../../../schema/inline-construct-policy';
import type { Reading } from '../../../schema/reading';
import type { Copied, WrapCopy } from '../../../schema/wrap-rules';

export const wrapCopy: WrapCopy = {
	range(copied, read, reading) {
		if (copied.text === '' || reading.mode() === 'source') return copied;
		const mode = hidesDelimitersAtCaret(reading.mode()) ? 'live' : 'source';
		const doc = readDoc(read.source, rangeHost(reading, read), mode);
		const { from, to } = read.range;
		return keeping(copied, copyOf(doc, from, to, shownTexts(doc, from, to, reading)));
	},

	block(markdown, reading) {
		const copied = { text: markdown };
		return reading.mode() === 'source' ? copied : keeping(copied, shownOf(markdown, reading));
	},

	words: (text, reading) => withoutSides(text, reading, copiesContent),

	paste(clip, reading) {
		// An engine may rewrite the entry's line endings too, so its length counts them as LF.
		const own = normalizeLineEndings(clip.own ?? '');
		const head = /^(\d+)\n/.exec(own);
		if (!head) return clip;
		const start = head[0].length;
		const end = start + Number(head[1]);
		const markdown = own.slice(start, end);
		const rest = { ...clip, own: clip.own!.slice(end) };
		// Cut out of one block, the Markdown can read as another kind alone; its text reads the same.
		const says = [wrapCopy.words(markdown, reading), shownOf(markdown, reading)];
		return !clip.plain && says.includes(normalizeLineEndings(clip.text))
			? { ...rest, text: markdown, shown: clip.text }
			: rest;
	}
};

/** `text`, a stretch of a block, without the sides of its wraps `takes` answers for. */
export function withoutSides(
	text: string,
	{ grammar, resolver }: Reading,
	takes: (wrap: WrapNode) => boolean
): string {
	const sides = wrapsIn(() => readInline(text, 0, text.length, resolver, grammar))
		.filter(takes)
		.flatMap(({ start, end, content }) => [
			{ from: start, to: content.start },
			{ from: content.end, to: end }
		])
		.sort((a, b) => b.from - a.from);
	return sides.reduce((left, { from, to }) => left.slice(0, from) + left.slice(to), text);
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** `copied` saying `text`, its Markdown kept in the entry where the text says less. */
function keeping(copied: Copied, text: string): Copied {
	if (text === copied.text) return copied;
	const markdown = normalizeLineEndings(copied.text);
	return { ...copied, text, own: `${markdown.length}\n${markdown}${copied.own ?? ''}` };
}

const copiesContent = ({ kind }: WrapNode) => !!getInlineConstructPolicy(kind)?.wrap?.copy;

const holdsContent = (node: NodeView, reading: Reading) =>
	wrapsIn(() => resolvedInlineContent(node, reading)).some(copiesContent);

/** A document's Markdown as the screen shows its wraps. */
function shownOf(markdown: string, reading: Reading): string {
	const doc = readDoc(markdown, rangeHost(reading), 'source');
	const to = markdown.length;
	const whole = { text: markdown, stretches: [{ at: 0, from: 0, to }] };
	return writtenOver(doc, whole, shownTexts(doc, 0, to, reading));
}

/** What a copy writes for each block holding such a wrap, and in live mode for its end blocks. Every
 *  mode cuts an end as live mode does, so no side of a wrap left behind comes along. */
function shownTexts(doc: RangeDoc, from: number, to: number, reading: Reading): CopiedTexts {
	const holds = ({ path }: LaidBlock) => holdsContent(nodeAt(doc, path), reading);
	const words = (text: string) => wrapCopy.words(text, reading);
	const live = doc.mode === 'live';
	const ends = carriedEnds({ ...doc, mode: 'live' }, from, to);
	if (typeof ends === 'string') {
		if (holds(leafAt(doc, from)!.leaf)) return words(ends);
		return live ? ends : [];
	}
	const texts = ends
		.filter(({ leaf }) => live || holds(leaf))
		.map((end) => (holds(end.leaf) ? { ...end, text: words(end.text) } : end));
	for (const leaf of doc.layout.within(from, to)) {
		if (!leaf.text || leaf.text.from < from || leaf.text.to > to) continue;
		if (ends.some((end) => end.leaf === leaf) || !holds(leaf)) continue;
		const { raw } = nodeAt(doc, leaf.path);
		const { start, end } = getContentRange(nodeAt(doc, leaf.path));
		texts.push({ leaf, from: start, to: end, text: words(raw.slice(start, end)) });
	}
	return texts.sort((a, b) => a.leaf.from - b.leaf.from);
}
