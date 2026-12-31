/**
 * A paste at a caret, or over a range inside one text block's text: the clipboard read with the
 * host, then landed by the rule its first block and the caret's block call for. A range goes as one
 * write of its block, which keeps its kind, its markers and its other lines; a block boundary the
 * paste puts in the block's text cuts it as a split does (`cutLeaf`). The caret lands after
 * everything pasted, its last line ending too.
 */

import {
	displayLines,
	isBlankText,
	oneLine,
	trimTrailingLineEnding,
	withLineEnding
} from '../core/lines';
import type { NodeView } from '../core/node-views';
import { metadataIfKind } from '../core/nodes';
import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';
import type { PasteHost } from './host';
import type { LaidBlock } from './layout';
import {
	closedByOwnLine,
	containersHolding,
	contentEnd,
	factsOf,
	findWithin,
	isCell,
	joinsName,
	lastLine,
	leafAt,
	leafHolding,
	nodeAt,
	parentOf,
	pointedBlock,
	readDoc,
	readLike,
	titleOwner,
	withLeafBytes,
	type RangeDoc,
	type Held
} from './document';
import { apartAt, deepestAt } from './apart';
import { emptiedRest, leftBy, takerOf } from './container-merge';
import {
	enteredAt,
	literalLines,
	intoBlankUnder,
	itemAround,
	itemHolding,
	joinsList,
	onEmptyLine,
	pasteApart,
	restApart,
	restUnder,
	splitAt,
	splitOut
} from './paste-split';
import { numberedAfterTaking } from './list-numbers';
import { continuation, itemMarker, markersOnly } from './markers';
import {
	blankedApart,
	byteAt,
	cutLeaf,
	lineTextStart,
	spliced,
	writeText,
	writtenText,
	type Cut,
	type Edit
} from './leaf-splice';
import { lineEnd, lineEndBefore, lineHead, lineRest, lineStart } from './lines';

/* -------------------------------------------------------------------------- */
/*                         A paste and what it brings                         */
/* -------------------------------------------------------------------------- */

/** What a paste brings: the clipboard's text, whether it goes in as plain text, what the caret
 *  holds, and the host's paste transforms, null for a gesture that runs none. */
export interface Pasted {
	text: string;
	plain: boolean;
	held: Held;
	transform: PasteHost['transformPaste'] | null;
	/** Set where the clipboard's last line ending was taken off to land as Enter: it was more than
	 *  one line, so it never reads as one line after text. */
	ended?: true;
	/** Set where it takes the place of a block held whole: the line under is that block's separator. */
	inPlace?: true;
	/** Set where a removal over a range made the place, whose rules spaced what it left. */
	overRange?: true;
}

/** The paste of `pasted` over `[from, to)`: a caret, or a range inside one text block's text. */
export function pasteAt(doc: RangeDoc, from: number, to: number, pasted: Pasted): Edit {
	const seen: { blocks?: RangeDoc } = {};
	const text = asPasted(doc, from, to, pasted.text);
	const once = { ...pasted, text, transform: ranOnce(pasted.transform) };
	const opened = bodyOpened(doc, from, to, once);
	if (opened) return opened;
	const led = leadEntered(doc, from, to, once);
	if (led) return led;
	const edit = entered(doc, from, to, once, seen) ?? landedAt(doc, from, to, once, seen);
	// One write of a block's text is text, whatever the clipboard read as, and so is one block of
	// text written on an empty line, as in an empty paragraph.
	if (!seen.blocks || edit.leaf) return edit;
	const tops = topsOf(seen.blocks);
	// The line is empty from the caret's block on, or past its markers where no block holds it.
	const start =
		leafHolding(doc, from, to)?.leaf.from ??
		doc.host.pastMarkers(doc.source, lineStart(doc.source, from));
	const filled =
		pasted.held.holds === 'text' &&
		isBlankText(lineRest(doc.source, start)) &&
		tops.length === 1 &&
		joinsAsText(seen.blocks, tops[0]);
	return { ...edit, blocks: filled ? 0 : tops.length };
}

/** The clipboard as the place `[from, to)` takes it: a trailing line of only spaces or tabs is a
 *  blank line, so a line ending, its spaces unwritten; literal text keeps every byte. */
export function asPasted(doc: RangeDoc, from: number, to: number, text: string): string {
	const held = leafHolding(doc, from, to);
	if (held && literalLines(doc, held.leaf)) return text;
	return text.replace(/(?:\r?\n[ \t]*)+$/, (tail) => tail.replace(/[ \t]/g, ''));
}

/** `transform` called at most once for a text, since a paste may land its clipboard twice. */
function ranOnce(transform: Pasted['transform']): Pasted['transform'] {
	if (!transform) return null;
	const done = new Map<string, string>();
	return (text, blocks) => {
		if (!done.has(text)) done.set(text, transform(text, blocks));
		return done.get(text)!;
	};
}

/** `read`'s top-level blocks, less the blank paragraphs between them. */
function topsOf(read: RangeDoc): LaidBlock[] {
	return [...read.layout.within(0, read.source.length)].filter(
		(b) =>
			b.path.length === 1 && !(joinsAsText(read, b) && isBlankText(read.source.slice(b.from, b.to)))
	);
}

const joinsAsText = (doc: RangeDoc, block: LaidBlock) => factsOf(doc, block).joins === 'text';

/** Whether `clip` is one line that reads as text alone, so no block of its own. */
function textLine(doc: RangeDoc, clip: string, plain: boolean): boolean {
	if (/\n/.test(clip)) return false;
	if (plain) return true;
	const read = readDoc(clip, doc.host, doc.mode);
	const tops = topsOf(read);
	return tops.length === 1 && joinsAsText(read, tops[0]);
}

/** The last block of `read`, a clipboard read as blocks. */
function lastTop(read: RangeDoc): LaidBlock | undefined {
	const index = read.tree.children.findLastIndex((b) => !isBlankText(b.raw));
	return index < 0 ? undefined : read.layout.block([index]);
}

/** The one block of `read`, a clipboard read as blocks, blank paragraphs aside; none for several. */
function soleTop(read: RangeDoc): LaidBlock | undefined {
	const tops = read.tree.children.flatMap((b, i) => (isBlankText(b.raw) ? [] : [i]));
	return tops.length === 1 ? read.layout.block([tops[0]]) : undefined;
}

/** The container around `at` that takes in `first`, a pasted block of `read`, and how many of the
 *  caret's containers it is out from the caret; null where none takes it in. */
function takenBy(doc: RangeDoc, at: number, read: RangeDoc, first: LaidBlock | undefined) {
	const taker = first ? takerOf(doc, at, read, first) : null;
	if (!taker) return null;
	const holding = containersHolding(doc, at);
	return { taker, levels: holding.length - holding.indexOf(taker) };
}

/** One line ending pasted as text, by a gesture that runs no transform. */
const LINE: Pasted = { text: '\n', plain: false, held: { holds: 'text' }, transform: null };

/** `edit`'s bytes and caret, without what it says of the block it wrote. */
const bytesOf = ({ source, caret }: Edit): Edit => ({ source, caret });

/** Bytes going in over `[from, to)` as written, each later line behind the markers there and
 *  `indent`. */
function insertBytes(
	doc: RangeDoc,
	from: number,
	to: number,
	text: string,
	indent = '',
	follows?: boolean
): Edit {
	const lines = spliced(doc, from, to, undefined, indent, follows)(text);
	return {
		source: doc.source.slice(0, from) + lines + doc.source.slice(to),
		caret: from + lines.length
	};
}

/** Plain text as `block` takes it: as written where its text is literal, escaped where it reads
 *  Markdown. */
const plainText = (doc: RangeDoc, block: LaidBlock, text: string) =>
	factsOf(doc, block).body === 'literal' ? text : doc.host.escaped(text);

/* -------------------------------------------------------------------------- */
/*                           Line endings as Enter                            */
/* -------------------------------------------------------------------------- */

/** In a list item a clipboard's leading line endings are Enter at the caret, one each, and the rest
 *  lands where Enter left it (rulings 34 and 79); null where the caret is in no item's own text. */
function leadEntered(doc: RangeDoc, from: number, to: number, pasted: Pasted): Edit | null {
	const lead = pasted.plain || from !== to ? null : /^(?:\r?\n)+/.exec(pasted.text);
	const rest = lead ? pasted.text.slice(lead[0].length) : '';
	if (!lead || isBlankText(rest) || pasted.held.holds !== 'text' || !itemHolding(doc, from, to))
		return null;
	let edit: Edit = { source: doc.source, caret: from };
	for (const _ of lead[0].match(/\n/g)!) edit = enteredAgain(doc, edit);
	const now = readLike(doc, edit.source);
	// Enter leaves the caret before a block's own syntax (a heading's `#`): the rest goes in at its text.
	const block = deepestAt(now, edit.caret);
	const at = block?.text && edit.caret < block.text.from ? block.text.from : edit.caret;
	return pasteAt(now, at, at, { ...pasted, text: rest });
}

/** A caret in an empty block that sits on its container's own line (an alert's marker line with
 *  no line under it) pastes on the body line a typed letter opens there; null anywhere else. */
function bodyOpened(doc: RangeDoc, from: number, to: number, pasted: Pasted): Edit | null {
	const leaf =
		from === to && pasted.held.holds === 'text' ? leafHolding(doc, from, to)?.leaf : null;
	const parent = leaf && parentOf(doc, leaf);
	const marked = parent && factsOf(doc, parent).lines === 'every-line';
	const ownEnd = parent ? doc.host.pastMarkers(doc.source, parent.from) : 0;
	// The caret's line is the one the container starts on, holding more than its marker (`[!NOTE]`).
	const first = !!parent && lineStart(doc.source, from) <= parent.from;
	const titled = marked && first && !isBlankText(doc.source.slice(ownEnd, from));
	if (!titled || !isBlankText(nodeAt(doc, leaf!.path).raw)) return null;
	// The body line takes the markers of the containers outside, then the container's own, bare.
	const outside = continuation(doc, from, (c) => c !== parent);
	const own = doc.source.slice(parent.from, ownEnd).trimEnd();
	const end = lineEndBefore(doc.source, from);
	const body = doc.ending + outside + own;
	const source = doc.source.slice(0, end) + body + doc.source.slice(end);
	const at = end + body.length;
	return pasteAt(readLike(doc, source), at, at, pasted);
}

/** The clipboard's last line endings, each as Enter where the one before left the caret; null where
 *  they land with the clipboard, a blank line among them a split (`landed`). */
function entered(
	doc: RangeDoc,
	from: number,
	to: number,
	pasted: Pasted,
	seen: { blocks?: RangeDoc }
): Edit | null {
	const endings = pasted.plain ? null : /(?:\r?\n)+$/.exec(pasted.text);
	if (!endings || pasted.held.holds !== 'text') return null;
	const text = pasted.text.slice(0, endings.index);
	const count = endings[0].match(/\n/g)!.length;
	const held = leafHolding(doc, from, to);
	// Literal text takes the ending as a line of its own text.
	if (held && literalLines(doc, held.leaf)) return null;
	const gone = held && isBlankText(text) ? headingGone(doc, held, count) : null;
	if (gone) return gone;
	// The transforms see the whole clipboard, as they would where the ending lands anywhere else.
	const { transform } = pasted;
	const lines = '\n'.repeat(count);
	const keeping = (kept: number): Pasted => {
		const tail = '\n'.repeat(kept);
		const whole = (clip: string) => {
			const all = clip.slice(0, clip.length - kept) + lines;
			const out = transform!(all, readDoc(all, doc.host, doc.mode).tree);
			return out.replace(new RegExp(`\\n{0,${count}}$`), '') + tail;
		};
		return { ...pasted, text: text + tail, transform: transform && whole };
	};
	// A link definition in an item is no literal text: the ending there is the item's Enter.
	const hostless = held && !factsOf(doc, held.leaf).holdsLines;
	const host = itemHolding(doc, from, to) ?? (hostless ? itemAround(doc, held) : null);
	const bare: Pasted = { ...keeping(0), ended: true };
	// In an item, endings after blank text are Enter from the first. Elsewhere only a pasted list ends
	// in a list of the document; a container the caret's took in ends inside it, where it is text's.
	const first =
		host && isBlankText(text)
			? enteredAgain(doc, landedAt(doc, from, to, bare, seen))
			: host || endsOnList(doc, from, text)
				? enteredInList(doc, from, to, bare, host, seen)
				: endsTakenIn(doc, from, text)
					? enteredInText(doc, from, to, bare, seen)
					: null;
	if (!first && count === 1) return null;
	let edit = first ?? landedAt(doc, from, to, keeping(1), seen);
	// Past an empty line the first ending opened, each later one goes as Enter does there.
	if (!first && !edit.entered && !onBlankLine(doc, edit)) return null;
	let enter = first !== null || !!edit.entered;
	for (let i = 1; i < count; i++) {
		const next = enteredAgain(doc, edit);
		enter ||= next !== edit;
		edit = next;
	}
	return enter ? { ...edit, entered: true } : edit;
}

/** Line endings alone over the whole text of a heading (a block keeping its type around joined text):
 *  Enter takes the heading away, its line left blank as an emptied paragraph's; null elsewhere. */
function headingGone(
	doc: RangeDoc,
	held: NonNullable<ReturnType<typeof leafHolding>>,
	count: number
): Edit | null {
	const { leaf, from, to } = held;
	const { text } = leaf;
	const own = !isCell(doc, leaf) && !titleOwner(doc, leaf);
	const whole =
		!!text && byteAt(doc, leaf, from) === text.from && byteAt(doc, leaf, to) === text.to;
	if (!own || !whole || factsOf(doc, leaf).joins !== 'text-keeping-type') return null;
	const head = lineHead(doc.source, leaf.from);
	// An item's line keeps its marker or indent, which make the line the item's; any other blank line
	// keeps its markers without their trailing spaces, as Enter leaves one.
	const inItem = itemAround(doc, held) !== null;
	const blank = (marks: string) => marks.trimEnd() || marks;
	const end = leaf.from - head.length + (inItem ? head : blank(head)).length;
	// In an item each ending is Enter; elsewhere the first opens the line under the blank one.
	const under = inItem ? '' : doc.ending + blank(continuation(doc, leaf.from));
	const source = doc.source.slice(0, end) + under + doc.source.slice(contentEnd(doc, leaf));
	let edit = blankedApart(doc, leaf, { source, caret: end + under.length });
	for (let i = inItem ? 0 : 1; i < count; i++) edit = enteredAgain(doc, edit);
	return { ...edit, entered: true };
}

/** The first of the clipboard's last line endings as Enter where what was pasted ends in a list
 *  holding the caret's item or an item of the document's; null where it opens no item. */
function enteredInList(
	doc: RangeDoc,
	from: number,
	to: number,
	rest: Pasted,
	host: ReturnType<typeof itemHolding>,
	seen: { blocks?: RangeDoc }
): Edit | null {
	const bare = landedAt(doc, from, to, rest, seen);
	const path = host?.item.path;
	const node = path && nodeAt(doc, path);
	// An empty host gives way to what was pasted: the item the ending opens takes its marker.
	const empty = node && (node.children ?? []).every((c) => isBlankText(c.raw));
	const kind = path && {
		node: node!,
		marker: empty ? itemMarker(doc, host!.item) : doc.host.itemAfter(doc.tree, path),
		depth: path.length
	};
	const after = readLike(doc, bare.source);
	// A byte the paste left as it was, before or after what it changed, is the document's own, read
	// off the bytes alone: no range bounds what changed.
	const { head, endNow } = changedBy(doc, Infinity, 0, bare);
	const own = (byte: number) => byte < head || byte >= endNow;
	return enteredAt(after, bare.caret, kind, own);
}

/** The first of the clipboard's last line endings as a line ending pasted where the paste without it
 *  left the caret, inside the container that took it in. */
function enteredInText(
	doc: RangeDoc,
	from: number,
	to: number,
	rest: Pasted,
	seen: { blocks?: RangeDoc }
): Edit {
	const bare = landedAt(doc, from, to, rest, seen);
	const after = readLike(doc, bare.source);
	// Where the paste set the text after the caret on a line of its own, that line break is the
	// clipboard's own, as mid-text anywhere outside a list, and the caret goes to that text.
	const movedUnder =
		!isBlankText(lineRest(doc.source, to)) && lineRest(bare.source, bare.caret) === '';
	if (movedUnder) return { source: bare.source, caret: underCaret(doc, bare) };
	return bytesOf(pasteAt(after, bare.caret, bare.caret, LINE));
}

/** Whether `text` is one container a container at `at` takes in, ending inside it: a blank line
 *  after it is a line that leaves it. */
function endsTakenIn(doc: RangeDoc, at: number, text: string): boolean {
	const read = readDoc(text, doc.host, doc.mode);
	const first = soleTop(read);
	if (!first || text.slice(contentEnd(read, first)).includes('\n')) return false;
	return takerOf(doc, at, read, first) !== null;
}

/** `edit` with Enter where it left the caret, a block out of its container as Enter's own code takes
 *  it (`RangeHost.enterOut`); on an empty line Enter would only stack another on, nothing (§ 5.6). */
function enteredAgain(doc: RangeDoc, edit: Edit): Edit {
	const now = readLike(doc, edit.source);
	const item = itemHolding(now, edit.caret, edit.caret)?.item;
	const leaf = leafHolding(now, edit.caret, edit.caret)?.leaf;
	const out = (item ?? leaf) && doc.host.enterOut(now.tree, (item ?? leaf)!.path);
	if (out) return out;
	const next = item && enteredAt(now, edit.caret, undefined, () => true);
	if (next) return next;
	if (onBlankLine(doc, edit)) return edit;
	return bytesOf(pasteAt(now, edit.caret, edit.caret, LINE));
}

/** Whether the last block the clipboard lands as at `at` is a list. */
function endsOnList(doc: RangeDoc, at: number, text: string): boolean {
	const last = landingBlocks(doc, at, readDoc(text, doc.host, doc.mode)).at(-1);
	return !!last && doc.host.facts(last.kind).lines === 'items';
}

/** Whether `edit` left the caret on a line with nothing past its markers. */
function onBlankLine(doc: RangeDoc, { source, caret }: Edit): boolean {
	return isBlankText(lineRest(source, doc.host.pastMarkers(source, lineStart(source, caret))));
}

/** Where the text of the line under `edit`'s caret starts, past its markers. */
const underCaret = (doc: RangeDoc, { source, caret }: Edit) =>
	doc.host.pastMarkers(source, lineEnd(source, caret) + 1);

/** `edit`, where the line break it wrote left the caret on a blank line over more of the block's
 *  text: the caret goes to that text, where Enter leaves it. */
function splitAbove(doc: RangeDoc, edit: Edit): Edit {
	if (!onBlankLine(doc, edit)) return edit;
	return { ...edit, caret: underCaret(doc, edit), entered: true };
}

/* -------------------------------------------------------------------------- */
/*                           Landing the clipboard                            */
/* -------------------------------------------------------------------------- */

/** `pasteAt`, noting in `seen` the clipboard as blocks where the landing read it so; then each list
 *  it joined spells its items one way, and each container around it writes its own lines for them. */
function landedAt(
	doc: RangeDoc,
	from: number,
	to: number,
	pasted: Pasted,
	seen: { blocks?: RangeDoc }
): Edit {
	const landing = bytesLanded(doc, from, to, pasted, seen);
	return fencesGrown(doc, from, to, glyphsTaken(doc, from, to, landing, seen.blocks));
}

/** The paste's bytes as they land, before any container around them writes its own lines. */
function bytesLanded(
	doc: RangeDoc,
	from: number,
	to: number,
	pasted: Pasted,
	seen: { blocks?: RangeDoc }
): Edit {
	const { plain, held } = pasted;
	// Every container around the place writes its body by its own rule, pasted lines included.
	const around =
		held.holds === 'text' ? leafHolding(doc, from, to)?.leaf.path.slice(0, -1) : held.parent;
	const text = pasted.text.replace(/\r\n?/g, '\n');
	const lf = around?.length ? doc.host.inBodies(doc.tree, around, text) : text;
	// Nothing pasted at a caret changes nothing: a place between blocks would write its markers.
	if (lf === '' && from === to) return { source: doc.source, caret: from };
	// Where the clipboard lands as blocks it is read once, after the transforms: a landing as text
	// (a title, a cell, literal text, plain text, one line after text) never asks.
	let read: RangeDoc | undefined;
	const blocks = () => (seen.blocks = read ??= transformed(doc, lf, pasted.transform));
	const off = () => (plain ? doc.host.escaped(lf) : blocks().source);
	const edges = !pasted.overRange;
	const apart = held.holds === 'text' ? null : pasteApart(doc, from, off, held.parent, true, edges);
	if (apart) return apart;
	const leaf = leafHolding(doc, from, to)?.leaf;
	// A block whose lines are no body (a link definition) holds no pasted line: lines with text land
	// as blocks of their own under it, as at a caret on its syntax; endings alone are its own.
	const lined = !plain && !isBlankText(lf) && (pasted.ended || lf.includes('\n'));
	if (lined && leaf && !factsOf(doc, leaf).holdsLines) {
		if (from === to) return underBlock(doc, leaf, to, () => blocks().source, lf.endsWith('\n'));
		// A range in it goes first, as the block's own write.
		const bare = doc.source.slice(0, from) + doc.source.slice(to);
		return bytesLanded(readLike(doc, bare), from, from, pasted, seen);
	}
	const written = landed(doc, from, to, lf, plain, blocks, pasted.ended === true);
	if (!leaf) return written;
	const own = nodeAt(doc, leaf.path).raw;
	const empty = /^\r?\n?$/.test(own);
	const landing = empty ? markerSpaced(doc, leaf, written) : written;
	const lower = doc.layout.block([...leaf.path.slice(0, -1), leaf.path.at(-1)! + 1]);
	const flush =
		lower && lower.from <= doc.host.pastMarkers(doc.source, leaf.to) ? lower : undefined;
	const last = read && !plain && flush ? landingBlocks(doc, flush.from, read).at(-1) : undefined;
	const joinsBelow = joinsList(doc, flush, last);
	const joined = joinsBelow ? joinedBelow(doc, flush!, landing) : landing;
	// What lands on an empty line stays apart from the block under it, where the two would read as one.
	const setApart = (edit: Edit): Edit => {
		const raw = flush ? lastPasted(doc, leaf, read?.source ?? lf, plain) : null;
		if (!lower || raw === null) return edit;
		const below = leaf.to + edit.source.length - doc.source.length;
		const join = { from, to, upper: leaf, lower, rewritten: { upper: { block: leaf, raw } } };
		return { source: apartAt(doc, edit.source, below, join, true), caret: edit.caret };
	};
	if (!empty) {
		const opened = blocksOpened(doc, leaf, to, lf, read, joined);
		// Over code a line of only spaces is an empty line too, which a reload would read the code into,
		// unless the spaces indent the text into the code itself.
		const code = flush && factsOf(doc, flush);
		const overCode = isBlankText(own) && !!code && code.body === 'literal' && code.holdsLines;
		return overCode && opened === joined && !readsAsCode(doc, opened) ? setApart(opened) : opened;
	}
	if (titleOwner(doc, leaf) || factsOf(doc, leaf).joins !== 'text') return landing;
	const edit = read && !plain ? joinedAbove(doc, leaf, joined, read) : landing;
	const below = leaf.to + edit.source.length - doc.source.length;
	// The empty line was the separator of the block under it, which gets one back unless it joins
	// the pasted items, an open fence takes it in, or it stands under its item's first line.
	const kept = flush && !pasted.inPlace && !joinsBelow && !underItemText(doc, leaf, flush);
	if (!kept || (read && endsOpen(read))) return setApart(edit);
	// Over an empty row the empty line a last line ending opens after text is a row of its own;
	// over any other block it stands for the separator.
	const opens = isBlankText(nodeAt(doc, flush.path).raw) && (plain || !read || endsOnText(read));
	return separatorKept(doc, leaf, edit, below, opens);
}

/** `clip` read as blocks, after the host's paste transforms where the gesture runs them. */
function transformed(doc: RangeDoc, clip: string, transform: Pasted['transform']): RangeDoc {
	const raw = readDoc(clip, doc.host, doc.mode);
	const text = transform ? transform(clip, raw.tree) : clip;
	return text === clip ? raw : readDoc(text, doc.host, doc.mode);
}

/** The blocks the clipboard `read` lands as at `at`, blank paragraphs aside: its own, or where it is
 *  one quote-like container the caret's takes in, the blocks that container holds. */
function landingBlocks(doc: RangeDoc, at: number, read: RangeDoc): NodeView[] {
	const tops = read.tree.children.filter((b) => !isBlankText(b.raw));
	const taken = takenBy(doc, at, read, soleTop(read));
	if (!taken || factsOf(doc, taken.taker).lines === 'items') return tops;
	let node: NodeView | undefined = tops[0];
	for (let i = 1; i < taken.levels && node; i++)
		node = node.children?.find((b) => !isBlankText(b.raw));
	return (node?.children ?? []).filter((b) => !isBlankText(b.raw));
}

/** Whether the clipboard `read` ends on text, which a last line ending goes after as a line break. */
function endsOnText(read: RangeDoc): boolean {
	const last = lastTop(read);
	return !last || factsOf(read, last).joins === 'text';
}

/** Whether the clipboard `read` ends on a fence nothing closes, whose body takes what follows. */
function endsOpen(read: RangeDoc): boolean {
	const last = lastTop(read);
	const node = last && nodeAt(read, last.path);
	const raw = node?.raw.replace(/\n?$/, '\n');
	return !!node && read.host.fence({ ...node, raw: raw! })?.closer === null;
}

/** Whether the text before `edit`'s caret reads as literal text in the document `edit` leaves. */
function readsAsCode(doc: RangeDoc, edit: Edit): boolean {
	const after = readDoc(edit.source, doc.host, doc.mode);
	const at = leafAt(after, edit.caret);
	return !!at && factsOf(after, at.leaf).body === 'literal';
}

/** The clipboard as blocks of their own under `leaf`, the block at `at`, set apart from it; `ended`:
 *  its last line ending opens the line under them, the caret's, as at a text's end. */
function underBlock(
	doc: RangeDoc,
	leaf: LaidBlock,
	at: number,
	read: () => string,
	ended: boolean
): Edit {
	const parent = leaf.path.slice(0, -1);
	const below = doc.layout.block([...parent, leaf.path.at(-1)! + 1]);
	const edit = pasteApart(doc, below?.from ?? leaf.to, read, parent, true, true)!;
	if (!ended || onBlankLine(doc, edit)) return edit;
	// The last child's line stays in its container; elsewhere the blank line under is the line.
	if (!below) return containerLineUnder(doc, at, edit);
	const line = underCaret(doc, edit);
	return isBlankText(lineRest(edit.source, line)) ? { ...edit, caret: line } : edit;
}

/** `edit`, blocks pasted with a last line ending at the end of a contained block's text: where the
 *  last of them takes text, the line the ending opens is the container's, as text's is. */
function blocksOpened(
	doc: RangeDoc,
	leaf: LaidBlock,
	to: number,
	clip: string,
	read: RangeDoc | undefined,
	edit: Edit
): Edit {
	if (!read || leaf.path.length < 2 || !clip.endsWith('\n') || !onBlankLine(doc, edit)) return edit;
	const last = lastTop(read);
	const joins = last && factsOf(read, last).joins;
	// One paragraph landed as text, whose ending opened its line already; a last line with no text
	// (a closing line, a code block) takes none.
	if (!joins || joins === 'never' || (soleTop(read) && joins === 'text')) return edit;
	return endsWithoutText(read, last!) ? edit : containerLineUnder(doc, to, edit);
}

/** `edit`, whose last line ending opened the caret's line at a container's last block, with the
 *  container's own empty line under it for the caret; the top level keeps § 5.6's bytes. */
function containerLineUnder(doc: RangeDoc, at: number, edit: Edit): Edit {
	const leaf = leafHolding(doc, at, at)?.leaf;
	const parent = leaf && parentOf(doc, leaf);
	// In a list item the ending is Enter's next item (`entered`); under a block with a sibling below,
	// the line under the caret's is the container's already.
	if (!parent || itemHolding(doc, at, at)) return edit;
	if (doc.layout.block([...parent.path, leaf!.path.at(-1)! + 1])) return edit;
	const marks = continuation(doc, at);
	// A container that marks its lines with an indent alone keeps it on an empty one.
	const empty = marks.trimEnd() || marks;
	const under = ({ source, caret }: Edit, move: boolean): Edit => {
		const end = lineEndBefore(source, caret);
		const line = doc.ending + empty;
		const out = source.slice(0, end) + line + source.slice(end);
		return { source: out, caret: move ? end + line.length : caret };
	};
	const opened = under(edit, true);
	// A closing line keeps a blank line of its own over it, as Enter leaves one.
	if (!closedByOwnLine(doc, parent)) return opened;
	const below = lineEnd(opened.source, opened.caret) + 1;
	return lineRest(opened.source, below) === empty ? opened : under(opened, false);
}

/* -------------------------------------------------------------------------- */
/*                      A paste into an empty paragraph                       */
/* -------------------------------------------------------------------------- */

/** `edit`, a block's own write into `leaf`: where `leaf` was an empty paragraph, the blank line
 *  its line was to the block flush under it comes back, as after a paste that fills it. */
export function filledApart(doc: RangeDoc, leaf: LaidBlock, edit: Edit): Edit {
	const lower = doc.layout.block([...leaf.path.slice(0, -1), leaf.path.at(-1)! + 1]);
	const flush = lower && lower.from <= doc.host.pastMarkers(doc.source, leaf.to);
	const empty = isBlankText(nodeAt(doc, leaf.path).raw);
	if (!empty || !flush || underItemText(doc, leaf, lower)) return edit;
	const below = leaf.to + edit.source.length - doc.source.length;
	return separatorKept(doc, leaf, edit, below, false);
}

/** Whether `lower`, no empty row, stands under the first line of a list item, `leaf`: a blank line
 *  between the two would turn the list loose. */
function underItemText(doc: RangeDoc, leaf: LaidBlock, lower: LaidBlock): boolean {
	const item = leaf.path.at(-1) === 0 ? parentOf(doc, leaf) : undefined;
	const list = item && parentOf(doc, item);
	if (!list || factsOf(doc, list).lines !== 'items') return false;
	return !isBlankText(nodeAt(doc, lower.path).raw);
}

/** `edit`, a paste into the empty paragraph `leaf`: a bare marker in front of text it put on the
 *  line takes the space a line with text writes after it, as a typed letter there does. */
function markerSpaced(doc: RangeDoc, leaf: LaidBlock, edit: Edit): Edit {
	const head = lineHead(doc.source, leaf.from);
	const spelled = continuation(doc, leaf.from);
	const bare = spelled !== head && spelled.trimEnd() === head;
	if (!bare || isBlankText(lineRest(edit.source, leaf.from))) return edit;
	const grown = spelled.length - head.length;
	const source = edit.source.slice(0, leaf.from) + ' '.repeat(grown) + edit.source.slice(leaf.from);
	return { source, caret: edit.caret < leaf.from ? edit.caret : edit.caret + grown };
}

/** `edit` with the blank line `leaf`, the empty paragraph a paste filled, was to the block whose
 *  line starts at `below` (`syntax-tree.md`); `opens`: the caret's empty line is a row of its own. */
function separatorKept(doc: RangeDoc, leaf: LaidBlock, edit: Edit, below: number, opens: boolean) {
	if (isBlankText(lineRest(edit.source, leaf.from))) return edit;
	// A blank line the paste left over the block parts them already; the filled line itself is none,
	// though it reads as markers alone (a `>` with no text).
	const above = edit.source.lastIndexOf('\n', below - 2) + 1;
	const opened = opens && edit.caret >= above && edit.caret < below;
	const blank = above > leaf.from && markersOnly(doc, lineHead(edit.source, below - 1), 0);
	if (!opened && blank) return edit;
	const marks = continuation(doc, leaf.from);
	const line = (marks.trimEnd() || marks) + doc.ending;
	const source = edit.source.slice(0, below) + line + edit.source.slice(below);
	return { source, caret: edit.caret < below ? edit.caret : edit.caret + line.length };
}

/** `edit` with the list a paste ends on joined, as items, to `lower`, a list of its own type flush
 *  under the caret's line: the empty line between the two goes. */
function joinedBelow(doc: RangeDoc, lower: LaidBlock, edit: Edit): Edit {
	const { source } = edit;
	const line = lineStart(doc.source, lower.from) + source.length - doc.source.length;
	const above = source.lastIndexOf('\n', line - 2) + 1;
	if (!isBlankText(source.slice(doc.host.pastMarkers(source, above), line))) return edit;
	const caret = edit.caret >= line ? edit.caret - (line - above) : edit.caret;
	return { source: source.slice(0, above) + source.slice(line), caret };
}

/** `edit`, a paste into the empty paragraph `leaf`, with the list `pasted` opens with joined to a
 *  list of its own type over it: the blank line between the two goes. */
function joinedAbove(doc: RangeDoc, leaf: LaidBlock, edit: Edit, pasted: RangeDoc): Edit {
	const first = landingBlocks(doc, leaf.from, pasted)[0];
	const upper = doc.layout.block([...leaf.path.slice(0, -1), leaf.path.at(-1)! - 1]);
	// A paste that joined no list is the landing as it stood, the block it names with it.
	if (!upper || !joinsList(doc, upper, first)) return edit;
	const gap = lineStart(doc.source, leaf.from) - upper.to;
	const { source, caret } = edit;
	return { source: source.slice(0, upper.to) + source.slice(upper.to + gap), caret: caret - gap };
}

/** The last block a paste into the empty paragraph `leaf` writes, as its own bytes. */
function lastPasted(doc: RangeDoc, leaf: LaidBlock, clip: string, plain: boolean): string | null {
	const ended = (raw: string) => withLineEnding(raw.replace(/\n?$/, '\n'), doc.ending);
	if (plain) return ended(plainText(doc, leaf, clip));
	const read = readDoc(clip, doc.host, doc.mode);
	const top = lastTop(read);
	const last = top && nodeAt(read, top.path);
	const taken = takenBy(doc, leaf.from, read, soleTop(read));
	if (!taken) return last && !last.children?.length ? ended(last.raw) : null;
	// A container the caret's containers take in leaves its last block one of theirs.
	const inner = lastWithin(last, taken.levels);
	return inner ? ended(inner.raw) : null;
}

/** The last block `depth` levels into `node`, blank paragraphs aside. */
function lastWithin(node: NodeView | undefined, depth: number): NodeView | undefined {
	for (let i = 0; i < depth && node; i++)
		node = node.children?.findLast((b) => !isBlankText(b.raw));
	return node;
}

/* -------------------------------------------------------------------------- */
/*                     Lists and fences around the paste                      */
/* -------------------------------------------------------------------------- */

/** Where a paste over `[from, to)` of `doc` that left `edit` changed bytes: from `head`, to `end` in
 *  the bytes before it and `endNow` in the bytes after; it can reach past the range it landed over. */
function changedBy(doc: RangeDoc, from: number, to: number, edit: Edit) {
	const shorter = Math.min(doc.source.length, edit.source.length);
	const head = Math.min(from, sharedPrefixLength(doc.source, edit.source, shorter));
	const tail = sharedSuffixLength(doc.source, edit.source, shorter - head);
	const end = Math.max(to, doc.source.length - tail);
	return { head, end, endNow: end + edit.source.length - doc.source.length };
}

/** `edit`, a paste over `[from, to)` of `doc` reading the clipboard as `pasted`, each item it wrote
 *  into a list of the document's spelled with that list's glyph, which names no type (§ 5.4 rule 5). */
function glyphsTaken(doc: RangeDoc, from: number, to: number, edit: Edit, pasted?: RangeDoc): Edit {
	const listed = (read: RangeDoc) => (b: LaidBlock) => factsOf(read, b).lines === 'items';
	const glyphs = (read: RangeDoc, lists: LaidBlock[]) =>
		lists.flatMap((list) => {
			const first = read.layout.block([...list.path, 0]);
			return (first && glyphOf(read.source, first)) || [];
		});
	const tops = pasted ? pasted.tree.children.map((_, i) => pasted.layout.block([i])!) : [];
	const brought = pasted ? glyphs(pasted, tops.filter(listed(pasted))) : [];
	// Only a list of the pasted one's type within a line or two of the place can take it in.
	const { source: was } = doc;
	const up = (at: number) => Math.max(0, was.lastIndexOf('\n', at - 1));
	const near = [...doc.layout.within(up(up(up(from))), lineEnd(was, lineEnd(was, to) + 1))];
	const differs = glyphs(doc, near.filter(listed(doc))).some((own) =>
		brought.some((glyph) => glyph.ordered === own.ordered && glyph.char !== own.char)
	);
	if (!differs) return edit;
	const { head, endNow } = changedBy(doc, from, to, edit);
	const now = readDoc(edit.source, doc.host, doc.mode);
	const { source } = edit;
	const swaps = new Map<number, string>();
	for (const list of [...now.layout.within(head, endNow)].filter(listed(now))) {
		const items = nodeAt(now, list.path).children!.map((_, i) =>
			now.layout.block([...list.path, i])!
		);
		const written = (item: LaidBlock) => item.from >= head && item.from < endNow;
		const own =
			items.findLast((item) => !written(item) && item.from < head) ??
			items.find((item) => !written(item));
		const want = own && glyphOf(source, own);
		for (const item of want ? items.filter(written) : []) {
			const glyph = glyphOf(source, item);
			if (glyph && glyph.ordered === want!.ordered) swaps.set(glyph.at, want!.char);
		}
	}
	if (swaps.size === 0) return edit;
	let out = source;
	for (const [at, char] of swaps) out = out.slice(0, at) + char + out.slice(at + 1);
	return { ...edit, source: out, leaf: undefined };
}

/** The glyph an item's marker writes: its bullet character, or the delimiter after its number. */
function glyphOf(source: string, item: LaidBlock) {
	const line = item.lineAt!(item.from);
	const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])/.exec(source.slice(line.from, line.markerTo));
	if (!marker) return null;
	const at = line.from + marker[0].length - 1;
	return { at, char: source[at], ordered: /\d/.test(marker[0]) };
}

/** `edit`, a paste over `[from, to)` of `doc`, with each fenced container around it writing its own
 *  lines for what it holds (`RangeHost.rewritten`): a `:::` fence grows past a closing line in it. */
function fencesGrown(doc: RangeDoc, from: number, to: number, edit: Edit): Edit {
	const { head, end } = changedBy(doc, from, to, edit);
	// A fence its own line never closed has no closing line for the body to grow past.
	const around = (c: LaidBlock) =>
		c.from < head && end <= lastLine(c).from && closedByOwnLine(doc, c);
	let out = edit;
	// Innermost first, so an outer fence counts the lines an inner one grew.
	for (const c of containersHolding(doc, head).filter(around).reverse()) {
		const raw = ownBytes(doc, c, out.source, c.to + out.source.length - doc.source.length);
		const written = raw === null ? raw : doc.host.rewritten(doc.tree, c.path, raw);
		const lines = written === null ? out : linesWritten(out, c.from, raw!, written);
		// A write of one block the landing named would leave other bytes.
		if (lines !== out) out = { ...lines, leaf: undefined };
	}
	return out;
}

/** The bytes of the container `c` of `doc` in `source`, up to `to`, as the container holds them: the
 *  markers of the containers around it off each line after its first; null where a line has none. */
function ownBytes(doc: RangeDoc, c: LaidBlock, source: string, to: number): string | null {
	const outer = continuation(doc, c.from, (x) => x.path.length < c.path.length);
	const lines = displayLines(source.slice(c.from, to)).map(({ text, ending }, i) => {
		if (i === 0 || text.startsWith(outer)) return text.slice(i === 0 ? 0 : outer.length) + ending;
		return text === '' || text === outer.trimEnd() ? ending : null;
	});
	return lines.includes(null) ? null : lines.join('');
}

/** `edit` with each line of the block whose bytes start at `start` and are `raw` written as the same
 *  line of `written`, behind the markers it stands behind; unchanged where the line counts differ. */
function linesWritten(edit: Edit, start: number, raw: string, written: string): Edit {
	const [was, is] = [displayLines(raw), displayLines(written)];
	if (was.length !== is.length) return edit;
	const { source } = edit;
	const parts: string[] = [];
	let read = 0;
	let { caret } = edit;
	for (const [i, line] of was.entries()) {
		const end = start + lineRest(source, start).length;
		const from = end - line.text.length;
		if (source.slice(from, end) !== line.text) return edit;
		if (line.text !== is[i].text) {
			parts.push(source.slice(read, from), is[i].text);
			read = end;
			if (caret > from) caret += is[i].text.length - line.text.length;
		}
		start = lineEnd(source, end) + 1;
	}
	if (read === 0) return edit;
	parts.push(source.slice(read));
	return { ...edit, source: parts.join(''), caret };
}

/* -------------------------------------------------------------------------- */
/*                        A paste in one block's text                         */
/* -------------------------------------------------------------------------- */

/** The paste of `lf`, clipboard text with LF line endings, over `[from, to)`; `blocks` reads it as
 *  the blocks it lands as. */
function landed(
	doc: RangeDoc,
	from: number,
	to: number,
	lf: string,
	plain: boolean,
	blocks: () => RangeDoc,
	endingOff: boolean
): Edit {
	const visibleAfter = lineRest(doc.source, to) !== '';
	// Plain text goes in as lines of the block at the caret: with nothing after the caret, its last
	// line ending would only add an empty line to that block.
	const clip = plain && !visibleAfter ? lf.replace(/\n$/, '') : lf;
	const target = leafHolding(doc, from, to);
	if (!target) return landedOffText(doc, from, to, clip, plain, blocks);
	const { leaf } = target;
	const titled = titleOwner(doc, leaf);
	if (titled) return intoTitle(doc, titled, leaf, from, to, clip, plain);
	const escaped = () => plainText(doc, leaf, clip);
	// A cell holds one line, so its own write takes the text whatever it would read as alone.
	if (isCell(doc, leaf)) return writtenOver(doc, target, oneLine(plain ? escaped() : clip).text);
	// Literal text takes the paste as written, plain or not; a line that could close its fence goes
	// through the block's write rule, which grows the fence past it.
	if (factsOf(doc, leaf).body === 'literal') return landedInLiteral(doc, target, from, to, clip);
	// Plain text never converts: it goes in escaped where the block reads Markdown.
	if (plain) return landedAsText(doc, target, from, to, escaped());
	return landedAsBlocks(doc, target, from, to, clip, blocks, endingOff);
}

/** The text block a paste lands in, and the part of its bytes, `[from, to)`, the paste goes over. */
type LeafTarget = NonNullable<ReturnType<typeof leafHolding>>;

/** `text` written over the target's part of its block, as the block's own write puts it there. */
const writtenOver = (doc: RangeDoc, { leaf, from, to }: LeafTarget, text: string): Edit =>
	writeText(doc, leaf, from, to, text);

/** The target's block cut at its part, `before` and `after` joined on its halves; every landing
 *  that sets a block boundary in the block's text asks for the cut once. */
const targetCut = (
	doc: RangeDoc,
	{ leaf, from, to }: LeafTarget,
	before: string,
	after: string,
	lead = ''
) => cutLeaf(doc, leaf, from, to, { before, after, lead });

/** Byte `at` of `leaf` where the block's cut takes it: its text start where only hidden opening
 *  runs stand before `at`. */
function textCutByte(doc: RangeDoc, leaf: LaidBlock, at: number): number {
	const point = doc.layout.pointAt(at);
	if (!point || point.path.join() !== leaf.path.join()) return at;
	const offset = doc.host.leaf.textCut(doc.tree, leaf.path, point.offset, doc.mode);
	return doc.layout.byteOf(leaf.path, offset) ?? at;
}

/** `mid` set between the halves of `cut`, a paste over `[from, to)`, each later line behind the
 *  markers there; the caret after it, where the text joined to the second half ends. */
function betweenHalves(
	doc: RangeDoc,
	from: number,
	to: number,
	cut: Cut,
	mid: string,
	keep?: (c: LaidBlock) => boolean
): Edit {
	const body = spliced(doc, from, to, keep, '', cut.follows)(mid);
	return { source: cut.head + body + cut.rest, caret: cut.head.length + body.length + cut.caret };
}

/** `written`, the target block's write of a text, with that text's last line ending after it. */
function brokenAfter(doc: RangeDoc, target: LeafTarget, written: Edit, text: string): Edit {
	const own = written.leaf;
	if (!own) return writtenOver(doc, target, text);
	const { leaf } = target;
	const moved = withLeafBytes(doc.tree, leaf.path, own.raw);
	const line = doc.host.leaf.broken(moved, leaf.path, own.caret, doc.mode);
	return writtenText(doc, leaf, line, target.from, target.to);
}

/** The block's text after byte `to` on its line, and whether structure stands past its text there
 *  (a heading's closing run): such a block holds one line. */
function lineAfterCut(doc: RangeDoc, leaf: LaidBlock, to: number) {
	const textTo = leaf.text!.to;
	const onLine = doc.source.slice(
		to,
		Math.max(to, Math.min(lineEndBefore(doc.source, to), textTo))
	);
	const past = doc.source.slice(textTo, contentEnd(doc, leaf));
	return { onLine, follows: onLine !== '', past, oneLined: /^[^\r\n]*\S/.test(past) };
}

/** The paste of `clip` over `[from, to)` where no block's text holds it. */
function landedOffText(
	doc: RangeDoc,
	from: number,
	to: number,
	clip: string,
	plain: boolean,
	blocks: () => RangeDoc
): Edit {
	const visibleAfter = lineRest(doc.source, to) !== '';
	const bytes = (text: string) => insertBytes(doc, from, to, text);
	const marked = !plain && !isBlankText(lineHead(doc.source, from));
	const rest = marked ? emptiedRest(doc, from, readDoc(clip, doc.host, doc.mode)) : null;
	if (rest !== null) return bytes(rest);
	// Plain text that lands as blocks lands as paragraphs, escaped as a paragraph's text is.
	const text = () => (plain ? doc.host.escaped(clip) : blocks().source);
	// Where a block starts on its syntax, the clipboard lands as blocks above it, never in it; one
	// line of text goes in at the caret, as typing it does, plain text escaped as the line's start.
	const onSyntax = (b: LaidBlock) => b.from === from && b.text?.from !== from;
	const starts = visibleAfter && findWithin(doc, from, from, onSyntax);
	if (starts && textLine(doc, clip, plain)) return bytes(plain ? doc.host.escaped(clip) : clip);
	const above = starts ? pasteApart(doc, from, text, starts.path.slice(0, -1), false, true) : null;
	if (above) return above;
	// On an empty line no block holds, what lands stays apart from the block under it too.
	const emptyLine =
		!visibleAfter && doc.host.pastMarkers(doc.source, lineStart(doc.source, from)) === from;
	if (emptyLine) return onEmptyLine(doc, from, text());
	return bytes(plain ? offText(doc, from, clip) : clip);
}

/** Plain text as it goes into the bytes at `at`, a place in no block's text: as the block beside
 *  it takes it. */
function offText(doc: RangeDoc, at: number, clip: string): string {
	const near = pointedBlock(doc, at);
	return near?.text ? plainText(doc, near, clip) : clip;
}

/** A title row holds one line: the paste goes in on it as the row's own write rule puts text there,
 *  after a space of its own where the caret stands at the end of the row's name. */
function intoTitle(
	doc: RangeDoc,
	owner: LaidBlock,
	row: LaidBlock,
	from: number,
	to: number,
	text: string,
	plain: boolean
): Edit {
	const flat = oneLine(text).text;
	const title = plain ? plainText(doc, row, flat) : flat;
	const line = (joinsName(doc, owner, row, from) && title !== '' ? ' ' : '') + title;
	// A row no line of the container holds takes one under the opening line.
	const own = title === '' ? null : doc.host.missingTitle(nodeAt(doc, owner.path), title);
	if (own) {
		const head = doc.source.slice(0, from) + doc.ending + continuation(doc, from);
		return {
			source: head + own.line + doc.source.slice(to),
			caret: head.length + own.start + title.length
		};
	}
	return {
		source: doc.source.slice(0, from) + line + doc.source.slice(to),
		caret: from + line.length
	};
}

/** The paste of `clip` in a block of literal text: the same bytes as the block's own, save where a
 *  line of it could close the fence or reshape a source shown while it's edited. */
function landedInLiteral(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	clip: string
): Edit {
	const { leaf } = target;
	const node = nodeAt(doc, leaf.path);
	const { raw } = node;
	const fence = doc.host.fence(node);
	// The opening fence line is the block's own syntax, which its write rule reads: an info
	// string holds no backtick, and a run grown at its end grows the closer with it.
	if (fence && target.from < fence.body) return writtenOver(doc, target, clip);
	// So is the closer, which text in front of it or after it would un-close.
	if (fence?.inCloser(target.to)) return writtenOver(doc, target, clip);
	// With no fence, a line stays in the block by its indent, which a new line repeats.
	const lineStart = raw.lastIndexOf('\n', target.from - 1) + 1;
	const indent = fence ? '' : /^[ \t]*/.exec(raw.slice(lineStart, target.from))![0];
	// The same bytes as the block's own: its text with the lines in, no container's markers, a
	// blank line bare where the source writes it bare (`spliced`).
	const textAfter = !isBlankText(lineRest(doc.source, to));
	const lines = displayLines(clip).map(({ text }, i, all) => {
		const bare = i === 0 || (text === '' && !(i === all.length - 1 && textAfter));
		return (bare ? '' : indent) + text;
	});
	const own = raw.slice(0, target.from) + lines.join(doc.ending) + raw.slice(target.to);
	const caret = own.length - (raw.length - target.to);
	// A body line the paste leaves that could close the fence goes through the block's write rule,
	// which grows the fence past it.
	const body =
		fence && own.slice(fence.body, own.length - (raw.length - (fence.closer ?? raw.length)));
	if (fence && displayLines(body!).some((line) => fence.mayClose(line.text)))
		return writtenOver(doc, target, clip);
	// A one-line source shown while it's edited, given a line break, takes the shape typing gives
	// it: a one-line `$$` given two lines takes fence lines of its own.
	const gainsLines = !/\n/.test(trimTrailingLineEnding(raw)) && /\n/.test(clip);
	const shown = gainsLines && factsOf(doc, leaf).textPosition === 'while-source-shows';
	const shaped = shown ? doc.host.leaf.typed(doc.tree, leaf.path, own, caret) : null;
	if (shaped && shaped.bytes !== own) return writtenText(doc, leaf, shaped, target.from, target.to);
	// A blank last line of a fence nothing closes is its code's only behind the markers it stands behind.
	const open = fence && fence.closer === null;
	const written = insertBytes(doc, from, to, clip, indent, open ? true : undefined);
	return { ...written, leaf: { path: leaf.path, raw: own, caret } };
}

/** `text` in the target block's text: it joins the text either side. A blank line in it is a block
 *  boundary, and so is a line break the block can't hold or one that ends its text. */
function landedAsText(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	text: string
): Edit {
	const { leaf } = target;
	const textTo = leaf.text!.to;
	const { follows, past, oneLined } = lineAfterCut(doc, leaf, to);
	const gaps = [...text.matchAll(/\n(?:[ \t]*\n)+/g)];
	if (gaps.length > 0) {
		// Blank lines either end of the text join nothing.
		const open = isBlankText(text.slice(0, gaps[0].index)) ? 0 : gaps[0].index;
		const last = gaps.at(-1)!.index + gaps.at(-1)![0].length;
		const close = isBlankText(text.slice(last)) ? text.length : last;
		const cut = targetCut(doc, target, text.slice(0, open), text.slice(close));
		const edit = betweenHalves(doc, from, to, cut, text.slice(open, close));
		return open === 0 && from === to ? markersTrimmed(doc, from, edit) : edit;
	}
	const line = text.indexOf('\n');
	// A line break at the text start of a block whose opening stands before its text (a heading's
	// `# `), or past hidden openers there, takes the block down with its text, as Enter there does.
	const textStart = leaf.text!.from;
	const headed =
		line === 0 &&
		textCutByte(doc, leaf, from) === textStart &&
		(textStart > leaf.from || from > textStart);
	if (line >= 0 && (oneLined || headed)) {
		const cut = targetCut(doc, target, text.slice(0, line), text.slice(line + 1));
		const edit = betweenHalves(doc, from, to, cut, '\n');
		// The line it leaves blank keeps its markers without their trailing spaces, as Enter's does.
		return headed ? markersTrimmed(doc, leaf.from, edit) : edit;
	}
	// A last line ending cuts the block as a split there does where structure stands past its text.
	const ending = text.endsWith('\n');
	if (ending && !follows && /\S/.test(past))
		return betweenHalves(doc, from, to, targetCut(doc, target, text.slice(0, -1), ''), '\n');
	// Any other goes in after the text as the block wrote it, a run it ends in closed before the
	// break (`RangeHost.leaf.broken`); over a line of the text, as Enter there splits it.
	const opened = (edit: Edit) =>
		lineEndBefore(doc.source, to) < textTo
			? splitAbove(doc, edit)
			: follows
				? edit
				: containerLineUnder(doc, to, edit);
	if (ending && !isBlankText(text))
		return opened(brokenAfter(doc, target, writtenOver(doc, target, text.slice(0, -1)), text));
	// In an empty block the line break opened the line under it already.
	const blank = isBlankText(doc.source.slice(leaf.text!.from, textTo));
	const breaks = (edit: Edit) => (blank ? edit : opened(edit));
	// One line break alone is the block's line break too, which closes a run it stands at the end of.
	if (from === to && text === '\n')
		return breaks(
			markersTrimmed(doc, from, brokenAfter(doc, target, writtenOver(doc, target, ''), text))
		);
	// Line breaks alone at a caret go in as bytes, which no write rule re-reads; spaces alone are
	// text the block writes, where a caret at a hidden edge places them.
	return from === to && isBlankText(text) && text.includes('\n')
		? breaks(markersTrimmed(doc, from, insertBytes(doc, from, to, text)))
		: writtenOver(doc, target, text);
}

/** `edit`, line breaks at `at`, with the line they leave blank, when `at` stood right past its line's
 *  markers, keeping those markers without their trailing spaces, as Enter leaves it. */
function markersTrimmed(doc: RangeDoc, at: number, edit: Edit): Edit {
	const head = lineHead(doc.source, at);
	const kept = head.trimEnd();
	// The block's own line starts at `at` where all before it is its containers' (an item's marker too).
	const held = leafHolding(doc, at, at);
	const raw = held && nodeAt(doc, held.leaf.path).raw;
	const marks = held
		? byteAt(doc, held.leaf, raw!.lastIndexOf('\n', held.from - 1) + 1) === at
		: doc.host.pastMarkers(head, 0) === head.length;
	// Spaces alone mark no container: they are the line's own bytes.
	if (kept === head || kept === '' || !marks) return edit;
	const start = at - head.length + kept.length;
	const source = edit.source.slice(0, start) + edit.source.slice(at);
	return { source, caret: edit.caret - (head.length - kept.length) };
}

/* -------------------------------------------------------------------------- */
/*                      Blocks pasted in a block's text                       */
/* -------------------------------------------------------------------------- */

/** A clipboard read as blocks for a landing in a block's text: its bytes, its first and last top
 *  blocks, whether the last takes the text after the cut, and the lead that text goes behind. */
interface ClipAsBlocks {
	pasted: RangeDoc;
	clip: string;
	first: LaidBlock;
	last: LaidBlock;
	lastRaw: string;
	lastTakes: boolean;
	lead: string;
}

/** The paste of `lf` in the target block's text, read as the blocks it lands as, after the host's
 *  transforms: a paragraph alone joins the text as text, and other blocks cut the block. */
function landedAsBlocks(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	lf: string,
	blocks: () => RangeDoc,
	endingOff: boolean
): Edit {
	const { leaf } = target;
	// One line after text on the caret's line reads as text, so no transform sees it; any other
	// clipboard lands as the blocks the transforms leave.
	const lineAfter = !endingOff && afterText(doc, leaf, target.from, lf);
	const pasted = lineAfter ? readDoc(lf, doc.host, doc.mode) : blocks();
	const clip = pasted.source;
	const isText = (b: LaidBlock) => joinsAsText(pasted, b);
	const tops = topsOf(pasted);
	const first = tops[0];
	const last = tops.at(-1);
	// Markers a container around the caret would take in, leaving no byte, are text, as typed.
	const markers = !endingOff && perLineMarkersAlone(pasted) && !!takenBy(doc, from, pasted, first);
	if (lineAfter || markers || !first || (tops.length === 1 && isText(first)))
		return landedAsText(doc, target, from, to, clip);
	const lastJoins = factsOf(pasted, last!).joins !== 'never';
	// A last line with no text (a closing line, a code block, a table's, at any depth) takes none, so
	// the text after the cut goes on a line of its own under it.
	const lastTakes = lastJoins && !endsWithoutText(pasted, last!);
	const lastRaw = nodeAt(pasted, last!.path).raw;
	const joins = isText(first);
	const left = joins
		? null
		: (leftBy(doc, from, pasted, first, leaf) ?? unheld(doc, leaf, from, pasted, first));
	if (left)
		return splitOut(doc, left, leaf, from, to, targetCut(doc, target, '', ''), clip, lastRaw);
	// A paragraph the clipboard ends on joins the text after the cut where the last block takes it;
	// any other last block takes that text behind its own last line, which the cut is read behind.
	const lastLineAt = lastJoins && !clip.endsWith('\n') ? lastTextLineStart(pasted, last!) : null;
	const lead = lastLineAt === null || isText(last!) ? '' : clip.slice(lastLineAt);
	const asBlocks: ClipAsBlocks = { pasted, clip, first, last: last!, lastRaw, lastTakes, lead };
	// A pasted container the caret's container takes in joins it from its first text, a line
	// break before it included, where its last block can take the text after the caret or none follows.
	const taking = joins ? null : takenBy(doc, from, pasted, first);
	if (taking && (lastJoins || !lineAfterCut(doc, leaf, to).follows))
		return landedInTaker(doc, target, from, to, asBlocks, taking);
	if (joins || clip.startsWith('\n')) return landedJoiningBefore(doc, target, from, to, asBlocks);
	return landedSplitting(doc, target, from, to, asBlocks);
}

/** One line pasted after text on the caret's line reads as that line reads. */
function afterText(doc: RangeDoc, leaf: LaidBlock, offset: number, clip: string): boolean {
	if (clip.includes('\n')) return false;
	const lineStart = lineTextStart(doc, leaf, offset);
	return !isBlankText(doc.source.slice(lineStart, byteAt(doc, leaf, offset)));
}

/** Whether `pasted` is one line of markers that stand on every line (a quote's `>`), holding nothing. */
function perLineMarkersAlone(pasted: RangeDoc): boolean {
	if (pasted.source.includes('\n')) return false;
	for (const b of pasted.layout.within(0, pasted.source.length)) {
		const bare = b.container
			? factsOf(pasted, b).lines === 'every-line'
			: isBlankText(nodeAt(pasted, b.path).raw);
		if (!bare) return false;
	}
	return true;
}

/** Whether the last line of `block` holds no Markdown text: a closing line, a code block or a table,
 *  at any depth. An empty container, or a last line of markers alone, still takes text. */
function endsWithoutText(pasted: RangeDoc, block: LaidBlock): boolean {
	if (block.text) return factsOf(pasted, block).body !== 'markdown';
	const end = contentEnd(pasted, block);
	const lastLine = pasted.source.lastIndexOf('\n', end - 1) + 1;
	if (end > lastLine && pasted.host.pastMarkers(pasted.source, lastLine) >= end) return false;
	if (closedByOwnLine(pasted, block) || factsOf(pasted, block).lines === 'rows') return true;
	const children = nodeAt(pasted, block.path).children ?? [];
	const index = children.findLastIndex((c) => !isBlankText(c.raw));
	const last = index < 0 ? undefined : pasted.layout.block([...block.path, index]);
	return !!last && endsWithoutText(pasted, last);
}

/** Where the last line of the text `block` ends on starts, in a pasted block that is no paragraph;
 *  null where it ends on no Markdown text (a closing line, a code block). */
function lastTextLineStart(pasted: RangeDoc, block: LaidBlock): number | null {
	const leaf = [...pasted.layout.within(block.from, block.to)].filter((b) => b.text).at(-1);
	if (!leaf || contentEnd(pasted, leaf) !== contentEnd(pasted, block)) return null;
	if (factsOf(pasted, leaf).body !== 'markdown') return null;
	return Math.max(lastLineStart(pasted, leaf), leaf.text!.from);
}

/** Where the last line of the text block `leaf` starts. */
function lastLineStart(pasted: RangeDoc, leaf: LaidBlock): number {
	const raw = trimTrailingLineEnding(nodeAt(pasted, leaf.path).raw);
	return pasted.layout.byteOf(leaf.path, raw.lastIndexOf('\n') + 1)!;
}

/** The caret's list, where `first`, a pasted block, goes on its item's own line past the marker and
 *  that line reads back as no item: the item gives way to it, as to a list of the other type. */
function unheld(doc: RangeDoc, leaf: LaidBlock, from: number, pasted: RangeDoc, first: LaidBlock) {
	const item = leaf.path.at(-1) === 0 && from === leaf.text!.from ? parentOf(doc, leaf) : undefined;
	const list = item && parentOf(doc, item);
	if (!list || factsOf(doc, list).lines !== 'items') return null;
	const marker = doc.source.slice(item.lineAt!(item.from).from, leaf.text!.from).trimStart();
	const line = displayLines(nodeAt(pasted, first.path).raw)[0]?.text ?? '';
	const read = readDoc(marker + line + doc.ending, doc.host, doc.mode);
	const top = read.layout.block([0]);
	return top && factsOf(read, top).lines === 'items' ? null : list;
}

/** The clipboard's last paragraph where it joins the text after the cut (`joined`) and ends the
 *  clipboard, a line ending at most after it; else nothing. */
function joinedTail({ pasted, clip, last }: ClipAsBlocks, joined: boolean): string {
	const ended = /^\n?$/.test(clip.slice(contentEnd(pasted, last)));
	return joined && joinsAsText(pasted, last) && ended ? clip.slice(last.from) : '';
}

/** A pasted container that the container around the caret, `taking.taker`, takes in. */
function landedInTaker(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	{ pasted, first, last, lastRaw, lastTakes, lead }: ClipAsBlocks,
	taking: NonNullable<ReturnType<typeof takenBy>>
): Edit {
	const { leaf } = target;
	const { follows } = lineAfterCut(doc, leaf, to);
	const { taker, levels } = taking;
	const keep = (c: LaidBlock) => c !== taker;
	const before = displayLines(doc.source.slice(leaf.text!.from, textCutByte(doc, leaf, from)));
	const textBefore = before.some((line) => !markersOnly(doc, line.text, 0));
	const inner = takenIn(pasted, first, levels, textBefore);
	const behind = inner.after === '' ? lead : '';
	const cut = targetCut(doc, target, inner.before, inner.after, behind);
	const taken = continuation(doc, from).slice(continuation(doc, from, keep).length);
	// A first block that keeps its syntax goes after text on a line of its own, a blank line above
	// it as Enter leaves one; a list a taken item opens with is a sublist, right under the text.
	const sublist = inner.kept === 'list' && factsOf(doc, taker).lines === 'items';
	const blank = sublist ? '' : '\n' + taken.trimEnd();
	// A clipboard that is the one container and ends in a line ending sets the text after the
	// caret on a line of its own; a block after the container ends outside the taker.
	const ended = last === first && inner.after === '' && /\n$/.test(inner.mid);
	const mid = (inner.kept && textBefore ? blank + '\n' + taken : '') + inner.mid;
	if (!follows || (lastTakes && !ended)) {
		// The line the ending opens stays the taker's, behind its markers.
		const edit = betweenHalves(doc, from, to, cut, ended ? mid + taken.trimEnd() : mid, keep);
		return numberedAfterTaking(doc, taker, leaf.path[taker.path.length], edit);
	}
	// The text after the caret goes under what was taken in, behind the taken containers' markers,
	// apart where its last block would read it in; the caret stays at that block's last line's end.
	const set = betweenHalves(doc, from, to, cut, (ended ? mid : mid + '\n') + taken, keep);
	const above = set.source.lastIndexOf('\n', set.caret - 1);
	const lineEnd = set.source[above - 1] === '\r' ? above - 1 : above;
	const under = lastWithin(nodeAt(pasted, last.path), levels)?.raw ?? lastRaw;
	const apart = restApart(doc, { ...set, caret: lineEnd }, leaf, to, cut, under);
	// With the clipboard's ending the caret is at the start of the text it set apart, as Enter leaves it.
	const rest = apart.source.length - cut.rest.length + cut.caret;
	const edit = ended ? { ...apart, caret: rest } : apart;
	return numberedAfterTaking(doc, taker, leaf.path[taker.path.length], edit);
}

/** A pasted container's content as its taker holds it, `levels` of it taken: its first paragraph's
 *  first line, the last line of a paragraph that ends the clipboard, and the bytes between. */
function takenIn(pasted: RangeDoc, first: LaidBlock, levels: number, afterText: boolean) {
	const { source } = pasted;
	const texts = [...pasted.layout.within(first.from, source.length)].filter(
		(b) => b.text && b.from >= first.from && !titleOwner(pasted, b)
	);
	const paragraph = (b: LaidBlock) => factsOf(pasted, b).joins === 'text';
	const [head, tail] = [texts[0], texts.at(-1)];
	// The first block under the levels taken keeps its own syntax (a list's marker, a heading's `#`,
	// a quote's `>`); only a paragraph joins from its text.
	const own = openingBlock(pasted, first, levels);
	// After text, an opening line that holds no text and no container's own line (an alert's title)
	// is a cut's from a line's end: it joins as it came.
	const lineTo = lineEnd(source, first.from);
	const filled = [...pasted.layout.within(first.from, lineTo)].some((b) =>
		b.text
			? !isBlankText(source.slice(b.text.from, Math.min(b.to, lineTo)))
			: factsOf(pasted, b).lines !== 'first-line' && !!b.lineAt?.(Math.max(b.from, first.from)).own
	);
	const opens = own && (!afterText || filled);
	const kept = own && opens && !paragraph(own) ? own : undefined;
	const start = kept?.from ?? head?.text?.from ?? first.from;
	const joined = !kept && head && paragraph(head) ? lineEndBefore(source, start) : start;
	const closes =
		tail !== undefined &&
		paragraph(tail) &&
		(tail.path.slice(0, -1).join() === first.path.join() ||
			(tail.path.length === first.path.length && !isBlankText(nodeAt(pasted, tail.path).raw))) &&
		contentEnd(pasted, tail) === source.length &&
		lastLineStart(pasted, tail) > joined;
	const end = closes ? lastLineStart(pasted, tail) : source.length;
	return {
		before: source.slice(start, joined),
		mid: source.slice(joined, end),
		after: source.slice(end),
		/** Where the first block keeps its syntax: whether it is a list. */
		kept: kept && (factsOf(pasted, kept).lines === 'items' ? ('list' as const) : ('block' as const))
	};
}

/** The first block under `levels` of `first` and its first containers, a title row aside. */
function openingBlock(pasted: RangeDoc, first: LaidBlock, levels: number): LaidBlock | undefined {
	let inner: LaidBlock | undefined = first;
	for (let i = 1; i < levels && inner; i++) inner = pasted.layout.block([...inner.path, 0]);
	for (let i = 0; inner; i++) {
		const child = pasted.layout.block([...inner.path, i]);
		if (!child || (!titleOwner(pasted, child) && !isBlankText(nodeAt(pasted, child.path).raw)))
			return child;
	}
	return undefined;
}

/** A clipboard opening with a line break or a paragraph joins the text before the caret; text
 *  after it that the last block can't take goes on a line of its own, apart where it must be. */
function landedJoiningBefore(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	asBlocks: ClipAsBlocks
): Edit {
	const { leaf } = target;
	const { pasted, clip, first, last, lastRaw, lastTakes, lead } = asBlocks;
	const before = clip.startsWith('\n') ? '' : clip.slice(0, contentEnd(pasted, first));
	const after = joinedTail(asBlocks, lastTakes && (last !== first || before === ''));
	const cut = targetCut(doc, target, before, after, lead);
	const visible = lineRest(cut.rest, 0) !== '';
	const apart = !lastTakes && visible && !clip.endsWith('\n');
	const ends = !lastTakes && !visible;
	const text = apart ? clip + '\n' : ends ? intoBlankUnder(doc, to, clip) : clip;
	const edit = betweenHalves(
		doc,
		from,
		to,
		cut,
		text.slice(before.length, text.length - after.length)
	);
	if (lastTakes) return restUnder(doc, edit, leaf, to, cut, lastRaw);
	const ending = apart ? edit.source.lastIndexOf('\n', edit.caret - 1) : edit.caret;
	const caret = apart && edit.source[ending - 1] === '\r' ? ending - 1 : ending;
	return restApart(doc, { source: edit.source, caret }, leaf, to, cut, lastRaw);
}

/** Blocks that cut the target block where the paste stands: the block splits around them, under
 *  text the last of them joining what follows. */
function landedSplitting(
	doc: RangeDoc,
	target: LeafTarget,
	from: number,
	to: number,
	asBlocks: ClipAsBlocks
): Edit {
	const { leaf } = target;
	const { clip, first, pasted, lastRaw, lastTakes, lead } = asBlocks;
	const { onLine } = lineAfterCut(doc, leaf, to);
	const under = textCutByte(doc, leaf, from) > leaf.text!.from;
	// A box stands in front of text alone (GFM task lists): a block of lines that is no text, pasted
	// at a to-do's text start, takes the text's place in the bullet, and the box goes.
	const box = under
		? null
		: boxBefore(doc, leaf, clip.slice(first.from, contentEnd(pasted, first)));
	if (box) return landedWithout(doc, box, from - box.length, to - box.length, clip);
	// Under text the last block joins what follows; with none before the cut only a paragraph's
	// text joins it, and only where the clipboard ends on no line ending.
	const flush = !isBlankText(onLine) && factsOf(doc, leaf).joins === 'text' && !clip.endsWith('\n');
	const after = joinedTail(asBlocks, lastTakes && (under || flush));
	const cut = targetCut(doc, target, '', after, lead);
	// A heading left with no text gives way: the blocks land on its line as on an empty one.
	if (cut.empty && cut.head.length > leaf.from) {
		const heading = { from: leaf.from, length: contentEnd(doc, leaf) - leaf.from };
		return landedWithout(doc, heading, leaf.from, leaf.from, clip, true);
	}
	const ends = !lastTakes && lineRest(cut.rest, 0) === '';
	const text = ends ? intoBlankUnder(doc, to, clip) : clip;
	const mid = text.slice(0, text.length - after.length);
	return splitAt(doc, leaf, from, to, cut, mid, lastTakes, lastRaw);
}

/** The to-do box in front of `leaf`'s text, where `first`, a pasted block that is no text, holds
 *  more than one line; null for any other block. */
function boxBefore(doc: RangeDoc, leaf: LaidBlock, first: string): Span | null {
	const item = first.includes('\n') && leaf.path.at(-1) === 0 ? parentOf(doc, leaf) : undefined;
	const box = item && metadataIfKind(nodeAt(doc, item.path), 'listItem')?.taskMarker;
	const at = leaf.text!.from;
	return box && doc.source.endsWith(box, at) ? { from: at - box.length, length: box.length } : null;
}

interface Span {
	from: number;
	length: number;
}

/** The paste of `clip` at `[from, to)` of the document with `cut` taken out, bytes and caret alone;
 *  `inPlace` where `cut` was a block's line, the blank line under it still that block's separator. */
function landedWithout(
	doc: RangeDoc,
	cut: Span,
	from: number,
	to: number,
	clip: string,
	inPlace?: true
): Edit {
	const bare = doc.source.slice(0, cut.from) + doc.source.slice(cut.from + cut.length);
	const without = readLike(doc, bare);
	const held = { holds: 'text' } as const;
	const landing: Pasted = {
		text: clip,
		plain: false,
		held,
		transform: null,
		...(inPlace && { inPlace })
	};
	return bytesOf(pasteAt(without, from, to, landing));
}
