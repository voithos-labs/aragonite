/**
 * What a destructive key takes at an inline construct's hidden delimiter run: the neighbouring
 * content character, plus the delimiters the cut leaves enclosing nothing (live-mode.md § 4.4
 * `autoUnwrapOnEmpty`). Bytes that read right can parse wrong, so a candidate is written only when,
 * read back where it is stored, it shows the user lost exactly what the cut aimed at.
 */

import { constructContentRange, inlineDescendants, type ContentRange } from '../../../core/inline';
import {
	CONTENT_VISIBILITY,
	renderedText,
	type VisibilityContext
} from '../../../core/inline/visibility';
import {
	readBack,
	readsInParts,
	shownOf,
	shownOfSpan
} from '../../../core/inline/live-edit/read-back';
import type { InlineNode } from '../../../core/nodes';
import type { StoredAs } from '../../../schema/stored-as';
import { getInlineConstructPolicy, markerSideEdge } from '../../../schema/inline-construct-policy';
import { removesExactly } from './screen-diff';
import { characterExtent } from '../../../caret/delete-extent';
import type { DeleteDirection } from '../../../browser/input';

// ── Public API ───────────────────────────────────────────────────────────────

/** Named fields rather than a positional row: `display`, the two ranges and the caret are all
 *  offsets into the same string, and a swapped pair would type-check. */
export interface EdgeDeletionQuery {
	/** The block's displayed text: its raw without the trailing line ending. */
	display: string;
	/** A displayed text as the block's write stores it, its own line ending added: without that
	 *  ending, an empty last line after a hard break reads back as no line at all. */
	asWritten: (display: string) => string;
	/** The bytes the block's own kind calls content; a cut never reaches past them. */
	content: ContentRange;
	caret: number;
	direction: DeleteDirection;
	/** How the block reads on screen. Required, so a second caller cannot inherit an assumption
	 *  about what is hidden by saying nothing. */
	screen: VisibilityContext;
	/** The inline tree the render drew from, so the runs skipped here are the runs really hidden. */
	inlines: readonly InlineNode[];
	/** Where the block's bytes are stored, with the reading `inlines` was read in: a candidate is
	 *  read back there, so a cell's text stays text and a list item's reads behind its marker. */
	store: StoredAs;
}

export interface EdgeDeletionWrite {
	/** The block's whole displayed text after the cut. */
	raw: string;
	caret: number;
	/** The emptied run's own delimiters, left on screen with the caret between them. */
	pair?: ContentRange;
}

/** The key belongs here but no rewrite parses back: taking nothing is the only answer that keeps
 *  the markers off screen, since the browser's version would show them. */
export interface EdgeDeletionSwallow {
	swallow: true;
}

export type EdgeDeletion = EdgeDeletionWrite | EdgeDeletionSwallow;

/**
 * What a destructive key at `caret` does, or null when it does not belong here: nothing on the
 * content side of the caret, or a cut with no hidden run beside it, which the browser gets right.
 */
export function resolveEdgeDeletion(query: EdgeDeletionQuery): EdgeDeletion | null {
	// Visible delimiters are bytes the user saw, so the key stays with the browser; everything
	// below can therefore use the content reading.
	if (query.screen.chromePaints) return null;
	const { display, content, caret, direction } = query;
	const constructs = policyConstructs(query.inlines);
	const target = deletionTarget(display, constructs, content, caret, direction);
	if (!target) return null;

	// Decided beside the deleted span, not the caret. With no hidden run beside the cut the key
	// takes the plain character the editor's delete rule names.
	const plain = expandThroughEmptied(constructs, target);
	const native = characterExtent(display, caret, direction, content) ?? {
		start: caret,
		end: caret
	};
	const touchesHiddenRun =
		isDelimiterByte(constructs, target.start - 1) || isDelimiterByte(constructs, target.end);
	if (!touchesHiddenRun && plain.start === native.start && plain.end === native.end) return null;

	const before = visibleText(display, query);
	if (before === null) return null;
	const shown = (node: InlineNode) =>
		renderedText([node], display, CONTENT_VISIBILITY, { grammar: query.store.reading.grammar });
	const removed = target.atomic ? shown(target.atomic) : display.slice(target.start, target.end);
	const write = (cut: Span, removing: string): EdgeDeletionWrite | null => {
		const raw = display.slice(0, cut.start) + display.slice(cut.end);
		const after = visibleText(raw, query);
		if (after === null || !removesExactly(before, after, removing)) return null;
		// Backward lands where the cut opened; forward keeps the caret where it was, which the cut
		// only moves when it swallowed delimiters ahead of it.
		return { raw, caret: direction === 'backward' ? cut.start : Math.min(caret, cut.start) };
	};
	const kept = keptPair(display, constructs, target, plain, query);
	if (kept) return kept;
	for (const cut of [plain, widenThroughRuns(constructs, plain)]) {
		const written = write(cut, removed);
		if (written) return written;
	}
	// Half a URL is no URL: where every cut unmakes the construct, it goes whole, as a split
	// takes it.
	const whole = constructs.find((c) => c.splitsWhole && c.content && within(target, c.content));
	return (whole && write(whole.node, shown(whole.node))) || { swallow: true };
}

// ── The emptied pair ─────────────────────────────────────────────────────────

/** A press that empties one markable run leaves its delimiters on screen, the caret between them
 *  (live-mode.md § 4.4), unless read back the block would show anything else differently. */
function keptPair(
	display: string,
	constructs: readonly PolicyConstruct[],
	target: Target,
	plain: Span,
	query: EdgeDeletionQuery
): EdgeDeletionWrite | null {
	const run = constructs.find(
		(c) => c.markable && c.content?.start === target.start && c.content.end === target.end
	);
	if (!run || plain.start !== run.node.start || plain.end !== run.node.end) return null;
	const raw = display.slice(0, target.start) + display.slice(target.end);
	const pair = { start: run.node.start, end: run.node.end - (target.end - target.start) };
	const { content, store, asWritten } = query;
	const pairText = raw.slice(pair.start, pair.end);
	const parts = {
		before: shownOfSpan(display, content, content.start, pair.start, store.reading),
		landed: shownOfSpan(
			pairText,
			{ start: 0, end: pairText.length },
			0,
			pairText.length,
			store.reading
		),
		after: shownOfSpan(display, content, run.node.end, content.end, store.reading)
	};
	if (!readsInParts(asWritten(raw), parts, store)) return null;
	return { raw, caret: target.start, pair };
}

// ── The cut ──────────────────────────────────────────────────────────────────

interface Span {
	start: number;
	end: number;
}

interface Target extends Span {
	/** The construct deleted whole, for a run whose bytes mean nothing apart. */
	atomic: InlineNode | null;
}

/** The first thing the user can see on `direction`'s side of the caret. The scan stops at the
 *  content range, since the block's own structural bytes are never deleted here. */
function deletionTarget(
	display: string,
	constructs: readonly PolicyConstruct[],
	content: ContentRange,
	caret: number,
	direction: DeleteDirection
): Target | null {
	const step = direction === 'backward' ? -1 : 1;
	for (
		let at = direction === 'backward' ? caret - 1 : caret;
		at >= content.start && at < content.end;
		at += step
	) {
		const atomic = constructs.find((c) => !c.content && covers(c.node, at));
		if (atomic) return { start: atomic.node.start, end: atomic.node.end, atomic: atomic.node };
		if (!isDelimiterByte(constructs, at))
			return { ...characterAt(display, at, direction), atomic: null };
	}
	return null;
}

/** The character the editor's delete rule takes with `at` as the code unit it reaches first, so a
 *  key beside a hidden run takes an emoji or a CRLF pair whole, as it does anywhere else. */
function characterAt(display: string, at: number, direction: DeleteDirection): Span {
	const span =
		direction === 'backward'
			? characterExtent(display, at + 1, 'backward', { start: 0, end: at + 1 })
			: characterExtent(display, at, 'forward', { start: at, end: display.length });
	return span ?? { start: at, end: at + 1 };
}

/** The second try when the plain cut does not parse back: also take the delimiter runs the cut sits
 *  between, so the two constructs become one as the user sees it. */
function widenThroughRuns(constructs: readonly PolicyConstruct[], cut: Span): Span {
	let { start, end } = cut;
	while (isDelimiterByte(constructs, start - 1)) start--;
	while (isDelimiterByte(constructs, end)) end++;
	return { start, end };
}

/** A delimiter pair left around nothing is invisible leftovers, so a construct the cut empties
 *  goes with it, repeatedly, since dropping the inner pair can empty its parent. */
function expandThroughEmptied(constructs: readonly PolicyConstruct[], target: Target): Span {
	const cut = { start: target.start, end: target.end };
	let grew = true;
	while (grew) {
		grew = false;
		for (const { node, content, autoUnwrapOnEmpty } of constructs) {
			if (!autoUnwrapOnEmpty || !content) continue;
			if (content.start < cut.start || content.end > cut.end) continue;
			if (node.start >= cut.start && node.end <= cut.end) continue;
			cut.start = Math.min(cut.start, node.start);
			cut.end = Math.max(cut.end, node.end);
			grew = true;
		}
	}
	return cut;
}

// ── Constructs ───────────────────────────────────────────────────────────────

interface PolicyConstruct {
	node: InlineNode;
	/** Null for a construct whose delimiters enclose no content of their own, such as an escape or
	 *  a hard break, which has nothing to delete a character out of. */
	content: Span | null;
	autoUnwrapOnEmpty: boolean;
	/** Whether a format chord writes this kind, so its emptied delimiters can stay as a typed pair. */
	markable: boolean;
	/** Whether a split takes the construct whole, since part of it is not that construct. */
	splitsWhole: boolean;
}

/** Only kinds the policy table names take part: a construct with no policy has its bytes read as
 *  ordinary content, which is what the browser already treats them as. */
function policyConstructs(inlines: readonly InlineNode[]): PolicyConstruct[] {
	const found: PolicyConstruct[] = [];
	for (const node of inlineDescendants(inlines)) {
		const policy = getInlineConstructPolicy(node.kind);
		if (!policy) continue;
		found.push({
			node,
			// A marker side is all marker, so a key beside it skips it like any hidden run.
			content: constructContentRange(node) ?? markerSideEdge(node),
			autoUnwrapOnEmpty: policy.autoUnwrapOnEmpty,
			markable: policy.mark !== undefined,
			splitsWhole: policy.splitBehavior === 'whole'
		});
	}
	return found;
}

function within(span: Span, range: Span): boolean {
	return span.start >= range.start && span.end <= range.end;
}

function covers(node: InlineNode, at: number): boolean {
	return at >= node.start && at < node.end;
}

function isDelimiterByte(constructs: readonly PolicyConstruct[], at: number): boolean {
	return constructs.some(
		({ node, content }) =>
			content !== null &&
			((at >= node.start && at < content.start) || (at >= content.end && at < node.end))
	);
}

// ── Verification ─────────────────────────────────────────────────────────────

/** What the user sees of the bytes read back where they are stored, or null where they do not
 *  read back as one prose block: a cut can push two runs together into a fence opener. */
function visibleText(raw: string, { store, asWritten }: EdgeDeletionQuery): string | null {
	// A cut that empties the block leaves no block to read, and empty shows nothing wherever it is.
	if (raw === '') return '';
	const read = readBack(asWritten(raw), store);
	return read && shownOf(read, store);
}
