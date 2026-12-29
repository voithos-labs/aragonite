/**
 * What a range takes of the constructs that enclose text (`wrap`). A range over all the text in one
 * and anything shown beyond it takes the construct; any other range takes text alone, so it's cut
 * at the construct's edges and each part is an edit of its own (`docs/design/live-mode.md` § 4.5).
 */

import { getContentRange, type ContentRange } from '../core/inline';
import { CONTENT_VISIBILITY, visibleRuns } from '../core/inline/visibility';
import { resolvedInlineContent } from '../core/inline/inline-cache';
import type { NodeView } from '../core/node-views';
import { enclosingIn, type Enclosing } from '../schema/inline-construct-policy';
import type { Reading } from '../schema/reading';

/** `taking`: `beyond` for a range drawn over one block, `covered` for one that runs on into another
 *  block, `never` for a delete key's, which takes no text the reader can't see. */
export type Taking = 'beyond' | 'covered' | 'never';

/** One part of a range: a stretch of the block's own text, or of the text a construct encloses. */
export interface RangePart {
	range: ContentRange;
	/** The enclosed text the part lies in; absent for the block's own. */
	within?: ContentRange;
}

export interface RangeParts {
	/** Whether the block holds any such construct, touched by the range or not. */
	any: boolean;
	/** The parts in order, none of them empty but a lone first one. */
	parts: RangePart[];
	/** The constructs the range touches and leaves. */
	kept: Enclosing[];
}

/** `range` of `node` as the parts it takes, widened over each construct it takes whole. */
export function rangeParts(
	node: NodeView,
	range: ContentRange,
	reading: Reading,
	taking: Taking
): RangeParts {
	let { start, end } = range;
	const whole = { parts: [{ range: { start, end } }], kept: [], any: false };
	if (start >= end || !reading.hidesDelimitersAtCaret()) return whole;
	const all = enclosingIn(() => resolvedInlineContent(node, reading));
	const touched = all.filter((each) => start < each.end && each.start < end);
	if (touched.length === 0) return { ...whole, any: all.length > 0 };

	const shows = shownIn(node, reading);
	const takes = ({ start: from, end: to, content }: Enclosing) =>
		taking !== 'never' &&
		range.start <= content.start &&
		content.end <= range.end &&
		(taking === 'covered' || shows(range.start, from) || shows(to, range.end));

	const kept: Enclosing[] = [];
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
	return { parts, kept, any: true };
}

/** Whether `range` takes everything `node` shows, though a construct that encloses text starts or
 *  ends the block and the range stops short of its hidden side. */
export function coversShown(node: NodeView, range: ContentRange, reading: Reading): boolean {
	const all = enclosingIn(() => resolvedInlineContent(node, reading));
	// One with no text shows a mark, which the range has to reach too.
	const covered = ({ content }: Enclosing) =>
		range.start <= content.start && content.end <= range.end;
	if (all.length === 0 || !all.every(covered)) return false;
	const { start, end } = getContentRange(node);
	const shows = shownIn(node, reading);
	return shows(start, end) && !shows(start, range.start) && !shows(range.end, end);
}

/** Whether a stretch of `node`'s bytes shows any text. */
function shownIn(node: NodeView, reading: Reading): (from: number, to: number) => boolean {
	const { grammar } = reading;
	const inlines = resolvedInlineContent(node, reading);
	const runs = visibleRuns(inlines, node.raw, CONTENT_VISIBILITY, { grammar });
	return (from, to) =>
		runs.some((run) => run.visible && run.text !== '' && run.start < to && from < run.end);
}
