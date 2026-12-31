/**
 * What a range takes of a wrap. A range over all of a wrap's text and anything shown beyond it takes
 * the wrap; any other range takes text alone, so it's cut at the wrap's edges and each part is an
 * edit of its own (`docs/design/live-mode.md` § 4.5).
 */

import { getContentRange, type ContentRange } from '../../../core/inline';
import { CONTENT_VISIBILITY, visibleRuns } from '../../../core/inline/visibility';
import { resolvedInlineContent } from '../../../core/inline/inline-cache';
import { withoutKeptSides } from '../../../core/inline/live-edit/live-join';
import { rebalanceLiveSplit } from '../../../core/inline/live-edit/live-split';
import type { NodeView } from '../../../core/node-views';
import { makeBlockNode } from '../../../core/nodes';
import { wrapsIn, type WrapNode } from '../../../schema/inline-construct-policy';
import type { LeafRangeEdit } from '../../../schema/leaf-range-edit';
import type { Reading } from '../../../schema/reading';
import type { StoredAs } from '../../../schema/stored-as';
import type { WrapRules, WrapTaking } from '../../../schema/wrap-rules';
import { replaceAsText } from '../../../tree-operations/leaf-range';
import { storedAsText } from '../../../tree-operations/stored-as';
import { withoutSides } from './wrap-copy';

export const wrapRanges: Omit<WrapRules, 'edge'> = {
	replace(node, range, typed, store, taking) {
		const { parts } = rangeParts(node, range, store.reading, taking);
		// One letter holds no wrap, so a typed key reads nothing for it.
		if (typed.length > 1) [parts[0], typed] = landing(node, parts[0], typed, store.reading);
		return replaceParts(node, parts, typed, store, taking);
	},

	coversShown(node, range, reading) {
		// One with no text shows a mark, which the range has to reach too.
		const covered = ({ content }: WrapNode) =>
			range.start <= content.start && content.end <= range.end;
		if (!wrapsOf(node, reading).every(covered)) return false;
		const { start, end } = getContentRange(node);
		const shows = shownIn(node, reading);
		return shows(start, end) && !shows(start, range.start) && !shows(range.end, end);
	},

	leaving(node, drawn, reading, alone) {
		const { parts, kept } = rangeParts(node, drawn, reading, alone ? 'beyond' : 'covered');
		let { raw } = node;
		const range = { start: parts[0].range.start, end: parts[parts.length - 1].range.end };
		const cut = (from: number, to: number) => {
			raw = raw.slice(0, from) + raw.slice(to);
			if (range.start >= to) range.start -= to - from;
			if (range.end >= to) range.end -= to - from;
		};
		for (const { start, end, content } of [...kept].reverse()) {
			cut(content.end, end);
			cut(start, content.start);
		}
		const left = { ...node, raw };
		// With its own sides off, a wrap's text can still hold another the range cuts.
		if (kept.length > 0) return wrapRanges.leaving(left, range, reading, alone);
		return withoutKeptSides(left, range, reading, alone);
	},

	endpoint({ node, offset }, reading, side) {
		const text = getContentRange(node);
		const taken =
			side === 'head' ? { start: offset, end: text.end } : { start: text.start, end: offset };
		const { parts, kept } = rangeParts(node, taken, reading, 'covered');
		const part = side === 'head' ? parts[0] : parts[parts.length - 1];
		if (!part) return { node, offset };
		const { start, end } = part.range;
		if (!part.within) return { node, offset: side === 'head' ? start : end };
		// The text the range takes goes first, and the cut falls past what the wrap keeps.
		const held = kept[side === 'head' ? 0 : kept.length - 1];
		const { raw } = replaceWithin(node, part.range, part.within, '', reading, 'covered');
		const at = side === 'head' ? held.end - (node.raw.length - raw.length) : held.start;
		return { node: { ...node, raw }, offset: at };
	},

	cut(node, offset, past, reading) {
		const { raw } = node;
		const wraps = wrapsOf(node, reading);
		// At an end of a wrap's text the cut stands beside that wrap, which another's text may hold.
		const beside = wraps.findLast(
			({ content }) => offset === content.start || offset === content.end
		);
		if (beside) {
			const at = offset === beside.content.end ? beside.end : beside.start;
			return wrapRanges.cut(node, at, at, reading);
		}
		const held = wraps.findLast(({ content }) => content.start < offset && offset < content.end);
		if (!held) return null;
		const { start, end } = held.content;
		const [first, second] = [raw.slice(start, offset), raw.slice(past, end)];
		const store = storedAsText(reading);
		// A run the cut tears inside the text closes and reopens there, as in any other text.
		const halves = rebalanceLiveSplit(
			textLeaf(raw.slice(start, end)),
			offset - start,
			first,
			second,
			{
				first: store,
				second: store
			}
		) ?? { firstRaw: first, secondRaw: second };
		// With only hidden bytes before the cut, all the text is after it and the wrap goes with it.
		if (halves.firstRaw === '') return { raw, offset: held.start };
		const before = raw.slice(0, start) + halves.firstRaw + raw.slice(end, held.end);
		return { raw: before + halves.secondRaw + raw.slice(held.end), offset: before.length };
	}
};

// ── Internal ─────────────────────────────────────────────────────────────────

/** One part of a range: a stretch of the block's own text, or of the text a wrap holds. */
interface RangePart {
	range: ContentRange;
	/** The wrap's text the part lies in; absent for the block's own. */
	within?: ContentRange;
}

interface RangeParts {
	/** The parts in order, none of them empty but a lone first one. */
	parts: RangePart[];
	/** The wraps the range touches and leaves. */
	kept: WrapNode[];
}

const wrapsOf = (node: NodeView, reading: Reading) =>
	wrapsIn(() => resolvedInlineContent(node, reading));

/** `range` of `node` as the parts it takes, widened over each wrap it takes whole. */
function rangeParts(
	node: NodeView,
	range: ContentRange,
	reading: Reading,
	taking: WrapTaking
): RangeParts {
	let { start, end } = range;
	const touched =
		start < end
			? wrapsOf(node, reading).filter((each) => start < each.end && each.start < end)
			: [];
	if (touched.length === 0) return { parts: [{ range: { start, end } }], kept: [] };

	const shows = shownIn(node, reading);
	const takes = ({ start: from, end: to, content }: WrapNode) =>
		taking !== 'never' &&
		range.start <= content.start &&
		content.end <= range.end &&
		(taking === 'covered' || shows(range.start, from) || shows(to, range.end));

	const kept: WrapNode[] = [];
	for (const each of touched) {
		// One inside another is the outer one's text, cut when that text is edited.
		if (kept.some((outer) => each.end <= outer.end)) continue;
		if (takes(each)) [start, end] = [Math.min(start, each.start), Math.max(end, each.end)];
		else kept.push(each);
	}
	const parts: RangePart[] = [];
	const add = (from: number, to: number, within?: ContentRange) => {
		if (from < to || (within && parts.length === 0)) {
			parts.push({ range: { start: from, end: to }, ...(within && { within }) });
		}
	};
	let at = start;
	for (const { start: from, end: to, content } of kept) {
		add(at, from);
		add(Math.max(start, content.start), Math.min(end, content.end), content);
		at = Math.max(at, to);
	}
	add(at, end);
	return { parts, kept };
}

/** Where `typed` goes in for `part`, and what of it: a wrap holds no other of its kind, so one landing
 *  among its words comes in as words, and one at either end of them stands beside it. */
function landing(
	node: NodeView,
	part: RangePart,
	typed: string,
	reading: Reading
): [RangePart, string] {
	const { start, end } = part.range;
	for (const each of wrapsOf(node, reading)) {
		const { content } = each;
		if (start < content.start || content.end < end || (start < end && !part.within)) continue;
		const words = withoutSides(typed, reading, ({ kind }) => kind === each.kind);
		if (words === typed) continue;
		if (start === end && (start === content.start || start === content.end)) {
			const beside = start === content.start ? each.start : each.end;
			return [{ range: { start: beside, end: beside } }, typed];
		}
		typed = words;
	}
	return [part, typed];
}

/** Each of `parts` replaced on its own, last first, `typed` in the first. */
function replaceParts(
	node: NodeView,
	parts: readonly RangePart[],
	typed: string,
	store: StoredAs,
	taking: WrapTaking
): LeafRangeEdit {
	const [first] = parts;
	if (parts.length === 1 && !first.within) return replaceAsText(node, first.range, typed, store);
	const maps: LeafRangeEdit['mapOffset'][] = [];
	const mapOffset = (offset: number) => maps.reduce((at, map) => map(at), offset);
	const moved = ({ start, end }: ContentRange) => ({
		start: mapOffset(start),
		end: mapOffset(end)
	});
	let raw = node.raw;
	let caret = 0;
	for (let i = parts.length - 1; i >= 0; i--) {
		// An edit can drop a run's opener in front of the parts still to come.
		const range = moved(parts[i].range);
		const within = parts[i].within && moved(parts[i].within!);
		const text = i === 0 ? typed : '';
		const leaf = { ...node, raw };
		const edit = within
			? replaceWithin(leaf, range, within, text, store.reading, taking)
			: replaceAsText(leaf, range, text, store);
		({ raw, caret } = edit);
		maps.push(edit.mapOffset);
	}
	const range = { start: first.range.start, end: parts[parts.length - 1].range.end };
	return { raw, caret, range, afterRange: mapOffset(range.end), mapOffset };
}

/** `range` replaced in the text a wrap holds, `within`: a leaf of its own, whose edit can't reach
 *  the wrap's sides. */
function replaceWithin(
	node: NodeView,
	range: ContentRange,
	{ start: at, end: to }: ContentRange,
	typed: string,
	reading: Reading,
	taking: WrapTaking
): Pick<LeafRangeEdit, 'raw' | 'caret' | 'mapOffset'> {
	const raw = node.raw.slice(at, to);
	const inner = { start: range.start - at, end: range.end - at };
	const edit = wrapRanges.replace(textLeaf(raw), inner, typed, storedAsText(reading), taking);
	const grew = edit.raw.length - raw.length;
	return {
		raw: node.raw.slice(0, at) + edit.raw + node.raw.slice(to),
		caret: at + edit.caret,
		mapOffset: (offset) =>
			offset < at ? offset : offset > to ? offset + grew : at + edit.mapOffset(offset - at)
	};
}

/** A wrap's text as a leaf of its own. */
const textLeaf = (raw: string) => makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw });

/** Whether a stretch of `node`'s bytes shows any text. */
function shownIn(node: NodeView, reading: Reading): (from: number, to: number) => boolean {
	const { grammar } = reading;
	const inlines = resolvedInlineContent(node, reading);
	const runs = visibleRuns(inlines, node.raw, CONTENT_VISIBILITY, { grammar });
	return (from, to) =>
		runs.some((run) => run.visible && run.text !== '' && run.start < to && from < run.end);
}
