/**
 * Where a cut through a heading leaves its structure: the marker in front of the text and the
 * bytes past it (a closing `#` run, a setext underline) stay with the text. Every split, paste
 * and join that divides a block at a caret cuts through here (`docs/design/structural-edits.md` § Structural operations).
 */

import { headingLevel } from '../core/nodes';
import type { Reading } from '../schema/reading';
import { cutPastHiddenOpeners } from '../core/inline/live-edit/live-split';
import type { NodeView } from '../core/node-views';
import { getContentRange, structuralSuffix } from '../core/inline';
import {
	displayLength,
	ownTrailingLineEnding,
	snapToScalarBoundary,
	trimTrailingLineEnding
} from '../core/lines';

/** `node`'s text cut at `offset` for a split or a paste, and `at`, where in the text the cut stood.
 *  A cut at an ATX heading's text start, or past only openers `reading` hides, moves it whole. */
export function cutKeepingStructure(
	node: NodeView,
	offset: number,
	reading: Reading
): { head: string; rest: string; at: number } {
	const display = trimTrailingLineEnding(node.raw);
	// The cut leaves a surrogate pair whole, since its halves would land in different blocks.
	const at = cutPastHiddenOpeners(node, snapToScalarBoundary(display, offset), reading);
	const cut = headingHeadCut(node, at);
	const suffix = structuralSuffix(node);
	const textEnd = display.length - suffix.length;
	if (suffix === '' || cut === 0 || cut > textEnd) {
		return { head: display.slice(0, cut), rest: display.slice(cut), at };
	}
	// A remainder opening with a whitespace-only line reloads as blank, so the head takes it.
	const wsLine = /^[ \t]+\r?\n/.exec(display.slice(cut, textEnd))?.[0] ?? '';
	return {
		// The suffix opens with the ending of the line it follows, so one already on the head goes.
		head: trimTrailingLineEnding(display.slice(0, cut) + trimTrailingLineEnding(wsLine)) + suffix,
		rest: display.slice(cut + wsLine.length, textEnd),
		at
	};
}

/** Where an ATX heading's text starts past its marker; 0 for any other block. */
function headingTextStart(node: NodeView): number {
	return headingLevel(node) === null ? 0 : getContentRange(node).start;
}

/** Where a caret cut at `offset` lands in the heading the cut moves down whole: its text start when
 *  it stood there, past the `#` a letter would re-kind; null where it stood elsewhere. */
export function movedHeadingLanding(
	node: NodeView,
	offset: number,
	reading: Reading
): number | null {
	const start = headingTextStart(node);
	const cut = cutPastHiddenOpeners(node, offset, reading);
	return start > 0 && cut === start && headingHeadCut(node, cut) === 0 ? start : null;
}

function headingHeadCut(node: NodeView, cut: number): number {
	if (headingLevel(node) === null) return cut;
	const content = getContentRange(node);
	if (content.start === 0 || content.end === content.start) return cut;
	return cut <= content.start ? 0 : cut;
}

/** A cut into `node` moved out of its structural suffix: a join or a truncation that keeps the
 *  block's head keeps the suffix whole after it. */
export function cutBeforeSuffix(node: NodeView, cut: number): number {
	const suffix = structuralSuffix(node);
	return suffix ? Math.min(cut, displayLength(node.raw) - suffix.length) : cut;
}

/** The bytes of a join: `survivor` cut at `cut`, `absorbed`'s text from `from` through `writeTail`
 *  (the absorbed kind's write rule), then the survivor's structural suffix. */
export function joinKeepingSuffix(
	survivor: NodeView,
	cut: number,
	absorbed: NodeView,
	from: number,
	writeTail: (tail: string) => string
): { raw: string; start: number; end: number } {
	const kept = structuralSuffix(survivor);
	const dropped = structuralSuffix(absorbed);
	const start = cutBeforeSuffix(survivor, cut);
	const textEnd = displayLength(absorbed.raw) - dropped.length;
	// A heading joined whole leaves its `#` behind, unless the join puts it at a line's start.
	const textFrom = start > 0 && from === 0 ? headingTextStart(absorbed) : from;
	const end = dropped ? Math.min(textFrom, textEnd) : textFrom;
	const tail = writeTail(
		dropped
			? absorbed.raw.slice(end, textEnd) + ownTrailingLineEnding(absorbed.raw)
			: absorbed.raw.slice(end)
	);
	return {
		raw:
			survivor.raw.slice(0, start) +
			trimTrailingLineEnding(tail) +
			kept +
			ownTrailingLineEnding(tail),
		start,
		end
	};
}
