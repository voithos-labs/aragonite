/**
 * A selection dragged and dropped, answered in bytes: a moving drop is the cut, then a paste of its
 * text and own entry where the drop point now stands; a copying drop is a paste of the copy at the
 * drop point. The drop point keeps its two neighbouring characters: a cut keeps every byte before
 * the range and rewrites markers, list numbers and the join after it, never the text past the drop.
 */

import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';
import { holderAt, type Doc, type Held } from './document';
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
	doc: Doc,
	from: number,
	to: number,
	gesture: DropGesture,
	cut: DropCut,
	read: (edit: Edit) => Doc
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
	doc: Doc,
	after: Doc,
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
	// A point on the edge of the rewritten bytes may have only rewritten text beside it (a document's
	// end, a line ending), so only a point inside the unchanged bytes keeps its place by arithmetic.
	if (drop < head) return drop;
	const tail = sharedSuffixLength(before, now, shorter - head);
	const grown = now.length - before.length;
	if (drop > before.length - tail) return drop + grown;
	const region = { head, end: before.length - tail, nowEnd: now.length - tail };
	const ahead = drop < from;
	const mapped = rewrittenAt(doc, after, drop, holds, ahead, region);
	return mapped ?? (ahead ? Math.min(drop, caret) : Math.min(drop + grown, now.length));
}

/** The drop point inside the bytes the cut rewrote: the same text block, counted from the unchanged
 *  bytes on the drop point's side of the range, at the same distance from that side of its text. */
function rewrittenAt(
	doc: Doc,
	after: Doc,
	drop: number,
	holds: Held['holds'],
	ahead: boolean,
	{ head, end, nowEnd }: { head: number; end: number; nowEnd: number }
): number | null {
	const texts = (d: Doc, start: number, stop: number) =>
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
	const twin = ahead ? is[index] : is[is.length - (was.length - index)];
	if (!block || !twin) return null;
	if (holds !== 'text') return block.from === drop ? twin.from : twin.to;
	const offset = (d: Doc, byte: number) => d.layout.pointAt(byte)?.offset ?? null;
	const point = offset(doc, drop);
	const edge = offset(doc, ahead ? block.text!.from : block.text!.to);
	const twinEdge = offset(after, ahead ? twin.text!.from : twin.text!.to);
	if (point === null || edge === null || twinEdge === null) return null;
	const landed = after.layout.byteOf(twin.path, twinEdge + point - edge);
	return landed !== null && landed >= twin.text!.from && landed <= twin.text!.to ? landed : null;
}
