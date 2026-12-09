/**
 * The ordered lists a removal shortened or a paste split or grew, numbered on from where they were
 * (`docs/design/structural-edits.md` § Structural operations). A removal's runs on its bytes
 * before the join question, which reads the numbers a list will show.
 */

import { metadataIfKind } from '../core/nodes';
import { blockNodeAt } from '../tree-operations/node-primitives';
import { numberingOfList, type ListPlace } from '../tree-operations/list/ordered-markers';
import { nextRun } from '../tree-operations/list/list-runs';
import { nodeAt, readDoc, type RangeDoc } from './document';
import type { LaidBlock } from './layout';
import type { Edit } from './leaf-splice';

/** `out`, the removal of `[from, to)` from `doc`, each ordered list it shortened numbered on. Every
 *  byte `out` changed sits before `to`'s, so the bytes after it are the source's, shifted. */
export function numberedOn(doc: RangeDoc, from: number, to: number, out: string): string {
	const { source, layout } = doc;
	const edits: Renumbering[] = [];
	for (const list of layout.within(from, to)) {
		const node = nodeAt(doc, list.path);
		if (!node.children || !metadataIfKind(node, 'list')?.ordered) continue;
		const items = itemsOf(doc, list.path, 0);
		const kept = items.filter((item) => item.from >= to);
		if (kept.length === items.length) continue;
		// An item the range ends inside that keeps its marker is the first item numbered on.
		const held = heldLead(doc, out, items, from, to);
		const { start, step } = numberingOfList(listPlaceOf(doc, list.path));
		const above = items.filter((item) => item.from < from).at(-1);
		let next = above ? (above.marker?.number ?? 0) + step : start;
		if (held) {
			if (held.marker.number !== next) renumber(edits, source, held.item, held.marker, next);
			next += step;
		}
		// A run the range reaches into numbers on from its own items when it holds any.
		const later = laterItems(doc, list.path);
		const carried = later.length > 0 && later[0].from >= to ? later : [];
		carriedOn(edits, source, [...kept, ...carried], next, step);
	}
	return written(out, edits, out.length - source.length);
}

/** `out`, where a paste split ordered `list` after byte `to` of item `index`, the items after it
 *  numbered on: first the copy of that item's marker at `copyAt` in `out`, when the split made one. */
export function numberedAfterSplit(
	doc: RangeDoc,
	list: LaidBlock,
	index: number,
	to: number,
	out: string,
	copyAt: number | null
): string {
	const { source } = doc;
	const node = nodeAt(doc, list.path);
	if (!metadataIfKind(node, 'list')?.ordered) return out;
	const [item, ...after] = itemsOf(doc, list.path, index);
	const shift = out.length - source.length;
	const edits: Renumbering[] = [];
	const own = item?.marker;
	const { step } = numberingOfList(listPlaceOf(doc, list.path));
	let next = (own?.number ?? 1) + step;
	if (copyAt !== null && own) {
		const insert = String(next);
		next += step;
		edits.push({ at: copyAt + own.from - item.from - shift, remove: own.to - own.from, insert });
		indented(edits, source, item, insert.length - (own.to - own.from), to);
	}
	carriedOn(edits, source, [...after, ...laterItems(doc, list.path)], next, step);
	return written(out, edits, shift);
}

/** `edit`, a paste whose items the ordered list at `list` took in after its item `index`, with the
 *  items from there on numbered on from that item's number. */
export function numberedAfterTaking(
	doc: RangeDoc,
	list: LaidBlock,
	index: number,
	edit: Edit
): Edit {
	const after = (read: RangeDoc, step: number) =>
		(itemsOf(read, list.path, index, index + 1)[0]?.marker?.number ?? 1) + step;
	return numberedFrom(doc, list, edit, index + 1, after);
}

/** `edit`, which opened an item at the head of the ordered list at `list`, with every item
 *  numbered on from the number the list started at. */
export function numberedFromHead(doc: RangeDoc, list: LaidBlock, edit: Edit): Edit {
	const start = itemsOf(doc, list.path, 0, 1)[0]?.marker?.number ?? 1;
	return numberedFrom(doc, list, edit, 0, () => start);
}

/** `edit` with the items of the ordered list at `list` from item `from` on numbered on from the
 *  number `first` reads off the new bytes, by the step the list had before the edit. */
function numberedFrom(
	doc: RangeDoc,
	list: LaidBlock,
	edit: Edit,
	from: number,
	first: (read: RangeDoc, step: number) => number
): Edit {
	const before = nodeAt(doc, list.path);
	if (!metadataIfKind(before, 'list')?.ordered) return edit;
	const { step } = numberingOfList(listPlaceOf(doc, list.path));
	const read = readDoc(edit.source, doc.host, doc.mode);
	const node = nodeAt(read, list.path);
	if (!metadataIfKind(node, 'list')?.ordered) return edit;
	const edits: Renumbering[] = [];
	const rest = [...itemsOf(read, list.path, from), ...laterItems(read, list.path)];
	carriedOn(edits, read.source, rest, first(read, step), step);
	const grown = edits
		.filter((e) => e.at < edit.caret)
		.reduce((sum, e) => sum + e.insert.length - e.remove, 0);
	return { source: written(edit.source, edits, 0), caret: edit.caret + grown };
}

/** Where the list at `path` stands in `doc`: a loose list counts across the runs beside it. */
function listPlaceOf(doc: RangeDoc, path: readonly number[]): ListPlace {
	const parent = blockNodeAt(doc.tree, path.slice(0, -1)) ?? doc.tree;
	return { siblings: parent.children!, index: path.at(-1)! };
}

/** The items of the later runs of the loose list at `path` in `doc`, in order. */
function laterItems(doc: RangeDoc, path: readonly number[]): NumberedItem[] {
	const { siblings, index } = listPlaceOf(doc, path);
	const items: NumberedItem[] = [];
	for (let j = nextRun(siblings, index); j >= 0; j = nextRun(siblings, j))
		for (const item of itemsOf(doc, [...path.slice(0, -1), j], 0)) items.push(item);
	return items;
}

/** Adds the edits that number `items` on from `next` by `step`. */
function carriedOn(
	edits: Renumbering[],
	source: string,
	items: readonly NumberedItem[],
	next: number,
	step: number
): void {
	for (const item of items) {
		const { marker } = item;
		if (marker && marker.number !== next) renumber(edits, source, item, marker, next);
		next += step;
	}
}

/** The item the range ends inside on its first line, with its marker where it still opens a line
 *  of `out` past the range's start; null where the tail joined a line above. */
function heldLead(
	doc: RangeDoc,
	out: string,
	items: NumberedItem[],
	from: number,
	to: number
): { item: NumberedItem; marker: Marker } | null {
	// Items lie in order, so only the last one starting before `to` can hold it on its first line.
	const item = items.filter((numbered) => numbered.from < to).at(-1);
	const laid = item?.laid();
	if (!item || !laid || to >= laid.lineAt!(laid.from).to) return null;
	const shift = out.length - doc.source.length;
	const line = out.lastIndexOf('\n', to + shift - 1) + 1;
	if (line < from) return null;
	const past = doc.host.pastMarkers(out, line);
	const digits = /^[ \t]*(\d+)[.)]/.exec(out.slice(past, to + shift));
	if (!digits || Number(digits[1]) !== item.marker?.number) return null;
	// The digits sit in bytes the removal wrote, placed as the source byte `shift` before them.
	const at = past + digits[0].length - 1 - digits[1].length - shift;
	return { item, marker: { number: Number(digits[1]), from: at, to: at + digits[1].length } };
}

/** `out` with `edits` made, each at its byte of the source plus `shift`. */
function written(out: string, edits: Renumbering[], shift: number): string {
	if (edits.length === 0) return out;
	// One pass over the bytes: a long list renumbers every item after the range.
	const parts: string[] = [];
	let read = 0;
	for (const edit of edits.sort((a, b) => a.at - b.at)) {
		parts.push(out.slice(read, edit.at + shift), edit.insert);
		read = edit.at + shift + edit.remove;
	}
	parts.push(out.slice(read));
	return parts.join('');
}

/** Digits rewritten at byte `at`, or an indent moved with them. */
interface Renumbering {
	at: number;
	remove: number;
	insert: string;
}

interface Marker {
	number: number;
	/** Where its digits sit in the bytes. */
	from: number;
	to: number;
}

/** An ordered list's item as the renumber walk reads it, laid out only where its lines move. */
interface NumberedItem {
	/** Where its own bytes start. */
	from: number;
	/** Null for an item opening with no number. */
	marker: Marker | null;
	laid(): LaidBlock;
}

/** Items `[first, end)` of the list at `path` in `doc`, each marker read off the item's own first
 *  line where it starts, with no item laid out: a long list renumbers every item after an edit. */
function itemsOf(
	doc: RangeDoc,
	path: readonly number[],
	first: number,
	end = Infinity
): NumberedItem[] {
	const children = nodeAt(doc, path).children ?? [];
	const items: NumberedItem[] = [];
	for (let i = first; i < Math.min(end, children.length); i++) {
		const itemPath = [...path, i];
		const byteAt = (offset: number) => doc.layout.rawByteOf(itemPath, offset)!;
		const from = byteAt(0);
		const marker = markerAt(children[i].raw, (offset) => (offset === 0 ? from : byteAt(offset)));
		items.push({ from, marker, laid: () => doc.layout.block(itemPath)! });
	}
	return items;
}

/** The number and digits of an item whose raw is `raw`, `byteAt` placing an offset of that raw in
 *  the bytes; null for an item opening with none. Its first line opens with its marker. */
export function markerAt(raw: string, byteAt: (offset: number) => number): Marker | null {
	const digits = /^[ \t]*(\d+)/.exec(raw);
	if (!digits) return null;
	// Through the byte map, not the start plus the raw's indent: a tab the container spends part of
	// is one byte in the document and spaces in the raw.
	const at = byteAt(digits[0].length - digits[1].length);
	return { number: Number(digits[1]), from: at, to: at + digits[1].length };
}

/** Adds the edits that rewrite the item's digits as `number`, its later lines moved with them. */
function renumber(
	edits: Renumbering[],
	source: string,
	item: NumberedItem,
	marker: Marker,
	number: number
) {
	const insert = String(number);
	edits.push({ at: marker.from, remove: marker.to - marker.from, insert });
	indented(edits, source, item, insert.length - (marker.to - marker.from), 0);
}

/** Adds the edits that move the item's later lines starting past byte `from` to its text column,
 *  where its number grew `widened` digits wider. */
function indented(
	edits: Renumbering[],
	source: string,
	item: NumberedItem,
	widened: number,
	from: number
) {
	if (widened === 0) return;
	const laid = item.laid();
	const [first, ...rest] = laid.linesIn!(laid.from);
	const column = first.markerTo - first.from;
	for (const line of rest) {
		if (line.from < from || line.markerTo - line.from !== column) continue;
		if (widened > 0) edits.push({ at: line.markerTo, remove: 0, insert: ' '.repeat(widened) });
		else if (/^ +$/.test(source.slice(line.markerTo + widened, line.markerTo)))
			edits.push({ at: line.markerTo + widened, remove: -widened, insert: '' });
	}
}
