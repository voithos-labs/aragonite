/**
 * What a copy of a range writes: its bytes as they stand in the deepest container holding both
 * ends, opened by the containers it enters and closed by those it leaves, so a paste elsewhere reads
 * as the same blocks.
 */

import type { LaidBlock } from './layout';
import {
	containersAt,
	contentEnd,
	factsOf,
	lastLine,
	leafAt,
	lineOf,
	nodeAt,
	parentOf,
	rowSpan,
	titleAt,
	type RangeDoc
} from './document';
import { displayLength, displayLines } from '../core/lines';
import { writtenSpan } from '../core/written-span';
import { byteAt } from './leaf-splice';
import { lineEnd, lineStart } from './lines';
import type { NodeView } from '../core/node-views';
import { openingOf } from './markers';

/** The Markdown a copy of `[from, to)` writes; `texts` stands in for the bytes of the blocks it names,
 *  the ends as `carriedEnds` cuts them unless given. */
export function copyOf(
	doc: RangeDoc,
	from: number,
	to: number,
	texts: CopiedTexts = carriedEnds(doc, from, to)
): string {
	const live = doc.mode === 'live';
	// A title row copies its own text, or, when the range leaves it, the container it titles holding
	// the part of the title the range covers.
	const startRow = titleAt(doc, from);
	const endRow = titleAt(doc, to);
	if (startRow && startRow === endRow) {
		const span = rowSpan(doc, startRow, from, to);
		return doc.source.slice(span.from, span.to);
	}
	const titled = new Set([startRow, endRow].map((row) => row && parentOf(doc, row)));
	// A container the range starts at the first byte of (select-all's) keeps its markers in the
	// bytes; live, one the range runs past the end of is left whole.
	const whole = (c: LaidBlock) =>
		c.from === from || (live && to === c.to && doc.source.endsWith('\n', c.to));
	const shared = sharedContainer(doc, from, to, (c) => !titled.has(c) && !whole(c));
	const depth = shared ? shared.path.length : 0;
	const inside = pastShared(doc, shared, lineStart(doc.source, from));
	let opening = '';
	for (const container of containersAt(doc, from, 'start')) {
		if (container.path.length <= depth || container.from >= from) continue;
		const outer = doc.source.slice(inside, Math.min(lineOf(container, from).from, from));
		// A title row the range starts in opens its container up to the title's text.
		const titled = startRow && parentOf(doc, startRow) === container;
		const at = titled ? Math.min(from, startRow.text!.from) : from;
		opening += openingOf(doc, container, at, outer);
	}
	const end = lineEnd(doc.source, to);
	const eol = startRow || endRow ? (doc.source[end - 1] === '\r' ? '\r\n' : '\n') : doc.ending;
	let closing = endRow ? rowTail(doc, endRow, to, end) : '';
	if (!live) closing += fenceCloser(doc, shared, from, to, eol);
	for (const container of containersAt(doc, to, 'end').reverse()) {
		if (container.path.length <= depth || factsOf(doc, container).lines !== 'fenced') continue;
		const last = lastLine(container);
		if (last.own && last.from >= to)
			closing += eol + doc.source.slice(last.from, last.to).replace(/\r?\n$/, '');
	}
	const taken = withoutMarkers(doc, shared, from, to);
	return opening + writtenOver(doc, taken, texts) + closing;
}

// ── Structure lines outside the range ────────────────────────────────────────
// A block whose shape is set by lines the range doesn't cover brings them, so the copy pasted
// elsewhere reads as the same block: a fence's closing line, a title row's tail.

/** A title row the range ends in ends as its line does: a summary's closing tag follows its text. */
function rowTail(doc: RangeDoc, row: LaidBlock, to: number, end: number): string {
	const lineTo = doc.source[end - 1] === '\r' ? end - 1 : end;
	return doc.source.slice(Math.max(to, row.text!.to), lineTo);
}

/** A fenced block the range enters and ends inside closes with its closing line, so the copy never
 *  opens a block that swallows what follows where it is pasted. */
function fenceCloser(
	doc: RangeDoc,
	shared: LaidBlock | null,
	from: number,
	to: number,
	eol: string
) {
	for (const block of doc.layout.within(from, to)) {
		if (!block.text || factsOf(doc, block).body !== 'literal') continue;
		if (from >= block.from || to <= block.from) continue;
		const node = nodeAt(doc, block.path);
		const fence = doc.host.fence(node);
		if (!fence || fence.closer === null) continue;
		const closer = lineStart(doc.source, byteAt(doc, block, fence.closer));
		if (to > closer || !opensFence(doc, block, node, to)) continue;
		return eol + doc.source.slice(pastShared(doc, shared, closer), contentEnd(doc, block));
	}
	return '';
}

/** Whether the block's bytes before `to` open its fence: a range ending inside the opening marker
 *  copies text that opens nothing. */
function opensFence(doc: RangeDoc, block: LaidBlock, node: NodeView, to: number): boolean {
	const at = doc.layout.pointAt(to);
	const head = at && at.path.join() === block.path.join() ? node.raw.slice(0, at.offset) : node.raw;
	return doc.host.fence({ ...node, raw: head + '\n' }) !== null;
}

/** Where the line starting at `start` holds its bytes below `shared`, past its markers. */
const pastShared = (doc: RangeDoc, shared: LaidBlock | null, start: number) =>
	shared ? Math.max(start, lineOf(shared, start).markerTo) : start;

/** The deepest container both ends sit in, of those `counts` allows; null for the document. */
function sharedContainer(
	doc: RangeDoc,
	from: number,
	to: number,
	counts: (c: LaidBlock) => boolean
): LaidBlock | null {
	const ends = new Set(containersAt(doc, to, 'end'));
	let shared: LaidBlock | null = null;
	for (const b of containersAt(doc, from, 'start')) if (ends.has(b) && counts(b)) shared = b;
	return shared;
}

/** The copy's bytes, and where each stretch of the source in them starts. */
export interface TakenBytes {
	text: string;
	stretches: { at: number; from: number; to: number }[];
}

/** `[from, to)` with the markers of `shared` and every container around it taken off each line
 *  after the first. */
function withoutMarkers(
	doc: RangeDoc,
	shared: LaidBlock | null,
	from: number,
	to: number
): TakenBytes {
	const taken: TakenBytes = { text: '', stretches: [] };
	const take = (start: number, end: number) => {
		taken.stretches.push({ at: taken.text.length, from: start, to: end });
		taken.text += doc.source.slice(start, end);
	};
	// A top-level list's lines carry no marker of its own (its items carry theirs), so none comes off.
	const bare = !shared || (shared.path.length === 1 && factsOf(doc, shared).lines === 'items');
	if (bare) {
		take(from, to);
		return taken;
	}
	let at = from;
	for (const line of shared.linesIn!(from, to)) {
		if (line.to <= from || line.from >= to) continue;
		if (line.from > from) at = Math.max(at, Math.min(line.markerTo, to));
		const end = Math.min(line.to, to);
		if (end > at) take(at, end);
		at = end;
	}
	return taken;
}

/** Bytes `[from, to)` of a text block as a copy writes them. */
export interface CopiedText {
	leaf: LaidBlock;
	from: number;
	to: number;
	text: string;
}

/** What a copy writes in place of the source's bytes: the text of some of its blocks in document
 *  order, or for a range inside one block all of its text. */
export type CopiedTexts = string | readonly CopiedText[];

/** In live mode the text at either end comes through the host, so a format run the range cuts
 *  arrives closed. */
export function carriedEnds(doc: RangeDoc, from: number, to: number): CopiedTexts {
	if (doc.mode !== 'live') return [];
	const start = leafAt(doc, from);
	const end = leafAt(doc, to);
	const carried = (leaf: LaidBlock, a: number, b: number, alone: boolean) =>
		doc.host.leaf.carried(doc.tree, leaf.path, a, b, doc.mode, alone);
	if (start && end && start.leaf === end.leaf)
		return carried(start.leaf, start.offset, end.offset, true);
	const texts: CopiedText[] = [];
	const add = (leaf: LaidBlock, a: number, b: number) =>
		texts.push({ leaf, from: a, to: b, text: carried(leaf, a, b, false) });
	if (start) add(start.leaf, start.offset, displayLength(nodeAt(doc, start.leaf.path).raw));
	if (end) add(end.leaf, 0, end.offset);
	return texts;
}

/** `taken` with `texts` written over the blocks' own bytes in it. */
export function writtenOver(doc: RangeDoc, taken: TakenBytes, texts: CopiedTexts): string {
	if (typeof texts === 'string') return texts;
	let { text: out } = taken;
	const placeOf = (byte: number) => {
		const held = taken.stretches.findLast((each) => each.from <= byte) ?? taken.stretches[0];
		return held.at + Math.max(0, Math.min(byte, held.to) - held.from);
	};
	for (const { leaf, from, to, text } of [...texts].reverse()) {
		const bytes = nodeAt(doc, leaf.path).raw.slice(from, to);
		const [was, now] = [bytes, text].map((each) =>
			displayLines(each).map((line) => line.text + line.ending)
		);
		// Line by line, so the markers between them stay; all at once where a line went.
		const pairs =
			was.length === now.length ? was.map((line, i) => [line, now[i]]) : [[bytes, text]];
		let end = to;
		for (const [old, line] of pairs.reverse()) {
			end -= old.length;
			if (old === line) continue;
			// The changed stretch alone: a tab in front of it can stand for spaces of the block's own.
			const span = writtenSpan(old, line);
			const [lo, hi] = [span.start, span.removedEnd].map((at) =>
				placeOf(byteAt(doc, leaf, end + at))
			);
			out = out.slice(0, lo) + line.slice(span.start, span.end) + out.slice(hi);
		}
	}
	return out;
}
