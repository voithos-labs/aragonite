/**
 * What each write replaced, for an `edit` listener's `changes`, kept only while one listens. As a
 * write announces, the record of the bytes before it says where each run it reported started and
 * the tree gives the blocks it put in, so a write costs its runs; a write that couldn't say costs
 * its old text's length. The changes handed out are worked out when read.
 */
import type { DocumentView } from '../../core/node-views';
import { piecesOf, sumTo } from '../../tree-operations/top-level-starts';
import { composeChanges, writeChanges, type ByteChange } from '../../tree-operations/byte-changes';
import { lineKey } from '../../schema/line-keys';
import type { Change } from '../../editor-events';
import type { HeardWrite } from './kept-starts';

export interface EditChanges {
	/** Counts a listener in; what it returns counts it out. */
	listen(): () => void;
	/** Whether a listener stands, so each write reads the record as it stood. */
	listening(): boolean;
	/** Hears a write as it announces, `doc` as the write left it. */
	heard(write: HeardWrite, doc: DocumentView): void;
	/** The changes of the writes heard since the last call, in the bytes before the first of them,
	 *  worked out when read; `after` is the text they left, read only for a write that couldn't say. */
	take(after: () => string): () => readonly Change[];
}

export function createEditChanges(): EditChanges {
	let listeners = 0;
	let pending: Capture[] = [];
	let ends: { prefix: string; suffix: string } | null = null;
	return {
		listen() {
			listeners++;
			let counted = true;
			return () => {
				if (counted) listeners--;
				counted = false;
			};
		},
		listening: () => listeners > 0,
		heard(write, doc) {
			const was = ends ?? { prefix: doc.prefix, suffix: doc.suffix };
			ends = { prefix: doc.prefix, suffix: doc.suffix };
			if (listeners > 0) pending.push(capture(write, doc, was));
		},
		take(after) {
			const writes = pending;
			pending = [];
			let read: readonly Change[] | null = null;
			return () => (read ??= changesOf(writes, after));
		}
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** One write: each run it changed with the bytes the run replaced, or, where it couldn't say, the
 *  whole text before it. */
interface Capture {
	runs: Run[] | null;
	old: string;
}

interface Run extends ByteChange {
	old: string;
	/** Where typed text ends in `insert`. */
	typed: number | null;
	/** The write's own changes inside the run, counted from its start. */
	exact: ByteChange[] | null;
}

function capture(
	{ runs, before, exact, typedEnd }: HeardWrite,
	doc: DocumentView,
	was: { prefix: string; suffix: string }
): Capture {
	if (!before) return { runs: [], old: '' };
	const start = (i: number) => was.prefix.length + sumTo(before, i);
	if (!runs || was.prefix !== doc.prefix || was.suffix !== doc.suffix) {
		return { runs: null, old: was.prefix + before.pieces.join('') + was.suffix };
	}
	const tops = doc.children;
	const out: Run[] = [];
	const add = (at: number, now: number, removed: number, inserted: number) => {
		const typed =
			typedEnd && typedEnd.block >= now && typedEnd.block < now + inserted
				? piecesOf(tops, now, typedEnd.block).join('').length + typedEnd.offset
				: null;
		const old = before.pieces.slice(2 * at, 2 * (at + removed)).join('');
		const insert = piecesOf(tops, now, now + inserted).join('');
		out.push({ from: start(at), to: start(at + removed), insert, old, typed, exact: null });
	};
	let grown = 0;
	for (const run of runs) {
		add(run.at, run.at + grown, run.removed, run.inserted);
		grown += run.inserted - run.removed;
	}
	// The last block, which any write may rewrite, where no run took it.
	const last = before.lengths.length - 1;
	if (last >= 0 && !runs.some((run) => last >= run.at && last < run.at + run.removed)) {
		let now = last;
		for (const run of runs) if (run.at + run.removed <= last) now += run.inserted - run.removed;
		const insert = piecesOf(tops, now, now + 1).join('');
		if (insert !== before.pieces[2 * last] + before.pieces[2 * last + 1]) add(last, now, 1, 1);
	}
	out.sort((a, b) => a.from - b.from);
	return { runs: exact ? withExact(out, exact) : out, old: '' };
}

/** `runs` holding the write's own changes, each run its share; as they were where one falls
 *  outside every run. */
function withExact(runs: Run[], exact: readonly ByteChange[]): Run[] {
	let i = 0;
	const held = runs.map((run) => {
		const own: ByteChange[] = [];
		for (; i < exact.length && exact[i].from >= run.from && exact[i].to <= run.to; i++) {
			const { from, to, insert } = exact[i];
			own.push({ from: from - run.from, to: to - run.from, insert });
		}
		return { ...run, exact: own };
	});
	return i === exact.length ? held : runs;
}

/** The writes' changes in the bytes before the first: each write cut to its smallest, then
 *  composed in turn. */
function changesOf(writes: readonly Capture[], after: () => string): readonly Change[] {
	// A write that couldn't say and wasn't the edit's own (a load) starts the document over.
	let from = 0;
	for (let i = 0; i < writes.length - 1; i++) if (!writes[i].runs) from = i + 1;
	let out: ByteChange[] = [];
	// Writes wholly below every change so far, as Replace All writes bottom-up, the lowest last.
	const below: ByteChange[][] = [];
	const merged = () => [...below.splice(0).reverse().flat(), ...out];
	for (const write of writes.slice(from)) {
		const changes = smallestOf(write, after);
		if (changes.length === 0) continue;
		const floor = (below.at(-1) ?? out)[0]?.from ?? Infinity;
		if (changes[changes.length - 1].to <= floor) below.push(changes);
		else out = composeChanges(merged(), changes);
	}
	return merged();
}

function smallestOf(write: Capture, after: () => string): ByteChange[] {
	if (!write.runs) return writeChanges(write.old, after(), null, null, lineKey);
	const out: ByteChange[] = [];
	for (const run of write.runs) {
		for (const { from, to, insert } of writeChanges(
			run.old,
			run.insert,
			run.exact,
			run.typed,
			lineKey
		))
			out.push({ from: run.from + from, to: run.from + to, insert });
	}
	return out;
}
