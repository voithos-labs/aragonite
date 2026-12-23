/**
 * The editor's own record of its top-level blocks, kept across writes: each block's two strings,
 * so where it starts and what it holds are one reading. Each write says which blocks it changed,
 * and only those are read again. A write that can't say forgets the record, and the next question
 * reads every block once. Nothing is read until a position or a save asks, so a document nobody
 * asks about pays nothing. From a write's first change to the tree until it announces, the record
 * is behind the tree, so a read there is answered from a fresh measure and fails a dev build.
 * `duringWrite` is the one way into that window, so no writer can leave it open or open a second.
 * A write that named too few blocks leaves the record wrong with nothing to say so: `vouch`
 * compares the blocks a caller is about to take with the tree, and a save reads the tree itself.
 * Apart from the bytes, a plain list of the blocks themselves follows the same writes from its first
 * read, so an undo push copies a plain array rather than the `$state` list.
 */

import { untrack } from 'svelte';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import type { DocumentView, NodeView } from '../../core/node-views';
import { serialize } from '../../core/serializer';
import { checkKeptStarts, checkKeptTops } from '../../invariants/kept-starts';
import { perfEnabled, recordTextRead } from '../../perf/instruments';
import {
	applyChanges,
	applyTopChanges,
	blockBytes,
	copyTops,
	holdsBytes,
	measured,
	piecesOf,
	startsOver,
	type BlockBytes,
	type Measured,
	type TopLevelChange
} from '../../tree-operations/top-level-starts';
import type { ByteChange } from '../../tree-operations/byte-changes';

/** What a write says it changed: its runs of top-level blocks, in document order, asked only
 *  while the record is measured or a follower listens; null, or a null answer, when the write
 *  can't say. */
export type ChangedRuns = (() => readonly TopLevelChange[] | null) | null;

/** What a follower hears of each announced write. */
export interface HeardWrite extends WrittenChanges {
	/** The runs it changed, in document order; null where it can't say. */
	readonly runs: readonly TopLevelChange[] | null;
	/** The record as it stood before the write, where it was measured: read it in `heard`, since
	 *  the record moves on from it. */
	readonly before: BlockBytes | null;
	/** The text around the blocks before the write. */
	readonly was: DocumentEnds;
}

/** A document's text around its blocks. */
export interface DocumentEnds {
	prefix: string;
	suffix: string;
}

/** What a write knows of its own bytes, asked only while a follower reads changes. */
export interface WrittenChanges {
	/** Its own changes, in the bytes before it; null where it doesn't know them. */
	readonly exact?: readonly ByteChange[] | null;
	/** Where a keystroke's typed text ends: a top-level block and an offset into its blank lines
	 *  and bytes. */
	readonly typedEnd?: { block: number; offset: number } | null;
}

/** One reader that follows the writes, from the first it hears. */
export interface WriteFollower {
	heard(write: HeardWrite): void;
	/** Whether it reads the record in `heard`, which keeps the record measured before each write. */
	readsBefore(): boolean;
	/** Whether it reads what each write changed, so a write works out its own changes. */
	readsChanges?(): boolean;
}

/** What a write hands back: the runs it changed, or `unchanged` when the tree stands as it did. */
export interface Written extends WrittenChanges {
	touched: ChangedRuns | 'unchanged';
}

export interface KeptStarts {
	/** The document as it stands, with its starts. Read it again after a write: a pair held across
	 *  one stays true only where the write put in a new list, as the byte splice's own does. */
	read(): Measured;
	/** Whether a position has been asked for since the record last forgot. */
	isMeasured(): boolean;
	/** Whether a write's runs are read: the record is measured, or the list of nodes is kept. */
	readsRuns(): boolean;
	/** Whether a follower reads what each write changed. */
	changesRead(): boolean;
	/** Whether the record holds, for top-level blocks `[from, to]`, the bytes the tree holds: asked
	 *  before bytes read off the record leave it. When not, the record is forgotten and reported. */
	vouch(from: number, to: number): boolean;
	/** The document's text read off the tree, never off the record; a record that held other
	 *  bytes is forgotten and reported. Asked only while every write has announced. */
	saved(): string;
	/** The document's text as the record holds it, joined once per read pair: what a gesture works
	 *  its bytes out from, which `vouch` then compares with the tree. Never what a save writes. */
	source(): string;
	/** Whether the tree may hold bytes no announcement covers: a write is open, or one threw and
	 *  none has announced since. Whatever is kept of the document steps aside while it holds. */
	unannounced(): boolean;
	/** Whether a write is open now, from before its first change until it announces. */
	writing(): boolean;
	/** Runs one write to the tree, then announces what it touched; one opened inside another throws
	 *  first. A throw counts the tree unannounced until the next write announces. */
	duringWrite<T extends Written>(write: () => T): T;
	/** Tells `follower` of every write from here on, before the record moves past it, until the
	 *  returned call. */
	follow(follower: WriteFollower): () => void;
}

/** A run wider than this forgets the record, so no write measures more than a few hundred blocks. */
const WIDEST_RUN = 512;

/** `announce` tells the editor its bytes changed (the content version), once the record has moved.
 *  `report` hears a record found holding bytes the tree doesn't, in production too. */
export function createKeptStarts(
	doc: () => DocumentView,
	announce: () => void,
	report: (error: Error) => void
): KeptStarts {
	let kept: BlockBytes | null = null;
	// The tree's top-level nodes as a plain list, kept apart from the bytes from the first read of
	// it, so an undo push copies a plain array; `topsFor` is the tree's list it copies.
	let tops: NodeView[] | null = null;
	let topsFor: readonly NodeView[] | null = null;
	let view: Measured | null = null;
	let joined: { of: Measured; text: string } | null = null;
	let open = false;
	let threw = false;
	// The list is replaced, never changed in place: a follower may let go as it hears.
	let followers: readonly WriteFollower[] = [];

	const misused = (message: string) =>
		assertInvariant('kept-starts-current', () => ({ code: 'kept-starts-misused', message }));
	const unannounced = () => open || threw;
	// Nothing vouches for the rollback of a write that threw, so the record goes with it.
	const forget = () => {
		kept = view = joined = tops = null;
		threw = true;
	};
	// A write named too few of the blocks it changed. The next read measures the tree again.
	const stale = (message: string) => {
		kept = view = joined = tops = null;
		assertInvariant('kept-starts-current', () => ({ code: 'kept-starts-stale', message }));
		report(new Error(`aragonite: ${message}`));
	};
	/** Moves the record past a write's runs, or forgets it when the write can't say. */
	const place = (runsOf: ChangedRuns, { exact, typedEnd }: WrittenChanges, was: DocumentEnds) => {
		threw = false;
		view = joined = null;
		if (!kept && !tops && followers.length === 0) return;
		const runs = runsOf?.() ?? null;
		// One object for every follower, so what one works out of a write the next needn't.
		const write: HeardWrite = { runs, before: kept, was, exact, typedEnd };
		for (const follower of followers) follower.heard(write);
		if (tops) keepTops(tops, runs);
		if (!kept) return;
		if (!runs || runs.some((run) => run.inserted > WIDEST_RUN)) {
			kept = null;
			return;
		}
		const record: BlockBytes = kept;
		untrack(() => {
			applyChanges(doc(), record, runs);
			if (devChecksOn && !perfEnabled()) {
				assertInvariant('kept-starts-current', () => checkKeptStarts(record.pieces, doc(), runs));
			}
		});
	};
	/** Moves the list past a write's runs; a write that can't say drops it. */
	const keepTops = (list: NodeView[], runs: readonly TopLevelChange[] | null) => {
		if (!runs) return void (tops = null);
		untrack(() => {
			applyTopChanges(doc(), list, runs);
			topsFor = doc().children;
			if (devChecksOn && !perfEnabled()) {
				assertInvariant('kept-tops-current', () => checkKeptTops(list, doc(), runs));
			}
		});
	};
	/** The list for the document as it stands, read off the tree the first time; none in a write,
	 *  where the tree may already be ahead of what the write will announce. */
	const currentTops = (): readonly NodeView[] | undefined => {
		if (listsTree()) return tops!;
		if (unannounced()) return undefined;
		return untrack(() => (tops = copyTops((topsFor = doc().children))));
	};
	// A list set in its place, or a block put in, with no write announced leaves the copy behind.
	const listsTree = () =>
		tops !== null && untrack(() => topsFor === doc().children && tops!.length === topsFor.length);
	const inWrite = () => {
		if (devChecksOn && open) misused('a position was read between a write and its announcement');
		return unannounced();
	};
	/** The pair for the document as it stands, which every read of the record starts from: one
	 *  the tree has left by a block is forgotten, and reported, before anything is served. */
	const current = (): Measured => {
		if (kept && kept.lengths.length !== doc().children.length) {
			const message = 'the document changed its blocks with no write announced';
			if (devChecksOn) misused(message);
			kept = view = joined = tops = null;
			report(new Error(`aragonite: ${message}`));
		}
		return (view ??= pinned());
	};
	// Off the tree, not the kept list, so a fresh measure trusts no write's runs.
	const measure = (of: Measured) => (kept = blockBytes(of.doc.children));
	const pinned = (): Measured => {
		const at = { ...doc() };
		let own: BlockBytes | undefined;
		const lengths = (): BlockBytes => {
			if (view === made && kept) return kept;
			// Untracked, so a reactive reader subscribes to the content version and not to every block.
			return untrack(() => {
				// A view kept past the next announcement measures its own document, once.
				if (view !== made) return (own ??= blockBytes(at.children));
				return inWrite() ? blockBytes(at.children) : measure(made);
			});
		};
		const made: Measured = {
			doc: at,
			starts: startsOver(at, lengths),
			tops: () => (view === made ? currentTops() : undefined)
		};
		return made;
	};

	return {
		read: () => untrack(() => (inWrite() ? measured(doc()) : current())),
		isMeasured: () => kept !== null,
		readsRuns: () => kept !== null || tops !== null,
		changesRead: () => followers.some((f) => f.readsChanges?.()),
		vouch: (from, to) =>
			untrack(() => {
				if (!kept || unannounced() || holdsBytes(kept, doc().children, from, to)) return true;
				stale(`the kept bytes of blocks ${from} to ${to} are not the document's`);
				return false;
			}),
		saved: () =>
			untrack(() => {
				const now = current();
				// The tree's own list, never the kept one, since a save is the check on every kept reading.
				const list = now.doc.children;
				recordTextRead();
				const fresh = piecesOf(list, 0, list.length);
				const was = kept?.pieces;
				if (was && !(was.length === fresh.length && fresh.every((s, i) => s === was[i])))
					stale('a save read bytes the kept record did not hold');
				return now.doc.prefix + fresh.join('') + now.doc.suffix;
			}),
		source: () =>
			untrack(() => {
				if (unannounced()) return serialize(doc());
				const now = current();
				if (joined?.of !== now) {
					const { pieces } = kept ?? measure(now);
					joined = { of: now, text: now.doc.prefix + pieces.join('') + now.doc.suffix };
				}
				return joined.text;
			}),
		unannounced,
		writing: () => open,
		duringWrite(write) {
			// The outer write would publish over the inner one's bytes (G1.211).
			if (open) throw new Error('aragonite: a write started inside another write');
			if (!listsTree()) tops = null;
			// A follower reading the bytes as they stood needs them read before the tree changes.
			if (!kept && followers.some((f) => f.readsBefore())) {
				untrack(() => measure(current()));
			}
			const was = untrack(() => ({ prefix: doc().prefix, suffix: doc().suffix }));
			open = true;
			try {
				const written = write();
				if (written.touched !== 'unchanged') {
					place(written.touched, written, was);
					announce();
				} else {
					// The bytes stand, but the write may have left copies in the tree's slots, so
					// every list read before it goes.
					view = joined = tops = null;
				}
				return written;
			} catch (err) {
				forget();
				throw err;
			} finally {
				open = false;
			}
		},
		follow(follower) {
			followers = [...followers, follower];
			return () => {
				followers = followers.filter((each) => each !== follower);
			};
		}
	};
}
