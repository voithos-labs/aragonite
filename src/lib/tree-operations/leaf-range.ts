/**
 * Replacing a range of one leaf, and joining two leaves, the way in-leaf edits and merges
 * write them: cut back to the painted text, off any surrogate pair, and in live mode with each
 * format run the join cuts through closed on the half that keeps it, typed text included, and a
 * reference whose text is its label spelled in full first (`docs/design/live-mode.md` § 4.5).
 */

import type { NodeView } from '../core/node-views';
import { makeBlockNode, type AnyBlockKind } from '../core/nodes';
import { tryGetBlockKindDescriptor } from '../schema/block-kind-descriptor';
import {
	constructContentRange,
	getContentRange,
	inlineDescendants,
	readInline,
	type ContentRange
} from '../core/inline';
import { readsInParts, shownOfSpan } from '../core/inline/live-edit/read-back';
import { resolvedInlineContent } from '../core/inline/inline-cache';
import type { ShownSpan } from '../core/inline/live-edit/shown-marks';
import { closesAndReopens } from '../core/inline/live-edit/close-reopen';
import {
	displayLength,
	ownTrailingLineEnding,
	snapToScalarBoundary,
	trimTrailingLineEnding,
	type LineEnding
} from '../core/lines';
import {
	cleanLiveJoinSeam,
	withoutKeptSides,
	type CleanedJoin,
	type JoinEndpoint,
	type JoinSeam
} from '../core/inline/live-edit/live-join';
import { wrapRulesIn } from '../schema/inline-construct-policy';
import type { LeafRangeEdit } from '../schema/leaf-range-edit';
import type { Reading } from '../schema/reading';
import type { StoredAs } from '../schema/stored-as';
import type { WrapRules } from '../schema/wrap-rules';
import { normalizeOwnRaw } from './node-primitives';
import { cutBeforeSuffix, joinKeepingSuffix } from './structural-suffix';
import { spellReferenceLabels } from '../core/inline/link-source-bytes';

// ── Public API ───────────────────────────────────────────────────────────────

/** `[start, end)` of `node` replaced by `typed`, the join cleaned against where `store` keeps it. */
export function replaceRangeInLeaf(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): LeafRangeEdit {
	return (
		wrapRulesOf(node, store.reading)?.replace(node, range, typed, store, 'beyond') ??
		replaceAsText(node, range, typed, store)
	);
}

/** What a word or line delete leaves of `[start, end)`: as a drawn range, but no wrap goes with the
 *  text in it. */
export function deleteSpanInLeaf(
	node: NodeView,
	range: { start: number; end: number },
	store: StoredAs
): LeafRangeEdit {
	return (
		wrapRulesOf(node, store.reading)?.replace(node, range, '', store, 'never') ??
		replaceDrawnRange(node, range, '', store)
	);
}

/** `node`'s text without `range`, every wrap whose text it covers with it. */
export function cutFromLeaf(node: NodeView, range: ContentRange, store: StoredAs): LeafRangeEdit {
	return (
		wrapRulesOf(node, store.reading)?.replace(node, range, '', store, 'covered') ??
		replaceAsText(node, range, '', store)
	);
}

/** The rules of the wraps in `node` where their sides are hidden, null where it holds none. */
export const wrapRulesOf = (node: NodeView, reading: Reading): WrapRules | null =>
	reading.hidesDelimitersAtCaret() ? wrapRulesIn(() => resolvedInlineContent(node, reading)) : null;

/** `range` replaced with no wrap in or across it: what `replaceRangeInLeaf` does in any other leaf. */
export function replaceAsText(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): LeafRangeEdit {
	const edits = typed !== '' || range.start !== range.end;
	const spelled =
		edits && store.reading.hidesDelimitersAtCaret()
			? spellReferenceLabels(node, range, store.reading)
			: null;
	if (!spelled) return replaceInLeaf(node, range, typed, store);
	const moved = { start: spelled.map(range.start), end: spelled.map(range.end) };
	const edit = replaceInLeaf({ ...node, raw: spelled.raw }, moved, typed, store);
	return { ...edit, mapOffset: (offset) => edit.mapOffset(spelled.map(offset)) };
}

function replaceInLeaf(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): LeafRangeEdit {
	const edit = spliceInLeaf(node, range, typed, store);
	if (!store.reading.hidesDelimitersAtCaret() || !carriesRuns(typed, store)) return edit;
	const content = getContentRange(node);
	const from = Math.max(content.start, Math.min(edit.range.start, content.end));
	const to = Math.max(from, Math.min(edit.range.end, content.end));
	const parts = partsAround(node.raw, content, from, to, typed, store);
	if (readsInParts(edit.raw, parts, store)) return edit;
	return landRuns(node, range, typed, store) ?? edit;
}

/** A selection typed or deleted over, or a delete span read as one. One over the block's whole
 *  text edits what it shows, inside a heading's `#` and a bold around it all (live-mode.md § 4.5). */
export function replaceDrawnRange(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): LeafRangeEdit {
	const inside = wholeTextInside(node, range, store);
	if (!inside) return replaceRangeInLeaf(node, range, typed, store);
	// No block's text opens with whitespace, so a deleted or space-led whole text takes the runs
	// around it, and the markers too wherever the block's bytes make its kind.
	if (!/^\S/.test(typed)) return asWholeText(node, typed, store);
	return replaceRangeInLeaf(node, inside, typed, store);
}

/** The block's text inside its own markers and any run around all of it, where `range` covers that
 *  whole text in a reading that hides them; null for any other range, and for a fenced block. */
function wholeTextInside(
	node: NodeView,
	range: { start: number; end: number },
	store: StoredAs
): { start: number; end: number } | null {
	const { reading } = store;
	if (range.start >= range.end || !reading.hidesDelimitersAtCaret()) return null;
	// A fenced block's fences hold its body, so a range over that whole body leaves them standing.
	if (tryGetBlockKindDescriptor(node.kind as AnyBlockKind)?.bodyRange) return null;
	const content = getContentRange(node);
	if (content.start >= content.end) return null;
	const covers = range.start <= content.start && range.end >= content.end;
	if (!covers && !wrapRulesOf(node, reading)?.coversShown(node, range, reading)) return null;
	let { start, end } = content;
	// Pre-order is outermost first, so each run around the whole text steps in to the next.
	for (const inline of inlineDescendants(resolvedInlineContent(node, reading))) {
		const text = constructContentRange(inline);
		if (!text || !(closesAndReopens(inline.kind) || inline.content)) continue;
		if (inline.start === start && inline.end === end) ({ start, end } = text);
	}
	return { start, end };
}

/** The part of a drawn range a copy or a drag carries off: the range, less the `:::name` a title
 *  row's own write keeps where the range covers its whole text in a reading that hides delimiters. */
export function drawnSpan(
	node: NodeView,
	range: { start: number; end: number },
	store: StoredAs
): { start: number; end: number } {
	if (!wholeTextInside(node, range, store)) return range;
	return { start: Math.max(range.start, keptHead(node, store)), end: range.end };
}

/** Where a whole-text edit's kept bytes end: past the name where the position stores text and keeps
 *  its kind whatever it holds (a title row's `:::name`), else at the block's first byte. */
const keptHead = (node: NodeView, store: StoredAs) =>
	store.surface === 'inline' ? getContentRange(node).start : 0;

/** The block's whole text replaced by `typed`, its markers with it, save the head `keptHead` keeps. */
function asWholeText(node: NodeView, typed: string, store: StoredAs): LeafRangeEdit {
	const start = keptHead(node, store);
	const end = displayLength(node.raw);
	const caret = start + typed.length;
	return {
		raw: node.raw.slice(0, start) + typed + ownTrailingLineEnding(node.raw),
		caret,
		range: { start, end },
		afterRange: caret,
		mapOffset: (offset) => (offset >= end ? caret + offset - end : Math.min(offset, start))
	};
}

/** {@link replaceRangeInLeaf} with `typed` written at the join as plain text. */
function spliceInLeaf(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): LeafRangeEdit {
	// Only a drawn range can reach bytes the user never saw; a caret insert goes where the caret is.
	const painted =
		range.start !== range.end && store.reading.hidesDelimitersAtCaret()
			? { start: cutBeforeSuffix(node, range.start), end: cutBeforeSuffix(node, range.end) }
			: range;
	const start = snapToScalarBoundary(node.raw, painted.start);
	// An inverted range replaces nothing: the text goes in at its start.
	const end = Math.max(start, snapToScalarBoundary(node.raw, painted.end));
	// An offset of the leaf as the join reads it, the range taken out; the typed text goes in after.
	const merged = (offset: number) =>
		offset <= start ? offset : Math.max(start, offset - end + start);
	const afterTyped = (offset: number, to: number) => (offset >= end ? to + typed.length : to);
	if (start < end) {
		const join = cleanJoin({ node, offset: start }, { node, offset: end }, typed, store, same);
		if (join.cleaned) {
			const { raw, seam } = withTyped(join.joined, typed);
			const afterRange = join.joined.seamEnd + typed.length;
			return {
				raw,
				caret: seam + typed.length,
				range: { start, end },
				afterRange,
				mapOffset: (offset) =>
					offset === end ? afterRange : afterTyped(offset, join.joined.map(merged(offset)))
			};
		}
	}
	const display = trimTrailingLineEnding(node.raw);
	return {
		raw: display.slice(0, start) + typed + display.slice(end) + ownTrailingLineEnding(node.raw),
		caret: start + typed.length,
		range: { start, end },
		afterRange: start + typed.length,
		mapOffset: (offset) => afterTyped(offset, merged(offset))
	};
}

/** The bytes `[start, end)` of `node` carry out of it, cut down by two in-leaf cuts so a run they
 *  cut through closes at their edges; `alone` unless they are one end of a range across blocks. */
export function bytesLeavingLeaf(
	whole: NodeView,
	drawn: { start: number; end: number },
	store: StoredAs,
	alone: boolean
): string {
	// A cut of the block's whole text takes every marker side in it, so the piece carries them all.
	const { node, range } = wholeTextInside(whole, drawn, store)
		? { node: whole, range: overContent(whole, drawn) }
		: (wrapRulesOf(whole, store.reading)?.leaving(whole, drawn, store.reading, alone) ??
			withoutKeptSides(whole, drawn, store.reading, alone));
	// Cut inside the text: the cleanup reads no side that starts in a heading's marker.
	const content = getContentRange(node);
	const tail = cutFromLeaf(
		node,
		{ start: range.end, end: Math.max(range.end, content.end) },
		store
	);
	const head = cutFromLeaf(
		{ ...node, raw: tail.raw },
		{ start: Math.min(range.start, content.start), end: tail.mapOffset(range.start) },
		store
	);
	return head.raw.slice(head.caret, head.mapOffset(tail.afterRange));
}

/** `range`, out to the ends of `node`'s content where it stops short of a hidden side there. */
function overContent(node: NodeView, range: ContentRange): ContentRange {
	const { start, end } = getContentRange(node);
	return { start: Math.min(range.start, start), end: Math.max(range.end, end) };
}

/** The bytes `head` up to its offset and `tail` from its offset make with `typed` between them,
 *  `seam` where `typed` starts. `tail`'s bytes take its kind's write rule, in `lineEnding`. */
export function joinLeaves(
	head: JoinEndpoint,
	tail: JoinEndpoint,
	typed: string,
	store: StoredAs,
	lineEnding: LineEnding
): Pick<CleanedJoin, 'raw' | 'seam'> {
	const { reading } = store;
	const from = wrapRulesOf(head.node, reading)?.endpoint(head, reading, 'head') ?? head;
	const to = wrapRulesOf(tail.node, reading)?.endpoint(tail, reading, 'tail') ?? tail;
	const writeTail = (bytes: string) => normalizeOwnRaw(to.node, bytes, lineEnding);
	return withTyped(cleanJoin(from, to, typed, store, writeTail).joined, typed);
}

/** `join.mergedRaw` with each format run the join cut through closed or reopened on the half that
 *  keeps it, where the reading hides delimiters. */
export function cleanJoinedRaw(join: JoinSeam): CleanedJoin {
	const literal = {
		raw: join.mergedRaw,
		seam: join.seam,
		seamEnd: join.seam,
		map: (offset: number) => offset
	};
	if (!join.store.reading.hidesDelimitersAtCaret()) return literal;
	return cleanLiveJoinSeam(join) ?? literal;
}

// ── Text that brings its own runs ────────────────────────────────────────────

/** Whether `text` holds a format run of its own, which a run it lands in must close around. */
function carriesRuns(text: string, store: StoredAs): boolean {
	// A run needs a delimiter on each side of its text, so a typed key never holds one.
	if (text.length < 3) return false;
	const { resolver, grammar } = store.reading;
	for (const node of inlineDescendants(readInline(text, 0, text.length, resolver, grammar))) {
		if (node.kind === 'text' || constructContentRange(node) === null) continue;
		if (closesAndReopens(node.kind)) return true;
	}
	return false;
}

/** `text` landed where `range` was: spliced in as written where that reads right, else joined in
 *  on both sides, so a run it lands in closes around it. Null where neither keeps every mark. */
function landRuns(
	node: NodeView,
	range: { start: number; end: number },
	text: string,
	store: StoredAs
): LeafRangeEdit | null {
	const cut = spliceInLeaf(node, range, '', store);
	const leaf = { ...node, raw: cut.raw };
	const at = cut.caret;
	const content = getContentRange(leaf);
	if (at < content.start || at > content.end) return null;
	const parts = partsAround(leaf.raw, content, at, at, text, store);
	const display = trimTrailingLineEnding(leaf.raw);
	const ending = ownTrailingLineEnding(leaf.raw);
	// Where the cut put an offset of `node`, before any text landed.
	const inCut = (offset: number) => cut.mapOffset(offset);
	const pastRange = (offset: number) => offset >= cut.range.end;

	const asWritten = display.slice(0, at) + text + display.slice(at) + ending;
	if (readsInParts(asWritten, parts, store)) {
		const shifted = (offset: number) => (offset >= at ? offset + text.length : offset);
		return {
			raw: asWritten,
			caret: at + text.length,
			range: cut.range,
			afterRange: shifted(cut.afterRange),
			mapOffset: (offset) => (pastRange(offset) ? shifted(inCut(offset)) : inCut(offset))
		};
	}

	const textLeaf = makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw: text + ending });
	const first = cleanJoinedRaw({
		mergedRaw: display.slice(0, at) + textLeaf.raw,
		seam: at,
		start: { node: leaf, offset: at },
		end: { node: textLeaf, offset: 0 },
		typed: '',
		removes: false,
		store
	});
	const textEnd = first.map(at + text.length);
	const second = cleanJoinedRaw({
		mergedRaw: first.raw.slice(0, textEnd) + leaf.raw.slice(at),
		seam: textEnd,
		start: { node: { ...leaf, raw: first.raw }, offset: textEnd },
		end: { node: leaf, offset: at },
		typed: '',
		removes: false,
		store
	});
	if (!readsInParts(second.raw, parts, store)) return null;
	const before = (offset: number) => second.map(first.map(Math.min(offset, at)));
	const after = (offset: number) =>
		offset === at ? second.seamEnd : second.map(textEnd + offset - at);
	return {
		raw: second.raw,
		caret: second.seam,
		range: cut.range,
		afterRange: after(cut.afterRange),
		mapOffset: (offset) => (pastRange(offset) ? after(inCut(offset)) : before(inCut(offset)))
	};
}

/** What `raw` shows before `from` and from `to`, and what `text` shows on its own. */
function partsAround(
	raw: string,
	content: ContentRange,
	from: number,
	to: number,
	text: string,
	{ reading }: StoredAs
): { before: ShownSpan; landed: ShownSpan; after: ShownSpan } {
	return {
		before: shownOfSpan(raw, content, content.start, from, reading),
		landed: shownOfSpan(text, { start: 0, end: text.length }, 0, text.length, reading),
		after: shownOfSpan(raw, content, to, content.end, reading)
	};
}

// ── The join ─────────────────────────────────────────────────────────────────

function cleanJoin(
	head: JoinEndpoint,
	tail: JoinEndpoint,
	typed: string,
	store: StoredAs,
	writeTail: (bytes: string) => string
): { joined: CleanedJoin; cleaned: boolean } {
	const merged = joinKeepingSuffix(head.node, head.offset, tail.node, tail.offset, writeTail);
	const joined = cleanJoinedRaw({
		mergedRaw: merged.raw,
		seam: merged.start,
		start: { node: head.node, offset: merged.start },
		end: { node: tail.node, offset: merged.end },
		typed,
		removes: true,
		store
	});
	return { joined, cleaned: joined.raw !== merged.raw || joined.seam !== merged.start };
}

/** The tail of a range inside one leaf: that leaf's write rule runs once, when the bytes are
 *  installed. */
const same = (bytes: string): string => bytes;

const withTyped = (join: CleanedJoin, typed: string): Pick<CleanedJoin, 'raw' | 'seam'> => ({
	raw: join.raw.slice(0, join.seam) + typed + join.raw.slice(join.seam),
	seam: join.seam
});
