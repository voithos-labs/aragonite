/**
 * One read of a document for a range edit, and the questions every gesture asks of it: which block
 * a byte sits in, which containers hold it, where a title row is.
 */

import type { DocumentView, NodeView } from '../core/node-views';
import { getContentRange, isProseKind } from '../core/inline';
import { firstLineEnding, ownTrailingLineEnding, type LineEnding } from '../core/lines';
import type { BlockFacts } from '../schema/block-facts';
import { colonsBroken } from '../tree-operations/broken-openers';
import { blockNodeAt } from '../tree-operations/node-primitives';
import type { Mode, RangeHost } from './host';
import type { LaidBlock, LaidLine, Layout } from './layout';

export interface RangeDoc {
	source: string;
	tree: DocumentView;
	layout: Layout;
	host: RangeHost;
	mode: Mode;
	/** The line ending a new line takes: the first the gesture's source held before any byte of it
	 *  changed, `\n` where it held none, as pasted text arrives. */
	ending: LineEnding;
	/** The range names blocks the editor was asked to remove whole, not text: a paragraph goes too,
	 *  and a block ending its parent takes the separator above it. */
	wholeBlocks?: boolean;
}

/** What a caret holds: a block's text, or a place between two children of the block at `parent`
 *  (the document's own behind an empty path), `'block'` where a block with no text place starts. */
export type Held = { holds: 'text' } | { holds: 'block' | 'boundary'; parent: readonly number[] };

/** A caret by its byte and what it holds there; `line` marks a boundary that is the empty line a
 *  pasted last line ending opened, which a typed letter there never joins to the block below, and
 *  `openLines` the open lines of a hard break the edit dropped under the caret. */
export type Place = { at: number; line?: true; openLines?: number } & Held;

export function readDoc(source: string, host: RangeHost, mode: Mode): RangeDoc {
	const tree = host.read(source);
	return {
		source,
		tree,
		layout: host.layout(tree),
		host,
		mode,
		ending: firstLineEnding(source) ?? '\n'
	};
}

/** `source` read as `doc` reads its own bytes: by its host, in its mode, with its line ending. */
export const readLike = (doc: RangeDoc, source: string): RangeDoc => ({
	...readDoc(source, doc.host, doc.mode),
	ending: doc.ending
});

export const factsOf = (doc: RangeDoc, block: LaidBlock): BlockFacts => doc.host.facts(block.type);

/** The first block reaching `[from, to]` that `matches`, parents before children. */
export function findWithin(
	doc: RangeDoc,
	from: number,
	to: number,
	matches: (block: LaidBlock) => boolean
): LaidBlock | undefined {
	for (const block of doc.layout.within(from, to)) if (matches(block)) return block;
	return undefined;
}

export const nodeAt = (doc: RangeDoc, path: readonly number[]): NodeView =>
	blockNodeAt(doc.tree, path)!;

/** Whether text written at `offset` of `node` reads as its text: a prose block, inside its content. */
export function readsAsText(node: NodeView, offset: number): boolean {
	const content = getContentRange(node);
	return isProseKind(node.kind) && offset >= content.start && offset <= content.end;
}

export const parentOf = (doc: RangeDoc, block: LaidBlock): LaidBlock | undefined =>
	doc.layout.block(block.path.slice(0, -1));

/** Where a block's last line ends, before its line ending. */
export const contentEnd = (doc: RangeDoc, block: LaidBlock) =>
	block.to - ownTrailingLineEnding(doc.source.slice(block.from, block.to)).length;

/** The text block whose text holds `byte`, with the offset into its bytes. */
export function leafAt(doc: RangeDoc, byte: number): { leaf: LaidBlock; offset: number } | null {
	const point = doc.layout.pointAt(byte);
	const leaf = point && doc.layout.block(point.path);
	if (!leaf?.text || byte < leaf.text.from || byte > leaf.text.to) return null;
	// A hidden body maps every offset to one byte, where no place in the text is; an empty text's
	// one place is that byte.
	const before = point!.offset > 0 ? doc.layout.byteOf(leaf.path, point!.offset - 1) : -1;
	const empty = leaf.text.from === leaf.text.to && leaf.from < leaf.to;
	return empty || (before !== null && before < byte) ? { leaf, offset: point!.offset } : null;
}

/** The text block holding both `from` and `to`, with their offsets into its bytes: in its text, or
 *  for a range on one of its lines, in its own syntax too. */
export function leafHolding(doc: RangeDoc, from: number, to: number) {
	const head = leafAt(doc, from);
	const tail = from === to ? head : leafAt(doc, to);
	if (head && head.leaf === tail?.leaf)
		return { leaf: head.leaf, from: head.offset, to: tail.offset };
	return from < to ? lineHolding(doc, from, to) : null;
}

/** A range on one line of a text block's bytes is that block's, its marker included: source mode
 *  shows the marker as text, and live mode hands over only a range its reader names there. */
function lineHolding(doc: RangeDoc, from: number, to: number) {
	if (/\n/.test(doc.source.slice(from, to))) return null;
	const head = doc.layout.pointAt(from);
	const tail = doc.layout.pointAt(to);
	if (!head || !tail || head.path.join() !== tail.path.join()) return null;
	const leaf = doc.layout.block(head.path);
	if (!leaf?.text) return null;
	// One that leaves a `:::` row too few colons unwraps its box, which no write of the row does.
	const marker = leaf.text.from - leaf.from;
	if (
		titleOwner(doc, leaf) &&
		colonsBroken(nodeAt(doc, leaf.path).raw, marker, head.offset, tail.offset)
	)
		return null;
	return { leaf, from: head.offset, to: tail.offset };
}

/** Whether `leaf` is a table cell, which holds one line. */
export function isCell(doc: RangeDoc, leaf: LaidBlock): boolean {
	const row = parentOf(doc, leaf);
	return !!row && factsOf(doc, row).lines === 'cells';
}

/** The block a byte's text position names, in its text or past it. */
export function pointedBlock(doc: RangeDoc, byte: number): LaidBlock | undefined {
	const point = doc.layout.pointAt(byte);
	return point ? doc.layout.block(point.path) : undefined;
}

/** The containers whose bytes hold `byte`, outermost first; at a container's last byte only the
 *  `end` side counts it. */
export function containersAt(doc: RangeDoc, byte: number, side: 'start' | 'end'): LaidBlock[] {
	return [...doc.layout.within(byte, byte)].filter(
		(b) =>
			b.container &&
			(side === 'start' ? b.from <= byte && byte < b.to : b.from < byte && byte <= b.to)
	);
}

/** The containers a caret at `at` sits in; a container's last byte counts where no line ending
 *  closes it (the document's last line). */
export function containersHolding(doc: RangeDoc, at: number): LaidBlock[] {
	return [...doc.layout.within(at, at)].filter(
		(b) =>
			b.container &&
			b.from <= at &&
			(at < b.to || (at === b.to && !doc.source.endsWith('\n', b.to)))
	);
}

/** The nearest container around the place `at`: it starts before it, and its marker on the
 *  place's line has ended by it. */
export const holderAt = (doc: RangeDoc, at: number) =>
	containersHolding(doc, at).findLast((c) => c.from < at && lineOf(c, at).markerTo <= at);

/** The container's line holding `byte`, or its last. */
export const lineOf = (container: LaidBlock, byte: number): LaidLine => container.lineAt!(byte);

/** The container's first line that `matches`, read from its start until one does. */
export function firstLine(
	container: LaidBlock,
	matches: (line: LaidLine) => boolean
): LaidLine | undefined {
	for (const line of container.linesIn!(container.from)) if (matches(line)) return line;
	return undefined;
}

export const firstBodyLine = (container: LaidBlock) => firstLine(container, (l) => !l.own);

export const lastLine = (container: LaidBlock): LaidLine => container.lineAt!(container.to);

/** Whether the container runs over more than one line. */
export const multiline = (container: LaidBlock) =>
	container.lineAt!(container.from) !== lastLine(container);

/** Whether the block is a fenced container ending on its closing line (`:::`, `</details>`), a
 *  line that holds no text. */
export const closedByOwnLine = (doc: RangeDoc, block: LaidBlock) =>
	factsOf(doc, block).lines === 'fenced' &&
	!!block.lineAt &&
	multiline(block) &&
	lastLine(block).own;

/** The block that is a container's title row, when it has one. */
export function titleRowOf(doc: RangeDoc, container: LaidBlock): LaidBlock | undefined {
	const type = factsOf(doc, container).titleRow?.type;
	if (type === undefined) return undefined;
	const count = nodeAt(doc, container.path).children?.length ?? 0;
	for (let i = 0; i < count; i++) {
		const child = doc.layout.block([...container.path, i]);
		if (child?.type === type) return child;
	}
	return undefined;
}

/** The title row whose line holds `byte`, when one does. */
export function titleAt(doc: RangeDoc, byte: number): LaidBlock | undefined {
	for (const owner of doc.layout.within(byte, byte)) {
		const row = owner.container && titleRowOf(doc, owner);
		if (!row) continue;
		const end = doc.source.indexOf('\n', row.from);
		if (row.from <= byte && byte <= (end < 0 ? doc.source.length : end)) return row;
	}
	return undefined;
}

/** The bytes a range inside the one title row `row` takes: to the row's text end, from where the
 *  row's own write reads the range (a live range over its whole text leaves the name). */
export function rowSpan(doc: RangeDoc, row: LaidBlock, from: number, to: number) {
	const end = Math.min(to, row.text!.to);
	const at = doc.layout.pointAt(from);
	if (!at || at.path.length !== row.path.length || at.path.some((i, d) => i !== row.path[d]))
		return { from, to: end };
	// One line, so the row's offsets run with the document's bytes.
	const span = doc.host.leaf.drawn(doc.tree, row.path, at.offset, at.offset + end - from, doc.mode);
	return { from: from + span.start - at.offset, to: end };
}

/** The container whose title row is `leaf`, when it is one. */
export function titleOwner(doc: RangeDoc, leaf: LaidBlock): LaidBlock | undefined {
	const parent = parentOf(doc, leaf);
	return parent && factsOf(doc, parent).titleRow?.type === leaf.type ? parent : undefined;
}

/** Whether text written at byte `at` of `owner`'s title row would run on from its `:::name`. */
export const joinsName = (doc: RangeDoc, owner: LaidBlock, row: LaidBlock, at: number): boolean =>
	factsOf(doc, owner).titleRow!.nameNeverEntered &&
	at === row.text!.from &&
	/\S/.test(doc.source[at - 1] ?? ' ');

/** `doc` with the text block at `path` holding `raw`, for a host read of that block alone. */
export function withLeafBytes(
	doc: DocumentView,
	path: readonly number[],
	raw: string
): DocumentView {
	const swap = <T extends { children?: readonly NodeView[] }>(node: T, depth: number): T => {
		const children = [...node.children!];
		const i = path[depth];
		children[i] =
			depth === path.length - 1 ? { ...children[i], raw } : swap(children[i], depth + 1);
		return { ...node, children };
	};
	return swap(doc, 0);
}
