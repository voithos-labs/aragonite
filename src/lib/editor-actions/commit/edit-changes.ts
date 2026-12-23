/**
 * What each write replaced, for an `edit` listener's `changes`, kept only while one listens. As a
 * write announces, the record of the bytes before it says where each run it reported started and
 * the tree gives the blocks it put in, so a write costs its runs; a write that couldn't say costs
 * its old text's length. The changes handed out are worked out when read.
 */
import type { DocumentView } from '../../core/node-views';
import { piecesOf, sumTo } from '../../tree-operations/top-level-starts';
import {
	changesWithin,
	composeChanges,
	invertChanges,
	writeChanges,
	type ByteChange
} from '../../tree-operations/byte-changes';
import { lineKey } from '../../schema/line-keys';
import type { Change } from '../../core/change';
import type { HeardWrite, KeptStarts } from './kept-starts';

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
	return {
		listen() {
			listeners++;
			let counted = true;
			return () => {
				if (counted) listeners--;
				counted = false;
				// A write whose `edit` nobody is left to hear isn't part of the next one's.
				if (listeners === 0) pending = [];
			};
		},
		listening: () => listeners > 0,
		heard(write, doc) {
			if (listeners > 0) pending.push(captured(write, doc));
		},
		take(after) {
			const writes = pending;
			pending = [];
			let read: readonly Change[] | null = null;
			return () => (read ??= changesOf(writes, after));
		}
	};
}

/** One write's smallest changes, in the bytes before it, and the write that undoes them. */
export interface WriteAndUndo {
	changes: ByteChange[];
	undo: ByteChange[];
}

/** Hears each write from the call on, as `followChanges` hands it over; returns the way out. */
export type FollowWrites = (heard: (read: () => WriteAndUndo) => void) => () => void;

/** Hands `heard` each write ahead of every `edit` listener, as a call that works its changes out,
 *  once for all who follow it, and is good until the next write. Returns the way out. */
export function followChanges(
	of: {
		starts: Pick<KeptStarts, 'follow'>;
		doc(): DocumentView;
		/** The text the write left. */
		after(): string;
	},
	heard: Parameters<FollowWrites>[0]
): () => void {
	return of.starts.follow({
		heard(write) {
			const own = captured(write, of.doc());
			heard(() => workedOut(own, of.after));
		},
		readsBefore: () => true,
		readsChanges: () => true
	});
}

// ── Internal ─────────────────────────────────────────────────────────────────

const captures = new WeakMap<HeardWrite, Capture>();

/** `write` captured once, for the `edit` listeners and all who follow it. */
function captured(write: HeardWrite, doc: DocumentView): Capture {
	let own = captures.get(write);
	if (!own) captures.set(write, (own = capture(write, doc)));
	return own;
}

/** `own`'s smallest changes and their undo, cut at the first read; `after` is the text it left. */
function workedOut(own: Capture, after: () => string): WriteAndUndo {
	if (!own.made) {
		const changes = smallestOf(own, after);
		// Each change sits inside one run, so the bytes it replaced are that run's.
		const slice = (from: number, to: number) => {
			const run = own.runs?.find((each) => each.from <= from && to <= each.to);
			return run ? run.old.slice(from - run.from, to - run.from) : own.old.slice(from, to);
		};
		own.made = { changes, undo: invertChanges(changes, { slice }) };
	}
	return own.made;
}

/** One write: each run it changed with the bytes the run replaced, or, where it couldn't say, the
 *  whole text before it. */
interface Capture {
	runs: Run[] | null;
	old: string;
	/** What it changed, once a reader asked. */
	made?: WriteAndUndo;
}

interface Run extends ByteChange {
	old: string;
	/** Where typed text ends in `insert`. */
	typed: number | null;
	/** The write's own changes inside the run, counted from its start. */
	exact: readonly ByteChange[] | null;
}

function capture({ runs, before, was, exact, typedEnd }: HeardWrite, doc: DocumentView): Capture {
	if (!before) return { runs: [], old: '' };
	const start = (i: number) => was.prefix.length + sumTo(before, i);
	if (!runs || was.prefix !== doc.prefix || was.suffix !== doc.suffix) {
		return { runs: null, old: was.prefix + before.pieces.join('') + was.suffix };
	}
	const tops = doc.children;
	const spans: [at: number, now: number, removed: number, inserted: number][] = [];
	let grown = 0;
	for (const run of runs) {
		spans.push([run.at, run.at + grown, run.removed, run.inserted]);
		grown += run.inserted - run.removed;
	}
	// The last block, which any write may rewrite, where no run took it.
	const last = before.lengths.length - 1;
	if (last >= 0 && !runs.some((run) => last >= run.at && last < run.at + run.removed)) {
		let now = last;
		for (const run of runs) if (run.at + run.removed <= last) now += run.inserted - run.removed;
		const insert = piecesOf(tops, now, now + 1).join('');
		if (insert !== before.pieces[2 * last] + before.pieces[2 * last + 1])
			spans.push([last, now, 1, 1]);
	}
	spans.sort((a, b) => a[0] - b[0]);
	// A write's own changes may cross from one run into the next, so they read over every run as one.
	if (exact && spans.length > 1) {
		const [[at, now], [lastAt, lastNow, removed, inserted]] = [spans[0], spans[spans.length - 1]];
		spans.splice(0, Infinity, [at, now, lastAt + removed - at, lastNow + inserted - now]);
	}
	const out: Run[] = [];
	for (const [at, now, removed, inserted] of spans) {
		const typed =
			typedEnd && typedEnd.block >= now && typedEnd.block < now + inserted
				? piecesOf(tops, now, typedEnd.block).join('').length + typedEnd.offset
				: null;
		const old = before.pieces.slice(2 * at, 2 * (at + removed)).join('');
		const insert = piecesOf(tops, now, now + inserted).join('');
		out.push({ from: start(at), to: start(at + removed), insert, old, typed, exact: null });
	}
	if (exact && out[0]) out[0].exact = changesWithin(exact, out[0].from, out[0].to);
	return { runs: out, old: '' };
}

/** The writes' changes in the bytes before the first: each write cut to its smallest, then
 *  composed in turn. */
function changesOf(writes: readonly Capture[], after: () => string): readonly Change[] {
	// A write that couldn't say and wasn't the edit's own (a load) starts the document over.
	let from = 0;
	for (let i = 0; i < writes.length - 1; i++) if (!writes[i].runs) from = i + 1;
	let out: ByteChange[] = [];
	// Writes wholly below every change so far stack uncomposed, so a lone write's touching changes
	// stay apart and trimmed, and Replace All's bottom-up writes read in linear time.
	const below: ByteChange[][] = [];
	const merged = () => [...below.splice(0).reverse().flat(), ...out];
	for (const write of writes.slice(from)) {
		const { changes } = workedOut(write, after);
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
