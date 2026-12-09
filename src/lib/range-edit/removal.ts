/**
 * What a removal over a range leaves: the start's line keeps every byte before the range and the
 * end's line every byte after it, and the containers around them stay readable. A paragraph the
 * range empties keeps its line (`keptLine`), save where the tree reads no paragraph there and where
 * the start's line goes whole, markers and all: that of a block taken whole out of a quote, an item
 * or a callout, right under the block above it, to the container's end (`leftLine`).
 */

import {
	endsInBlankLine,
	isBlankText,
	ownTrailingLineEnding,
	trimTrailingLineEnding
} from '../core/lines';
import { getContentRange } from '../core/inline';
import type { LaidBlock, LaidLine } from './layout';
import {
	containersAt,
	containersHolding,
	contentEnd,
	factsOf,
	findWithin,
	firstBodyLine,
	firstLine,
	isCell,
	lastLine,
	leafAt,
	leafHolding,
	lineOf,
	nodeAt,
	parentOf,
	readDoc,
	titleAt,
	titleOwner,
	titleRowOf,
	type RangeDoc
} from './document';
import { apartAt, deepestAt, openedApart, type Join } from './apart';
import { continuation, markersOnly } from './markers';
import { numberedOn } from './list-numbers';
import { heldAt, heldWhole, inOneText, removalRange } from './removal-range';
import {
	blankUnderTaken,
	byteAt,
	landedWrite,
	lineTextStart,
	spliced,
	writeText,
	type Edit,
	type LeafEdit
} from './leaf-splice';
import { lineEnd, lineEndBefore, lineHead, lineRest, lineStart } from './lines';
import { breaksOpener, cutOf, unwrappedContainer } from '../tree-operations/broken-openers';

/* -------------------------------------------------------------------------- */
/*                                The removal                                 */
/* -------------------------------------------------------------------------- */

/** A removal's new bytes. `after` is set when the blocks at its start went whole and no text stayed:
 *  the byte where what followed the range begins, so Backspace's caret goes to the block before and
 *  Delete's to the text from there (`structural-edits.md` § Structural operations). */
export interface Removal extends Edit {
	after?: number;
	/** Where the block the range started in stood, in the new bytes, where the removal took it whole. */
	took?: number;
	/** The block whose children the caret sits between, as laid before the removal (null for the
	 *  document), where the removal knows it: its path is asked of the bytes after. */
	parent?: LaidBlock | null;
	/** The caret stands past the last block of bytes that end in no line ending, in no text of it. */
	pastEnd?: true;
	/** An unwrapped `:::` opening row left some of its title standing. */
	titled?: true;
	/** Set where the removal emptied its block's last line below text: the block's own write, the
	 *  one that keeps that line the block's, standing for the blank line under it. */
	ownLine?: LeafEdit;
}

export function removeRange(doc: RangeDoc, start: number, end: number): Removal {
	const blank = doc.wholeBlocks ? blankRowRemoval(doc, start, end) : null;
	if (blank) return blank;
	const { from, to } = removalRange(doc, start, end);
	if (from === to) return { source: doc.source, caret: from };
	const unwrapped = unwrappedAt(doc, from, to);
	if (unwrapped) return unwrapped;
	const inLeaf = !doc.wholeBlocks && inOneText(doc, from, to) && leafHolding(doc, from, to);
	if (inLeaf) return inLeafRemoval(doc, inLeaf.leaf, inLeaf.from, inLeaf.to);
	const head = leafAt(doc, from);
	const tail = leafAt(doc, to);
	const held = heldAt(doc, from, to);
	const last = held && doc.wholeBlocks ? endingItsParent(doc, held, to) : null;
	if (last) return last;
	if (held) return heldAcross(doc, from, to, held);
	let removed: Removal;
	if (head && tail && head.leaf === tail.leaf) {
		const { leaf } = head;
		const write = doc.host.leaf.replace(
			doc.tree,
			leaf.path,
			head.offset,
			tail.offset,
			'',
			doc.mode
		);
		removed = landedWrite(doc, leaf, write, head.offset, tail.offset);
	} else removed = across(doc, from, to, head?.leaf, false, { lineFrom: from, lines: null });
	const line = lineStart(doc.source, from);
	return { ...removed, source: oneEmptyLine(doc, removed.source, line) };
}

/** `out` keeping one empty line where the removal emptied a line, at `line`, between blank lines:
 *  the blank line under it goes, unless it is an outer container's. */
function oneEmptyLine(doc: RangeDoc, out: string, line: number): string {
	const eol = out.indexOf('\n', line);
	const emptied = eol < 0 ? '' : out.slice(line, eol);
	if (eol < 0 || !markersOnly(doc, out, line)) return out;
	const below = out.slice(eol + 1);
	const gone = blankBelowGoes(doc, out.slice(0, line), below);
	if (gone === 0 || below.slice(0, gone).trimEnd() !== emptied.trimEnd()) return out;
	// The line under that blank line is still in the emptied line's containers where it carries
	// their markers; otherwise they ended there and the blank line is an outer one's.
	const marks = emptied.replace(/\r$/, '');
	const next = below.slice(gone);
	if (marks !== '' && next !== '' && !next.startsWith(marks)) return out;
	return out.slice(0, eol + 1) + next;
}

/** `removeRange` for a gesture that writes no text where the range was: a first line it leaves
 *  blank keeps its block apart from the block above (an emptied item's list under a paragraph). */
export function removeLeavingBlank(doc: RangeDoc, start: number, end: number): Removal {
	const removed = removeRange(doc, start, end);
	const { from, to } = removalRange(doc, start, end);
	const block = leafAt(doc, from)?.leaf ?? heldAt(doc, from, to);
	const kept = block ? openedApart(doc, block, removed) : removed;
	// The blank line goes in above the start's line, so every byte the removal names moves past it.
	const grown = kept.source.length - removed.source.length;
	const moved = (at: number | undefined) => (at === undefined ? at : at + grown);
	if (kept.source === removed.source) return removed;
	// Bytes moved apart from the block above are no one write of the block's.
	const { ownLine: _ownLine, ...named } = removed;
	const apart = { ...named, source: kept.source, caret: kept.caret };
	return grown === 0 ? apart : { ...apart, after: moved(removed.after), took: moved(removed.took) };
}

/** `[start, end)` replaced by one line of `text`, where the range lies inside a `:::` opening row
 *  and breaks it: the row unwrapped round the text, as a key's write over that selection leaves it. */
export function unwrapping(
	doc: RangeDoc,
	start: number,
	end: number,
	text: string
): Removal | null {
	const { from, to } = removalRange(doc, start, end);
	return from < to ? unwrappedAt(doc, from, to, text) : null;
}

/** Whether the range enters a fenced block from outside, past an opening the removal keeps. */
export const entersOpening = (doc: RangeDoc, from: number, to: number): boolean =>
	enteredBlocks(doc, from, to).length > 0;

/* -------------------------------------------------------------------------- */
/*                         A removal inside one block                         */
/* -------------------------------------------------------------------------- */

/** A blank top-level paragraph removed whole, its text the empty range at its start: its own line
 *  goes and nothing else, since every blank row is a line, and the one left parts the blocks. */
function blankRowRemoval(doc: RangeDoc, from: number, to: number): Removal | null {
	const row = findWithin(doc, from, to, (b) => b.from === from && b.path.length === 1);
	if (row?.type !== 'paragraph' || !isBlankText(doc.source.slice(from, row.to))) return null;
	if (to > row.to) return null;
	const source = doc.source.slice(0, from) + doc.source.slice(row.to);
	return { source, caret: from, after: from, parent: null };
}

/** `[from, to)` of one text block's bytes removed as that block's own write stores them: a quote's
 *  emptied line ends at its `>`, and an emptied last line takes the blank line under the block. */
function inLeafRemoval(doc: RangeDoc, leaf: LaidBlock, from: number, to: number): Removal {
	const written = writeText(doc, leaf, from, to, '');
	const start = byteAt(doc, leaf, from);
	const named = {
		...(emptiesLastLine(written.leaf) && { ownLine: written.leaf }),
		...(written.openLines && { openLines: written.openLines })
	};
	const { source, caret } = named.ownLine
		? markedLine(doc, start, blankUnderTaken(doc, leaf, written))
		: written;
	const holder = containersHolding(doc, start).findLast((c) =>
		['every-line', 'first-line'].includes(factsOf(doc, c).lines)
	);
	const head = source.lastIndexOf('\n', caret - 1) + 1;
	const space = />([ \t]+)$/.exec(source.slice(head, caret))?.[1].length ?? 0;
	// Only a line the range emptied from its text start holds nothing but its markers; spaces left
	// after the range are a code line's text.
	const emptied = start === lineTextStart(doc, leaf, from) && lineRest(source, caret) === '';
	if (!space || !emptied || !holder || factsOf(doc, holder).lines !== 'every-line')
		return { source, caret, ...named };
	return {
		source: source.slice(0, caret - space) + source.slice(caret),
		caret: caret - space,
		...named
	};
}

/** `edit`'s emptied last line spelling its containers' markers whole, as their rebuild writes a
 *  lazy line once it holds no text. */
function markedLine(doc: RangeDoc, start: number, edit: Edit): Edit {
	const { source, caret } = edit;
	const prefix = continuation(doc, start);
	const head = caret - (source.lastIndexOf('\n', caret - 1) + 1);
	if (head >= prefix.length) return edit;
	return {
		...edit,
		source: source.slice(0, caret - head) + prefix + source.slice(caret),
		caret: caret - head + prefix.length
	};
}

/** Whether `write` leaves its caret alone on the block's last line, with text above it. */
function emptiesLastLine(write: LeafEdit | undefined): write is LeafEdit {
	if (!write) return false;
	const { raw, caret } = write;
	return (
		raw[caret - 1] === '\n' && /^\r?\n$/.test(raw.slice(caret)) && !isBlankText(raw.slice(0, caret))
	);
}

/** `[from, to)` inside one title row replaced by `text`, where that breaks a `:::` container's
 *  opener: the container unwrapped where it stood, behind the markers of its lines. */
function unwrappedAt(doc: RangeDoc, from: number, to: number, text = ''): Removal | null {
	const row = titleAt(doc, from);
	const owner = row && row === titleAt(doc, to) ? titleOwner(doc, row) : undefined;
	if (!row || !owner || !factsOf(doc, owner).titleRow!.nameNeverEntered) return null;
	const raw = nodeAt(doc, row.path).raw;
	const markerEnd = row.text!.from - row.from;
	const [start, end] = [from - row.from, to - row.from];
	const write = doc.host.leaf.replace(doc.tree, row.path, start, end, text, doc.mode);
	const cut = cutOf(raw, write.bytes, start, end);
	if (!cut || !breaksOpener(raw, write.bytes, markerEnd, cut)) return null;
	const container = nodeAt(doc, owner.path).raw;
	const parent = owner.path.slice(0, -1);
	const index = owner.path.at(-1)!;
	const { bytes, caret, titled } = unwrappedContainer(
		container,
		raw,
		markerEnd,
		cut,
		(title, body) =>
			doc.host.parts(doc.tree, parent, index, { raw: title }, { raw: body }, true, null)
	);
	const close = owner.to - ownTrailingLineEnding(container).length;
	const unwrapped = spliced(doc, owner.from, close)(trimTrailingLineEnding(bytes));
	return {
		source: doc.source.slice(0, owner.from) + unwrapped + doc.source.slice(close),
		caret: owner.from + caret,
		...(titled && { titled: true as const })
	};
}

/* -------------------------------------------------------------------------- */
/*                             Blocks held whole                              */
/* -------------------------------------------------------------------------- */

/** A block removed whole as the last of its parent goes with the line break and blank lines before
 *  it, so the block above ends as it did, open or closed; a blank last line above keeps its break. */
function endingItsParent(doc: RangeDoc, block: LaidBlock, to: number): Removal | null {
	const index = block.path.at(-1)!;
	const sibling = (i: number) => doc.layout.block([...block.path.slice(0, -1), i]);
	const prev = index > 0 ? sibling(index - 1) : undefined;
	if (!prev || sibling(index + 1) || to < contentEnd(doc, block)) return null;
	let leaf = nodeAt(doc, prev.path);
	while (leaf.children?.length) leaf = leaf.children.at(-1)!;
	// A blank last line above keeps its break, so the block's own line ending goes with the block.
	const blankAbove = endsInBlankLine(leaf.raw);
	const at = blankAbove ? prev.to : contentEnd(doc, prev);
	const end = blankAbove ? block.to : contentEnd(doc, block);
	// The parent now ends on the block above's line, against whatever follows the parent.
	const ending = /^\r?\n/.exec(doc.source.slice(end, end + 2))?.[0].length ?? 0;
	const below =
		ending > 0 ? deepestAt(doc, doc.host.pastMarkers(doc.source, end + ending)) : undefined;
	const join = { from: at, to: end, upper: prev, lower: below, rewritten: {} };
	const source = numberedApart(
		doc,
		doc.source.slice(0, at) + doc.source.slice(end),
		at + ending,
		join,
		false
	);
	return { source, caret: at, after: at, parent: parentOf(doc, block) ?? null };
}

/** A range from a block it holds whole: the lines it leaves go, save a paragraph's it empties, which
 *  stays where an empty paragraph reads back on it (`structural-edits.md` § Structural operations). */
function heldAcross(doc: RangeDoc, from: number, to: number, first: LaidBlock): Removal {
	const left = leftLine(doc, from, to, first);
	if (left === null && emptiesParagraph(doc, from, to)) {
		const kept = keptLine(
			doc,
			from,
			across(doc, from, to, first, true, { lineFrom: from, lines: null })
		);
		if (kept) return kept;
	}
	const lineFrom = left ?? from;
	const lines = wholeLines(doc, lineFrom, to, closers(doc, from, to) !== '');
	return across(doc, from, to, first, true, { lineFrom, lines });
}

/** `left`, the removal that keeps the line the range emptied, tidied and holding the caret where an
 *  empty paragraph reads back on or under it, or where it ends the document; null where neither. */
function keptLine(doc: RangeDoc, from: number, left: Removal): Removal | null {
	// The emptied line is the start's, or past an opening the removal kept, where what followed begins.
	for (const emptied of new Set([from, left.after ?? from])) {
		const source = oneEmptyLine(doc, left.source, lineStart(left.source, emptied));
		const under = source.indexOf('\n', emptied) + 1;
		// The line a range emptied at the document's end, its last line ending there or not, is a
		// place of its own, whatever stands above.
		if (under === 0 || under === source.length) return { source, caret: emptied, took: from };
		const read = readDoc(source, doc.host, doc.mode);
		const at = [emptied, textStartAt(read, under)].find((byte) => {
			const leaf = leafAt(read, byte)?.leaf;
			return (
				!!leaf?.text && leaf.text.from === leaf.text.to && factsOf(read, leaf).joins === 'text'
			);
		});
		if (at !== undefined) return { source, caret: at, took: from };
	}
	return null;
}

/** Where the line `from` is on starts, markers and all, where that line goes: the range runs to the
 *  end of the container holding `first`, right under a block or the container's opening row. */
function leftLine(doc: RangeDoc, from: number, to: number, first: LaidBlock): number | null {
	const { source } = doc;
	const marks = lineHead(source, from);
	const parent = parentOf(doc, first);
	if (!parent) return null;
	// A fenced container's opening row stands above its first block, and its lines have no markers.
	const fenced = factsOf(doc, parent).lines === 'fenced';
	if (!fenced && (marks === '' || first.path.at(-1) === 0)) return null;
	// Under a blank line the emptied line joins nothing above, so it stays a place of its own.
	if (markersOnly(doc, lineHead(source, from - marks.length - 1), 0)) return null;
	const eol = source.startsWith('\r\n', to) ? 2 : source.startsWith('\n', to) ? 1 : 0;
	// A blank line of the containers around keeps the caret off the block below, which would take it.
	const below = lineRest(source, to + eol).trimEnd();
	const parted = markersOnly(doc, below, 0) && marks.trimEnd().startsWith(below);
	if (eol > 0 && parted && to >= contentEnd(doc, parent)) return from - marks.length;
	const closing = fenced ? lastLine(parent) : null;
	return closing?.own && to + eol >= closing.from ? from : null;
}

/** Whether the range ends at the end of a later paragraph's text, which it empties: not a cell's,
 *  and not inside a container it holds whole. */
function emptiesParagraph(doc: RangeDoc, from: number, to: number): boolean {
	const end = leafAt(doc, to)?.leaf;
	if (!end?.text || end.from <= from || to < end.text.to || isCell(doc, end)) return false;
	if (factsOf(doc, end).joins !== 'text' || heldWhole(doc, end, end.from, to)) return false;
	return !containersAt(doc, to, 'end').some((c) => c.from >= from && heldWhole(doc, c, c.from, to));
}

/** Blocks taken whole go with their line (behind markers, the next line's go instead), and with the
 *  blank line after them where one stands before too and no kept closing line between. Null: stays. */
function wholeLines(doc: RangeDoc, from: number, to: number, closed: boolean) {
	const { source } = doc;
	const marks = lineHead(source, from);
	// A title row only ever empties, so a range ending in one leaves its line.
	const end = leafAt(doc, to)?.leaf;
	if (end && titleOwner(doc, end)) return null;
	const holder = containersAt(doc, from, 'start').findLast((c) => c.from < from);
	// A container the range takes every block of keeps its line, emptied.
	const shared = holder !== undefined && !takesEvery(doc, holder, from, to);
	if (marks !== '' && !shared) return null;
	const ending = /^\r?\n/.exec(source.slice(to))?.[0];
	const above = source.slice(0, from - marks.length);
	let tail = ending === undefined ? '' : source.slice(to + ending.length);
	// A document emptied whole keeps its last line ending, as the line its one empty block holds.
	if (ending === undefined || (above === '' && tail === '')) return null;
	// A blank line the end's block still holds (a code block's) is its text, so it stays.
	const holds = end !== undefined && to + ending.length < contentEnd(doc, end);
	tail = tail.slice(closed || holds ? 0 : blankBelowGoes(doc, above, tail));
	if (marks !== '' && !tail.startsWith(marks)) return null;
	return { before: source.slice(0, from), tail: tail.slice(marks.length), marks, caret: from };
}

/** The blank line opening `below` where `above` ends in one too or is the document's start, which
 *  goes where a block went or a line emptied between them; 0 for none. */
function blankBelowGoes(doc: RangeDoc, above: string, below: string): number {
	const markers = doc.host.pastMarkers(below, 0);
	const ending = /^\r?\n/.exec(below.slice(markers))?.[0];
	const last = above.lastIndexOf('\n', above.length - 2) + 1;
	const blankAbove = above === '' || (above.endsWith('\n') && markersOnly(doc, above, last));
	return ending && blankAbove ? markers + ending.length : 0;
}

/** Whether `[from, to]` takes every block of `container`; a lone block always counts as taken. */
function takesEvery(doc: RangeDoc, container: LaidBlock, from: number, to: number): boolean {
	const count = nodeAt(doc, container.path).children?.length ?? 0;
	if (count === 1) return true;
	const first = doc.layout.block([...container.path, 0]);
	const last = doc.layout.block([...container.path, count - 1]);
	return !!first && !!last && first.from >= from && to >= contentEnd(doc, last);
}

/* -------------------------------------------------------------------------- */
/*                           A range across blocks                            */
/* -------------------------------------------------------------------------- */

/** What a removal takes of the lines at its ends: the start's from `lineFrom`, and, where the end's
 *  line goes too, the whole lines `wholeLines` names. */
interface LinesTaken {
	lineFrom: number;
	lines: ReturnType<typeof wholeLines>;
}

/** A range across blocks: the end's tail joins the start where the start takes joined text, and
 *  stays a line of its own where it doesn't (a title row, a code block, a block the range enters). */
function across(
	doc: RangeDoc,
	from: number,
	to: number,
	first: LaidBlock | undefined,
	held: boolean,
	taken: LinesTaken
): Removal {
	const meeting = endsMeeting(doc, from, to, first, held);
	const { head, end, joins, parent } = meeting;
	if (joins && head && end && head.leaf !== end.leaf) return joinedLeaves(doc, from, to, head, end);
	const ends = endsLeft(doc, from, to, taken, meeting);
	const { tail, follows } = tailLeft(doc, from, to, held, taken, meeting, ends);
	const { lineFrom, lines } = taken;
	const { closed, at, resumes } = closersPlaced(doc, ends, tail, follows, held, !!lines, joins);
	const pair = pairLeft(doc, from, to, first, held, taken, meeting, ends);
	const numbered = numberedOn(doc, from, to, closed);
	const stood = joins && stoodApart(doc, from, to, pair.upper, pair.restLine);
	const { upper, lower, rewritten } = pair;
	const parted = apartAt(doc, numbered, at, { from, to, upper, lower, rewritten }, !joins || stood);
	// A range on past every block of the start's container leaves that container's line, emptied
	// behind its markers, as a place of its own.
	const cleared = !!parent && takesEvery(doc, parent, from, to);
	const keptEmpty = cleared && !lines && to > contentEnd(doc, first!);
	const gone = held && !keptEmpty && (!!lines || !joins || isBlankText(lineRest(tail, 0)));
	const out = joins ? movedMarkers(doc, from, to, parted, to) : parted;
	const { start } = ends;
	const caret = lines?.caret ?? start?.caret ?? lineFrom;
	// A caret past the markers of the lower block's line stays on the blank line opened there, save
	// on a rest that stood apart from what the range took, whose text keeps it.
	const opened = caret > at ? parted.length - numbered.length : 0;
	const onRest = stood && caret >= at ? caret + parted.length - numbered.length : null;
	// The numbering writes only past that byte; a blank line opened at or before it moves it on.
	const after = resumes + (at <= resumes ? parted.length - numbered.length : 0);
	const openLines = !lines && start && 'openLines' in start ? start.openLines : undefined;
	return {
		source: out,
		caret: onRest ?? (opened > 0 ? at + opened - doc.ending.length : caret),
		...(openLines && { openLines }),
		...(gone && { after }),
		...(held && first && { took: lineFrom })
	};
}

/** How the ends of a range across blocks meet, read before anything goes. */
interface Meeting {
	/** The start's text block and offset, where the start block isn't held whole. */
	head: LeafPoint | null;
	/** The end's text block and offset, where the range ends in one. */
	end: LeafPoint | null;
	/** The openings the range enters from outside (`enteredOpening`). */
	opening: { kept: string; endLine: number } | null;
	/** Whether the range enters an end block that stays a block. */
	entered: boolean;
	/** Whether the end's tail joins the start. */
	joins: boolean;
	/** The container of a start block held whole. */
	parent: LaidBlock | undefined;
}

/** Whether the end's tail joins the start: a start block held whole gives the tail its place, and
 *  an end block that takes no joined text (a code block) and that the range only reaches stays. */
function endsMeeting(
	doc: RangeDoc,
	from: number,
	to: number,
	first: LaidBlock | undefined,
	held: boolean
): Meeting {
	const end = leafAt(doc, to);
	const last = end?.leaf;
	const opening = enteredOpening(doc, from, to);
	const takes = (b: LaidBlock) => !titleOwner(doc, b) && factsOf(doc, b).joins !== 'never';
	// One the range enters stays a block too where a joined line of it would land in a container
	// the start is in and it isn't (an HTML block's closing tag in the quote), its end line going.
	const entered =
		!!last && !takes(last) && to > last.from && opening === null && pulledIn(doc, from, to, last);
	const ends = !last || last === first || takes(last) || (to > last.from && !entered);
	// What follows never takes the place of a block whose parent would read it as its own (a row).
	const parent = held && first ? parentOf(doc, first) : undefined;
	const takesPlace = held && !(parent && factsOf(doc, parent).lines === 'rows');
	const joins = opening === null && (takesPlace || (first !== undefined && takes(first))) && ends;
	const head = held ? null : leafAt(doc, from);
	return { head, end, opening, entered, joins, parent };
}

/** What a removal across blocks leaves of the blocks at its ends, before the tail is set. */
interface EndsLeft {
	/** The closing lines the range starts inside and leaves (`closers`). */
	closing: string;
	/** The start block's cut, where the range leaves its text through the block's end. */
	start: ReturnType<typeof lineSideRemoved>;
	/** The end block's cut, where its line stays with the text after the range. */
	cut: ReturnType<typeof lineSideRemoved>;
	/** The bytes the tail goes after. */
	before: string;
	/** Where the end's line starts. */
	lineStart: number;
	/** Whether the end block goes whole, with its line. */
	goes: boolean;
	/** Whether the range emptied the end line of a block it enters. */
	emptied: boolean;
	/** Whether the end's line goes. */
	lineGoes: boolean;
}

/** Each end the range leaves, where no text joins it, cut through its own block's write; a range
 *  ending in the start block's own trailing syntax splices the bytes alone. */
function endsLeft(
	doc: RangeDoc,
	from: number,
	to: number,
	{ lineFrom, lines }: LinesTaken,
	{ head, end, entered, joins }: Meeting
): EndsLeft {
	const { source } = doc;
	const last = end?.leaf;
	const closing = closers(doc, from, to);
	const leaves = head !== null && to >= contentEnd(doc, head.leaf);
	const start = leaves ? lineSideRemoved(doc, head.leaf, head.offset, 'after') : null;
	const lineStart = source.lastIndexOf('\n', to - 1) + 1;
	// An end block the range takes whole (a rule, a table) goes with its line, markers included, so
	// nothing of it is left to cut; an emptied paragraph keeps its line. Whole lines took that line.
	const ending = last ?? containersAt(doc, to, 'end').at(-1);
	const goes = !!ending && ending.from > from && heldWhole(doc, ending, ending.from, to);
	const emptied = entered && lineStart > from && lineRest(source, to) === '';
	const lineGoes = (goes && !lines) || emptied;
	const cut =
		!joins && end && !lines && !goes && !entered && lineStart > from
			? lineSideRemoved(doc, end.leaf, end.offset, 'before')
			: null;
	const before =
		lines?.before ?? (start ? start.source.slice(0, start.end) : source.slice(0, lineFrom));
	return { closing, start, cut, before, lineStart, goes, emptied, lineGoes };
}

/** The tail set after `before`, and how many of its last bytes are what followed the range: where
 *  no text joins the start, it opens on a line of its own. */
function tailLeft(
	doc: RangeDoc,
	from: number,
	to: number,
	held: boolean,
	{ lineFrom, lines }: LinesTaken,
	{ end, opening, joins }: Meeting,
	{ closing, start, cut, before, lineStart, goes, lineGoes }: EndsLeft
): { tail: string; follows: number } {
	const { source } = doc;
	let tail = lines?.tail ?? source.slice(to);
	// How many of the tail's last bytes are what followed the range: from the next line's text, past
	// its markers, where whole lines took the end's line.
	let follows = lines ? source.length - textStartAt(doc, source.length - tail.length) : tail.length;
	if (joins) return { tail, follows };
	// Nothing stays before the tail at the document's start, where a blank line before an
	// opening would read as an empty paragraph; an emptied start block keeps its line.
	const first = before === '' && !start;
	// A start block taken whole goes with its line: under a blank line or an opening row, no
	// blank line of its stays before the opening the range enters either.
	const bare =
		first || (held && closing === '' && (endsInBlankLine(before) || !!titleAt(doc, lineFrom - 1)));
	const opened = opening?.kept ?? '';
	const kept = bare ? opened.replace(/^(?:[ \t]*\r?\n)+/, '') : opened;
	// The tail opens on a line of its own, save at the document's start, after a start line taken
	// whole, and where the end's line went with no opening kept, leaving it on the start's line.
	const ended = held && /\n$/.test(before);
	const breaks = !first && !ended && !(lineGoes && kept === '');
	if (cut) {
		tail = kept + cut.source.slice(lineStart);
		follows = cut.source.length - cut.caret;
	} else {
		// An end on no block's text keeps its line's bytes, only the markers of a whole end block's.
		const textStart = goes
			? Math.min(to, doc.host.pastMarkers(source, lineStart))
			: end
				? lineTextStart(doc, end.leaf, end.offset)
				: to;
		const markers =
			lineStart > from && textStart >= lineStart ? source.slice(lineStart, textStart) : '';
		// Whole lines took the end's line and its line ending, so the tail is the next line behind
		// the start line's markers, which it takes back on a line of its own.
		const lead = lines
			? breaks
				? lines.marks
				: ''
			: opening
				? source.slice(opening.endLine, textStart)
				: markers;
		const rest = lead + tail;
		// A kept opening ends the line itself, so the line a whole end block leaves goes too.
		const left = lineGoes ? markerLineGone(doc, rest, kept !== '') : rest;
		tail = kept + left;
		follows = Math.min(follows, left.length);
	}
	if (tail !== '' && breaks) tail = doc.ending + tail;
	return { tail, follows };
}

/** The closing lines after the start's line, or above the tail where that line went whole; `at` is
 *  where the tail's line starts, `resumes` where what followed the range begins. */
function closersPlaced(
	doc: RangeDoc,
	{ before, closing }: EndsLeft,
	tail: string,
	follows: number,
	held: boolean,
	lined: boolean,
	joins: boolean
): { closed: string; at: number; resumes: number } {
	const joined = before + tail;
	const opens = /^\r?\n/.exec(tail)?.[0].length ?? 0;
	const marks = lineHead(joined, before.length);
	const lineGone =
		held &&
		(lined || !joins) &&
		before.length > marks.length &&
		markersOnly(doc, marks, 0) &&
		(marks === '' || !opens);
	const lead = /^\r?\n/.exec(closing)?.[0] ?? '';
	const closerAt = lineGone ? before.length - marks.length : lineEndBefore(joined, before.length);
	const closer = lineGone ? closing.slice(lead.length) + lead : closing;
	const closed = joined.slice(0, closerAt) + closer + joined.slice(closerAt);
	// Where what followed the range begins, past a closing line put before it.
	const followed = joined.length - follows;
	const resumes = followed + (closerAt <= followed ? closer.length : 0);
	// The tail's line: the one `before` ends on behind its markers, or the next where the tail
	// opens with a line ending.
	const lowerLine = joined.lastIndexOf('\n', before.length + opens - 1) + 1;
	const shifts = lineGone ? lowerLine >= closerAt : lowerLine > closerAt;
	const at = shifts ? lowerLine + closed.length - joined.length : lowerLine;
	return { closed, at, resumes };
}

/** The pair a removal across blocks leaves touching: the block above and the one below, the new
 *  bytes of each side the removal rewrote, and where an end leaf's rest that stays starts. */
function pairLeft(
	doc: RangeDoc,
	from: number,
	to: number,
	first: LaidBlock | undefined,
	held: boolean,
	{ lines }: LinesTaken,
	{ head, end, entered, joins }: Meeting,
	{ start, cut, emptied }: EndsLeft
) {
	const { source } = doc;
	// Where blocks go whole from the start, the sibling before the first of them (none where it led a
	// container, whose own neighbours touched before), else the start's own block.
	const upper =
		held && first ? siblingBefore(doc, first) : (head?.leaf ?? deepestAt(doc, from - 1));
	// Text after the range that takes a held block's place stands where that block stood.
	const place = held && joins && !lines ? first : undefined;
	const lower = lines
		? deepestAt(doc, source.length - lines.tail.length)
		: (place ?? end?.leaf ?? deepestAt(doc, to));
	// Where the tail takes a held block's place, or the range enters a block that stays, the end block
	// keeps only what follows the range, its emptied end line gone.
	const endRest =
		end && (joins || entered) && !lines ? nodeAt(doc, end.leaf.path).raw.slice(end.offset) : null;
	const rest = endRest !== null && emptied ? endRest.replace(/^\r?\n/, '') : endRest;
	const rewritten = {
		...(head && start && { upper: { block: head.leaf, raw: start.raw, kind: head.leaf.type } }),
		...(end && cut && { lower: { block: end.leaf, raw: cut.raw, kind: end.leaf.type } }),
		...(end && rest !== null && { lower: { block: place ?? end.leaf, raw: rest } })
	};
	// The end leaf's rest is the lower side of the pair where it takes a held block's place.
	const restLine = rest !== null && rest !== '' ? end?.leaf.from : undefined;
	return { upper, lower, rewritten, restLine };
}

/** A text block cut through its own write, the text `after` the offset or `before` it on its line,
 *  so a run it leaves open closes; a one-line fence's body alone. Null for a fence on lines. */
function lineSideRemoved(doc: RangeDoc, leaf: LaidBlock, at: number, side: 'after' | 'before') {
	const node = nodeAt(doc, leaf.path);
	const fence = doc.host.fence(node);
	if (fence && !fence.oneLine) return null;
	const text = fence ? { start: fence.body, end: fence.end } : getContentRange(node);
	const lineStart = Math.max(node.raw.lastIndexOf('\n', at - 1) + 1, text.start);
	const [cutFrom, cutTo] = side === 'after' ? [at, text.end] : [lineStart, at];
	// Nothing cut, or the whole text: the bytes alone, since a live write of a block's whole text
	// takes its markers too, which lie outside the range.
	if (cutFrom >= cutTo || (cutFrom <= text.start && cutTo >= text.end)) {
		const a = byteAt(doc, leaf, cutFrom);
		const b = Math.max(a, byteAt(doc, leaf, cutTo));
		const source = doc.source.slice(0, a) + doc.source.slice(b);
		const raw = node.raw.slice(0, cutFrom) + node.raw.slice(Math.max(cutFrom, cutTo));
		return { source, caret: a, end: contentEnd(doc, leaf) - (b - a), raw };
	}
	const write = doc.host.leaf.replace(doc.tree, leaf.path, cutFrom, cutTo, '', doc.mode);
	const written = landedWrite(doc, leaf, write, cutFrom, cutTo);
	const shift = written.source.length - doc.source.length;
	return { ...written, end: contentEnd(doc, leaf) + shift, raw: write.bytes };
}

/** `rest` with its first line's markers gone where no text follows them on it, with the line's
 *  ending where `ending`; as it was where text follows. */
function markerLineGone(doc: RangeDoc, rest: string, ending: boolean): string {
	const bare = rest.slice(doc.host.pastMarkers(rest, 0));
	const eol = /^\r?\n/.exec(bare)?.[0];
	if (eol === undefined) return bare === '' && !ending ? bare : rest;
	return ending ? bare.slice(eol.length) : bare;
}

/** Where the text of the line holding `at` starts, past the marker of each container on it. */
function textStartAt(doc: RangeDoc, at: number): number {
	let start = at;
	for (const container of containersHolding(doc, at)) {
		const line = lineOf(container, at);
		start = Math.max(start, line.own ? line.from : line.markerTo);
	}
	return start;
}

function siblingBefore(doc: RangeDoc, block: LaidBlock): LaidBlock | undefined {
	const index = block.path.at(-1)!;
	return index > 0 ? doc.layout.block([...block.path.slice(0, -1), index - 1]) : undefined;
}

/** Whether `block` has a line past the range's end line and the start sits in a container that
 *  doesn't hold it, so a join would carry that line into the container. */
function pulledIn(doc: RangeDoc, from: number, to: number, block: LaidBlock): boolean {
	const lineEnd = doc.source.indexOf('\n', to);
	if (lineEnd < 0 || lineEnd + 1 >= contentEnd(doc, block)) return false;
	return containersAt(doc, from, 'start').some((c) => c.from > block.from || c.to < block.to);
}

type LeafPoint = NonNullable<ReturnType<typeof leafAt>>;

/** The end block's text joined onto the start block's through the host's join, so the joined line
 *  takes the start block's write rule, keeps its syntax and drops the end block's. */
function joinedLeaves(doc: RangeDoc, from: number, to: number, head: LeafPoint, end: LeafPoint) {
	const { source } = doc;
	const write = doc.host.leaf.join(
		doc.tree,
		{ path: head.leaf.path, offset: head.offset },
		{ path: end.leaf.path, offset: end.offset },
		doc.mode
	);
	const raw = nodeAt(doc, head.leaf.path).raw;
	// Up to the block's last line ending, so the line after it keeps its own markers.
	const written = landedWrite(
		doc,
		head.leaf,
		write,
		head.offset,
		raw.length - ownTrailingLineEnding(raw).length
	);
	const shift = written.source.length - source.length;
	const leafEnd = head.leaf.to + shift;
	const joined = written.source.slice(0, leafEnd) + written.source.slice(end.leaf.to + shift);
	const upper = trimTrailingLineEnding(write.bytes) + ownTrailingLineEnding(raw);
	const parted = numberedApart(
		doc,
		joined,
		leafEnd,
		{
			from,
			to,
			upper: head.leaf,
			lower: deepestAt(doc, doc.host.pastMarkers(source, end.leaf.to)),
			rewritten: { upper: { block: head.leaf, raw: upper, kind: head.leaf.type } }
		},
		stoodApart(doc, from, to, head.leaf, undefined)
	);
	const closerAt = leafEnd - ownTrailingLineEnding(write.bytes).length;
	const closed = withClosers(doc, from, to, parted, closerAt);
	const { caret, openLines } = written;
	return { source: movedMarkers(doc, from, to, closed, end.leaf.to), caret, openLines };
}

/** `out` with each ordered list the removal shortened numbered on, then a blank line at `at` where
 *  the pair `join` leaves touching needs one, so the join question reads the numbers shown. */
function numberedApart(
	doc: RangeDoc,
	out: string,
	at: number,
	join: Join,
	placed: boolean
): string {
	return apartAt(doc, numberedOn(doc, join.from, join.to, out), at, join, placed);
}

/** Whether the range took a blank line right under `upper` or right over the line starting `lower`'s
 *  first byte: the pair the removal leaves touching then keeps one where flush it would read as one. */
function stoodApart(
	doc: RangeDoc,
	from: number,
	to: number,
	upper: LaidBlock | undefined,
	lower: number | undefined
): boolean {
	const { source } = doc;
	const taken = (line: number) =>
		line >= from &&
		lineEnd(source, line) < to &&
		lineRest(source, doc.host.pastMarkers(source, line)) === '';
	if (upper && taken(lineEnd(source, contentEnd(doc, upper)) + 1)) return true;
	if (lower === undefined) return false;
	const lineStart = source.lastIndexOf('\n', lower - 1) + 1;
	return lineStart > 0 && taken(source.lastIndexOf('\n', lineStart - 2) + 1);
}

/* -------------------------------------------------------------------------- */
/*                         Openings and closing lines                         */
/* -------------------------------------------------------------------------- */

/** `joined` with the closing lines the range starts inside and leaves put back at `at`. */
function withClosers(doc: RangeDoc, from: number, to: number, joined: string, at: number): string {
	const kept = closers(doc, from, to);
	return kept ? joined.slice(0, at) + kept + joined.slice(at) : joined;
}

/** The openings the range enters from outside, less the titles it runs past, with the blank lines
 *  before them so no closing line stands alone, and where the end's line starts; null for none. */
function enteredOpening(
	doc: RangeDoc,
	from: number,
	to: number
): { kept: string; endLine: number } | null {
	const entered = enteredBlocks(doc, from, to);
	if (entered.length === 0) return null;
	const end = leafAt(doc, to);
	const { source } = doc;
	// An end inside the opening's own syntax, before any text, keeps the bytes up to it.
	const textStart = end ? lineTextStart(doc, end.leaf, end.offset) : to;
	const endLine = source.lastIndexOf('\n', textStart - 1) + 1;
	const outer =
		containersAt(doc, entered[0].from, 'start').find((c) => c.from > from && c !== entered[0]) ??
		entered[0];
	// Whole lines, so each keeps the markers of the containers around it once.
	const lineStart = (at: number) => source.lastIndexOf('\n', at - 1) + 1;
	let kept = source.slice(
		Math.max(from, lineStart(outer.start)),
		Math.max(from, lineStart(outer.from))
	);
	let opened = from;
	for (const block of entered) {
		// What the range takes between two openings goes; each opening stays.
		const first = Math.max(opened, lineStart(block.from));
		opened = Math.max(first, Math.min(openingEnd(doc, block), endLine));
		// A title the range runs past is text it covers, so it goes and the row's marker stays.
		const title = titleRowOf(doc, block)?.text;
		const cleared = title && title.from >= first && title.to < opened;
		kept += cleared
			? source.slice(first, title.from) + source.slice(title.to, opened)
			: source.slice(first, opened);
	}
	return { kept, endLine };
}

/** The fenced blocks the range enters from outside, past their openings, and from a bare start
 *  (`startsBare`) every container it enters. */
function enteredBlocks(doc: RangeDoc, from: number, to: number): LaidBlock[] {
	const fence = findWithin(doc, from, to, (b) => {
		if (!b.text || b.from <= from || to <= b.from) return false;
		const node = nodeAt(doc, b.path);
		const fence = doc.host.fence(node);
		if (!fence) return false;
		if (fence.closer !== null) return to <= byteAt(doc, b, fence.closer);
		// With no closing line the body runs to the block's end, so only a range that leaves some of it
		// enters; a paragraph whose first line only looks like an opener holds text.
		const end = byteAt(doc, b, node.raw.replace(/\r?\n$/, '').length);
		return factsOf(doc, b).body === 'literal' && to < end;
	});
	const bare = startsBare(doc, from, to);
	// A list's opening is its first item's marker, which that item keeps.
	const opens = (c: LaidBlock) =>
		opensFenced(doc, c, to)
			? lastLine(c).from >= to
			: bare && to < contentEnd(doc, c) && factsOf(doc, c).lines !== 'items';
	return [
		...containersAt(doc, to, 'end').filter((c) => c.from > from && opens(c)),
		...(fence ? [fence] : [])
	];
}

/** Whether the range starts on a block with no text whose line goes whole, and leaves some of the
 *  end leaf's text: nothing at the start takes that rest, so it stays in its containers. */
function startsBare(doc: RangeDoc, from: number, to: number): boolean {
	const start = heldAt(doc, from, to);
	if (!start || (start.text && factsOf(doc, start).textPosition !== 'never')) return false;
	const end = leafAt(doc, to)?.leaf;
	if (lineHead(doc.source, from) !== '' || !end?.text) return false;
	return !isBlankText(doc.source.slice(to, end.text.to));
}

/** A container whose structure opens it, entered past that opening: a fenced container, or a table
 *  the range enters below its delimiter (one ending in its header takes the header's text). */
function opensFenced(doc: RangeDoc, c: LaidBlock, to: number): boolean {
	const { lines } = factsOf(doc, c);
	return lines === 'fenced' || (lines === 'rows' && to >= openingEnd(doc, c));
}

/** Where a fenced block's opening ends: a fence's at its body, a table's past its delimiter line, a
 *  container's past its opening lines and its title row. */
function openingEnd(doc: RangeDoc, block: LaidBlock): number {
	if (!block.container) {
		const body = doc.host.fence(nodeAt(doc, block.path))?.body;
		return body === undefined ? block.from : byteAt(doc, block, body);
	}
	if (factsOf(doc, block).lines === 'rows') return firstLine(block, (l) => l.own)?.to ?? block.from;
	let at = block.from;
	for (const line of block.linesIn!(block.from)) {
		if (!line.own) break;
		at = line.to;
	}
	return Math.max(at, titleRowOf(doc, block)?.to ?? at);
}

/** The closing lines the range starts inside and leaves, innermost first: a fence's on lines (a
 *  one-line closer stays in `lineSideRemoved`), then each fenced container's, after the joined text. */
function closers(doc: RangeDoc, from: number, to: number): string {
	let out = '';
	const start = leafAt(doc, from)?.leaf;
	const fence = start && !titleOwner(doc, start) && doc.host.fence(nodeAt(doc, start.path));
	if (start && fence && !fence.oneLine && fence.closer !== null && to > contentEnd(doc, start)) {
		const closer = byteAt(doc, start, fence.closer);
		// From the line ending before the closing line, so that line keeps its own ending.
		const before = doc.source.lastIndexOf('\n', closer - 1);
		const at = doc.source[before - 1] === '\r' ? before - 1 : before;
		// A range starting on or past the closing line leaves it standing.
		if (from >= byteAt(doc, start, fence.body) && from <= closer)
			out += doc.source.slice(at, contentEnd(doc, start));
	}
	for (const c of containersAt(doc, from, 'start').reverse()) {
		if (factsOf(doc, c).lines !== 'fenced' || c.from >= from) continue;
		const last = lastLine(c);
		// A range starting on or past the closing line leaves it standing, as the fence's does.
		if (!last.own || last.from >= to || from >= last.from) continue;
		const lineStart = doc.source.lastIndexOf('\n', last.from - 1) + 1;
		out += doc.ending + doc.source.slice(lineStart, last.to).replace(/\r?\n$/, '');
	}
	return out;
}

/** A first-line marker whose line the range took moves to the container's next line from `past`
 *  in `out`; a list item's goes instead (`structural-edits.md` § Structural operations). */
function movedMarkers(doc: RangeDoc, from: number, to: number, out: string, past: number): string {
	const end = leafAt(doc, to)?.leaf;
	if (!end) return out;
	const shift = out.length - doc.source.length;
	let result = out;
	for (const c of doc.layout.within(from, to)) {
		const moves = c.container && factsOf(doc, c).lines === 'first-line';
		if (!moves || c.from < from || c.from >= to || c.to <= to) continue;
		if (end.path.slice(0, c.path.length).join() !== c.path.join()) continue;
		const parent = parentOf(doc, c);
		if (parent && factsOf(doc, parent).lines === 'items') continue;
		const first = firstBodyLine(c)!;
		let next: LaidLine | undefined;
		for (const line of c.linesIn!(past)) {
			if (line.from < past || isBlankText(lineRest(doc.source, line.markerTo))) continue;
			next = line;
			break;
		}
		if (!next || next === lineOf(c, to)) continue;
		const marker = doc.source.slice(first.from, first.markerTo);
		const at = next.from + shift + (result.length - out.length);
		result = result.slice(0, at) + marker + result.slice(at + next.markerTo - next.from);
	}
	return result;
}
