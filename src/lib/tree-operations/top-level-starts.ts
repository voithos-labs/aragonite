/**
 * Where each top-level block sits in a document's bytes: block `i` starts, blank lines first, where
 * block `i - 1` ends, and block 0 starts past the document's prefix. No block is read until the
 * first question. A record then holds each block's two strings by reference, so its lengths and
 * the document's text are one reading; the lengths are summed only as far as a question reaches,
 * so an answer after a change costs the blocks between the change and the question. A document
 * nobody keeps is measured on its own (`measured`); the editor's own record is told what each
 * write changed (`editor-actions/commit/kept-starts.ts`).
 */

import type { CstNode } from '../core/nodes';
import type { DocumentView, NodeView } from '../core/node-views';
import { recordTopBlocksMeasured, recordTopListCopied } from '../perf/instruments';
import { spliceMany } from './splice-many';
import type { StructuralChange } from './structural-change';

export interface TopLevelStarts {
	/** The document's length, its suffix counted. */
	readonly length: number;
	/** Where block `index`'s blank lines start. */
	start(index: number): number;
	/** Past block `index`'s last byte. */
	end(index: number): number;
	/** Where block `index`'s own bytes start, past its blank lines. */
	rawStart(index: number): number;
	/** The first block whose bytes end past `byte`, or the last; -1 in a document with none. */
	holding(byte: number): number;
	/** The starts of `doc`, which `changes` turned the document into: only the blocks they put in
	 *  are measured. */
	after(doc: DocumentView, changes: readonly TopLevelChange[]): TopLevelStarts;
}

/** A document and the starts that describe it: the pair every reader of a position takes, so the
 *  starts of one document are never asked about another. */
export interface Measured {
	readonly doc: DocumentView;
	readonly starts: TopLevelStarts;
	/** The document's top-level blocks as a plain array its keeper holds, where it keeps one. */
	readonly tops?: () => readonly NodeView[] | undefined;
}

/** Top-level blocks `[at, at + removed)`, as they stood before a write, gave way to `inserted`. */
export interface TopLevelChange {
	at: number;
	removed: number;
	inserted: number;
}

/** Each block's two strings, blank lines then bytes, with the length of the pair and the running
 *  sums of those lengths as far as `summed`. */
export interface BlockBytes {
	pieces: string[];
	lengths: number[];
	sums: number[];
	summed: number;
}

/** `doc` with starts of its own: for a document nobody keeps (a snapshot, a parse). */
export function measured(doc: DocumentView): Measured {
	let own: BlockBytes | undefined;
	return { doc, starts: startsOver(doc, () => (own ??= blockBytes(doc.children))) };
}

/** The record of `tops`, a document's top-level blocks, each read once. */
export function blockBytes(tops: readonly NodeView[]): BlockBytes {
	recordTopBlocksMeasured(tops.length);
	const pieces = piecesOf(tops, 0, tops.length);
	return { pieces, lengths: lengthsOf(pieces), sums: [], summed: 0 };
}

/** Whether `kept` holds, for blocks `[from, to]`, the very strings `tops` holds, and as many blocks. */
export function holdsBytes(
	kept: BlockBytes,
	tops: readonly NodeView[],
	from: number,
	to: number
): boolean {
	const count = tops.length;
	for (let i = Math.max(from, 0); i <= Math.min(to, count - 1); i++) {
		const top = tops[i];
		if (kept.pieces[2 * i] !== top.leadingTrivia || kept.pieces[2 * i + 1] !== top.raw)
			return false;
	}
	return kept.lengths.length === count;
}

/** The answers about `doc` that `kept`, asked at each question, gives from its blocks' lengths. */
export function startsOver(doc: DocumentView, kept: () => BlockBytes): TopLevelStarts {
	const end = (index: number): number => doc.prefix.length + sumTo(kept(), index + 1);
	const start = (index: number) => (index === 0 ? doc.prefix.length : end(index - 1));
	return {
		get length() {
			return start(kept().lengths.length) + doc.suffix.length;
		},
		start,
		end,
		rawStart: (index) => start(index) + doc.children[index].leadingTrivia.length,
		holding(byte) {
			let lo = 0;
			let hi = kept().lengths.length - 1;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (byte < end(mid)) hi = mid;
				else lo = mid + 1;
			}
			return hi;
		},
		after(next, changes) {
			const { pieces, lengths, sums, summed } = kept();
			const own = { pieces: pieces.slice(), lengths: lengths.slice(), sums: sums.slice(), summed };
			applyChanges(next, own, changes);
			return startsOver(next, () => own);
		}
	};
}

/** The bytes of `record`'s blocks `[0, index)`, off its running sums, extended as far as asked. */
export function sumTo(record: BlockBytes, index: number): number {
	const { lengths, sums } = record;
	for (let i = record.summed; i < index; i++) sums[i] = (i > 0 ? sums[i - 1] : 0) + lengths[i];
	record.summed = Math.max(record.summed, index);
	return index > 0 ? sums[index - 1] : 0;
}

const plainTops = new WeakMap<Measured, readonly NodeView[]>();

/** `of`'s top-level blocks as a plain array, read once: the editor's own list pays a trap per
 *  block read. Use it before the next write, which may change it in place. */
export function topsOf(of: Measured): readonly NodeView[] {
	const kept = of.tops?.();
	if (kept) return kept;
	let tops = plainTops.get(of);
	if (!tops) plainTops.set(of, (tops = copyTops(of.doc.children)));
	return tops;
}

/** A plain copy of `tops`, which may be the editor's `$state` list. */
export function copyTops(tops: readonly NodeView[]): NodeView[] {
	recordTopListCopied(tops.length);
	return [...tops];
}

/** A copy of {@link topsOf} for an undo snapshot to own, so a push after a gesture that read the
 *  list walks nothing; the nodes are the tree's, shared with it and never written through. */
export function snapshotTops(of: Measured): CstNode[] {
	return topsOf(of).slice() as CstNode[];
}

/** `kept` brought up to `doc` as `changes` left it: runs in document order, none overlapping, each
 *  `at` counted before any of them was made. Only the blocks the runs put in and the last are read. */
export function applyChanges(
	doc: DocumentView,
	kept: BlockBytes,
	changes: readonly TopLevelChange[]
): void {
	const tops = doc.children;
	const placed = placedRuns(changes).map(({ from, to }) => {
		recordTopBlocksMeasured(to - from);
		return piecesOf(tops, from, to);
	});
	// Last run first, so each one's `at` still holds.
	for (let i = changes.length - 1; i >= 0; i--) {
		const { at, removed } = changes[i];
		spliceMany(kept.pieces, at * 2, removed * 2, placed[i]);
		spliceMany(kept.lengths, at, removed, lengthsOf(placed[i]));
	}
	// The last block too: a write that leaves the document's last line open rewrites it.
	const last = kept.lengths.length - 1;
	if (last >= 0) {
		recordTopBlocksMeasured(1);
		const [blank, bytes] = piecesOf(tops, last, last + 1);
		kept.pieces[last * 2] = blank;
		kept.pieces[last * 2 + 1] = bytes;
		kept.lengths[last] = blank.length + bytes.length;
	}
	kept.summed = Math.min(kept.summed, changes[0]?.at ?? last, Math.max(last, 0));
}

/** `kept`, a plain copy of a document's top-level blocks, brought up to `doc` as `changes` left it,
 *  on the terms of {@link applyChanges}: each block they put in is read again through the tree. */
export function applyTopChanges(
	doc: DocumentView,
	kept: NodeView[],
	changes: readonly TopLevelChange[]
): void {
	const tops = doc.children;
	const placed = placedRuns(changes).map(({ from, to }) => tops.slice(from, to));
	for (let i = changes.length - 1; i >= 0; i--)
		spliceMany(kept, changes[i].at, changes[i].removed, placed[i]);
	const last = kept.length - 1;
	if (last >= 0) kept[last] = tops[last];
}

/** Where each of `changes` put its blocks in the document it left: `[from, to)`. */
function placedRuns(changes: readonly TopLevelChange[]): { from: number; to: number }[] {
	let grown = 0;
	return changes.map((change) => {
		const from = change.at + grown;
		grown += change.inserted - change.removed;
		return { from, to: from + change.inserted };
	});
}

/** The smallest run outside which each block is one object in `before`, in `after` and, counted
 *  from the same end, in `shared`: the undo snapshot, which holds no block a write changes in place. */
export function changedRun<T>(
	before: readonly T[],
	after: readonly T[],
	shared: readonly T[]
): TopLevelChange {
	const most = Math.min(before.length, after.length);
	const same = (b: number, a: number, s: number) =>
		before[b] === after[a] && shared[s] === after[a];
	let head = 0;
	while (head < most && same(head, head, head)) head++;
	let tail = 0;
	while (
		tail < most - head &&
		same(before.length - 1 - tail, after.length - 1 - tail, shared.length - 1 - tail)
	)
		tail++;
	return { at: head, removed: before.length - head - tail, inserted: after.length - head - tail };
}

/** Every run of `before` that `after` doesn't hold as the same objects in the same order, in
 *  document order, each `at` counted in `before`: a block moved counts as taken and put in. */
export function changedRuns<T>(before: readonly T[], after: readonly T[]): TopLevelChange[] {
	const index = new Map<T, number>();
	for (let j = 0; j < after.length; j++) index.set(after[j], j);
	const runs: TopLevelChange[] = [];
	let [i, j] = [0, 0];
	for (;;) {
		while (i < before.length && j < after.length && before[i] === after[j]) [i, j] = [i + 1, j + 1];
		if (i >= before.length && j >= after.length) return runs;
		const run = { at: i, removed: 0, inserted: 0 };
		for (;;) {
			const k = i < before.length ? index.get(before[i]) : after.length;
			if (k !== undefined && k >= j) {
				run.inserted += k - j;
				j = k;
				break;
			}
			i++;
			run.removed++;
		}
		runs.push(run);
	}
}

/** `run` widened over a later write to its list, where `count` blocks at `at` (as the list then
 *  stood) gave way to `added`: the blocks between the two are counted as they stood. */
export function widenRun(run: TopLevelChange, at: number, count: number, added: number): void {
	const from = Math.min(run.at, at);
	const to = Math.max(run.at + run.inserted, at + count);
	run.removed += to - from - run.inserted;
	run.inserted = to - from - count + added;
	run.at = from;
}

/** {@link widenRun} over a change to the top-level list, a container's collapse into it say. */
export function widenRunOver(run: TopLevelChange, change: StructuralChange): void {
	if (change.op === 'insert') widenRun(run, change.at, 0, change.count);
	else if (change.op === 'delete') widenRun(run, change.at, change.count, 0);
	else if (change.op === 'replace') widenRun(run, change.at, change.count, change.newCount);
}

/** The two strings of each of `tops[from, to)`. */
export function piecesOf(tops: readonly NodeView[], from: number, to: number): string[] {
	const pieces: string[] = [];
	// Indexed: the list may be a `$state` proxy, where an iterator pays a trap per step.
	for (let i = from; i < to; i++) {
		const top = tops[i];
		// A run that names a block the document doesn't hold is the caller's to catch, not a throw.
		pieces.push(top ? top.leadingTrivia : '', top ? top.raw : '');
	}
	return pieces;
}

function lengthsOf(pieces: readonly string[]): number[] {
	const lengths: number[] = [];
	for (let i = 0; i < pieces.length; i += 2) lengths.push(pieces[i].length + pieces[i + 1].length);
	return lengths;
}
