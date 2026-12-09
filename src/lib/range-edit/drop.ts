/**
 * A selection dragged and dropped, answered in bytes: a moving drop is the cut, then a paste of its
 * text and own entry where the drop point now stands; a copying drop is a paste of the copy at the
 * drop point. The drop point keeps its two neighbouring characters: a cut keeps every byte before
 * the range and rewrites markers, list numbers and the join after it, never the text past the drop.
 */

import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';
import { holderAt, type RangeDoc, type Held } from './document';
import type { LaidBlock } from './layout';
import type { Edit } from './leaf-splice';
import { restored } from './own-entry';
import { pasteAt, type Pasted } from './paste';
import type { Removal } from './removal';

/** The range dragged and dropped at byte `drop`, which holds what `Held` names there. */
export type DropGesture = { drop: number; copy: boolean } & Held;

/** The cut a moving drop makes first: what it left, what it wrote and its own entry. */
export interface DropCut {
	removed: Removal;
	clipboard: string;
	own: string;
}

/** The drop of `[from, to)` of `doc` at `gesture.drop`; `read` reads bytes the cut left. */
export function dropEdit(
	doc: RangeDoc,
	from: number,
	to: number,
	gesture: DropGesture,
	cut: DropCut,
	read: (edit: Edit) => RangeDoc
): Edit {
	const { drop, copy, ...held } = gesture;
	const pasted = (at: Held): Pasted => ({
		text: cut.clipboard,
		plain: false,
		held: at,
		transform: null
	});
	if (copy) return pasteAt(doc, drop, drop, pasted(held));
	const after = read(cut.removed);
	const at = droppedAt(doc, after, { from, to }, cut.removed.caret, gesture);
	const there: Held =
		held.holds === 'text' ? held : { holds: held.holds, parent: holderAt(after, at)?.path ?? [] };
	return restored(after.source, at, at, cut.own) ?? pasteAt(after, at, at, pasted(there));
}

/** Where the drop point of `doc` stands in `after`, the bytes the cut left. */
function droppedAt(
	doc: RangeDoc,
	after: RangeDoc,
	{ from, to }: { from: number; to: number },
	caret: number,
	{ drop, holds }: DropGesture
): number {
	// At its own edge the range goes back where the cut left its caret.
	if (drop === from || drop === to) return caret;
	const before = doc.source;
	const now = after.source;
	const shorter = Math.min(before.length, now.length);
	const head = sharedPrefixLength(before, now, shorter);
	if (drop <= head) return drop;
	const tail = sharedSuffixLength(before, now, shorter - head);
	const grown = now.length - before.length;
	// Where the unchanged tail starts, the point's text may lie wholly before it (the tail a line
	// ending or nothing), so the point maps with the rewritten bytes.
	if (drop > before.length - tail) return drop + grown;
	const region = { head, end: before.length - tail, nowEnd: now.length - tail };
	const ahead = drop < from;
	const mapped = rewrittenAt(doc, after, drop, holds, ahead, region);
	return mapped ?? (ahead ? Math.min(drop, caret) : Math.min(drop + grown, now.length));
}

/** The drop point inside the bytes the cut rewrote: the same text block, counted from the unchanged
 *  bytes on the drop point's side of the range, at the same distance from that side of its text. */
function rewrittenAt(
	doc: RangeDoc,
	after: RangeDoc,
	drop: number,
	holds: Held['holds'],
	ahead: boolean,
	{ head, end, nowEnd }: { head: number; end: number; nowEnd: number }
): number | null {
	const texts = (d: RangeDoc, start: number, stop: number) =>
		[...d.layout.within(start, stop)].filter(
			(b) => b.text && b.text.to >= start && b.text.from <= stop
		);
	const was = ahead ? texts(doc, head, drop) : texts(doc, drop, end);
	const is = texts(after, head, nowEnd);
	const holding = (b: LaidBlock) =>
		holds === 'text'
			? b.text!.from <= drop && drop <= b.text!.to
			: b.from === drop || b.to === drop;
	const index = ahead ? was.findLastIndex(holding) : was.findIndex(holding);
	const block = was[index];
	let at = ahead ? index : is.length - (was.length - index);
	if (!block || !is[at]) return null;
	if (holds !== 'text') return block.from === drop ? is[at].from : is[at].to;
	const offset = (d: RangeDoc, byte: number) => d.layout.pointAt(byte)?.offset ?? null;
	const point = offset(doc, drop);
	const edge = offset(doc, ahead ? block.text!.from : block.text!.to);
	if (point === null || edge === null) return null;
	// A twin shorter than the distance lost its far lines to the join the cut made: the rest of the
	// distance runs on into the text before it, the block boundary counted as their line break.
	let distance = Math.abs(point - edge);
	for (; is[at]; at += ahead ? 1 : -1) {
		const { from, to } = is[at].text!;
		const near = offset(after, ahead ? from : to);
		const far = offset(after, ahead ? to : from);
		if (near === null || far === null) return null;
		const length = Math.abs(far - near);
		if (distance <= length) {
			const landed = after.layout.byteOf(is[at].path, near + (ahead ? distance : -distance));
			return landed !== null && landed >= from && landed <= to ? landed : null;
		}
		distance -= length + 1;
	}
	return null;
}
