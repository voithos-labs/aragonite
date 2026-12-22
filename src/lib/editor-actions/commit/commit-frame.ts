/**
 * The synchronous body every write to the document runs, a structural commit and a keystroke
 * written in place alike: the refusal of a write started inside another, the reading-mode check,
 * the undo entry, the write with its rollback on a throw, the dev checks over what it wrote, then
 * the content version, the gap caret and `edit`. A peer's change is refused until `edit` starts,
 * and waits while it is heard.
 */

import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { perfEnabled } from '../../perf/instruments';
import { checkNoStrandedBreak } from '../../tree-operations/stranded-breaks';
import { serialize } from '../../core/serializer';
import type { CommitSnapshotArg, UndoGrouping } from '../../action-contracts';
import type { ScopedOpDescriptor } from '../../schema/operations';
import type { CstNode } from '../../core/nodes';
import { asDocPath } from '../../core/coordinate-spaces';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import { endsOpen } from '../../tree-operations/fix-up/apply';
import { emitCommitError, toEditEvent } from '../../editor-events';
import { emitEdit, type ReplacedBlocks } from './emit-edit';
import {
	assertChangeInReach,
	assertCommitPaths,
	assertCommittedNodes,
	assertKeepsABlock,
	assertLastLineKept,
	assertListMarkerWidths,
	assertReadsBack
} from '../../invariants/install';
import { lastLineOf } from '../../invariants/open-tail';
import type { UndoManager } from '../../undo/types';
import { byteIn, captureChange, changeAfter, type BlockReach } from './change-record';
import type { ByteChange } from '../../tree-operations/byte-changes';
import { admitsPeerWrite, admitsWrite, failWrite, writeOpen } from './reading-write-gate';
import { keepOwnedNodes } from './saved-bytes';
import type { EditorActionsDeps } from '../deps';
import type { TopLevelChange } from '../../tree-operations/top-level-starts';

/** What a write hands its dev checks: `tops` are the top-level blocks holding what it wrote, so the
 *  read-back check never searches the document for them. */
export interface WrittenNodes {
	nodes: CstNode[];
	tops: CstNode[];
}

type UndoStacks = ReturnType<UndoManager['getStacks']>;

/** The undo entry a write goes into: a commit's declared grouping, `burst` for the keystroke
 *  written in place, whose typing push already made its entry, or `remote` for another editor's
 *  changes, which go into none. Neither of the last two ends a burst. */
export type FrameHistory = UndoGrouping | 'burst' | 'remote';

export interface FrameWrite {
	/** Names the write in a reading-mode refusal when there is no `op`. */
	entry: string;
	/** The `edit` event, and what an `error` names; a write with no `op` announces nothing. */
	op?: ScopedOpDescriptor;
	/** Where undo puts the caret back when nothing is focused. */
	snapshot: CommitSnapshotArg;
	/** The top-level blocks the write may change, before it; absent, every one. What the open drafts
	 *  hear is read there. */
	reach?(): BlockReach | null;
	/** Where the text a keystroke typed ends, after it: a top-level block and an offset into its
	 *  blank lines and bytes. */
	typedEnd?(): { block: number; offset: number } | null;
	/** The write's own changes, in the bytes before it, where it knows them: asked after `prepare`
	 *  and before `apply`, only while an open draft or an `edit` listener reads what it changed. */
	exact?(): readonly ByteChange[] | null;
	history: FrameHistory;
	/** What the write's `edit` carries as `origin`. */
	origin?: unknown;
	/** Works out what the write will write, before its undo entry; false when it can't, which
	 *  writes nothing. A throw fails the write as one in `apply` does. */
	prepare?(): boolean;
	/** False when the write changed nothing; `wasOpen` is whether the document ended with no final
	 *  line break before it. */
	apply(wasOpen: boolean): boolean;
	/** Unwind a write that changed nothing, as a throw would, minus the error. */
	discardIfNoop?: boolean;
	written(): WrittenNodes;
	/** The blocks the write replaced, read once it has written. */
	replaced(): ReplacedBlocks;
	/** The runs of top-level blocks holding every byte the write changed, asked once it has
	 *  written and only while the editor keeps their starts; null when the write can't say. */
	touched(): readonly TopLevelChange[] | null;
	/** The dev checks only this write can scope, run after the frame's own. */
	check?(written: WrittenNodes): void;
	/** Restores what `apply` wrote. */
	rollback(): void;
}

/** `discarded` is a `discardIfNoop` write that changed nothing: no bytes, but a commit still lands. */
export type FrameOutcome = 'refused' | 'written' | 'discarded' | 'failed';

/** What the frame needs of the undo history, which the controller owns. */
export interface FrameUndo {
	/** End the typing burst, so the next keystroke opens its own entry. */
	endTypingBurst(): void;
	/** The stacks a rollback puts back, or null when the write pushes nothing of its own. */
	stacksToRestore(history: FrameHistory): UndoStacks | null;
	/** Push the write's entry, unless it joins one already open. */
	push(snapshot: CommitSnapshotArg, history: FrameHistory): void;
	/** The write landed, before its `edit` is heard. */
	wrote(history: FrameHistory): void;
	restoreStacks(stacks: UndoStacks): void;
}

/** The `error` event for a write that already landed, such as one whose landing threw. */
export function reportWriteError(
	deps: EditorActionsDeps,
	write: Pick<FrameWrite, 'op'>,
	error: unknown
): void {
	emitCommitError(deps.events, { error, op: write.op?.kind, path: write.op?.eventPath });
}

export function createCommitFrame(
	deps: EditorActionsDeps,
	undo: FrameUndo
): (write: FrameWrite) => FrameOutcome {
	function run(write: FrameWrite): FrameOutcome {
		// Another editor's write keeps what the caret memory holds, unless it reads the caret's block
		// again (`byte-splice.ts`).
		const remote = write.history === 'remote';
		if (!remote) deps.caretMemory.forget();
		if (write.history !== 'burst' && !remote) undo.endTypingBurst();
		if (devChecksOn) {
			// `invariants` imports nothing at runtime, so the number[] to DocPath conversion is here.
			assertCommitPaths(
				deps.doc,
				asDocPath(write.snapshot.path),
				write.op?.eventPath ? asDocPath(write.op.eventPath) : null
			);
		}
		// Saved before the push, which may evict the oldest entry at the cap, so a pop won't do.
		const savedStacks = undo.stacksToRestore(write.history);
		// The trailing-line fix-up can consume the document's suffix, which no write holds.
		const savedSuffix = deps.doc.suffix;
		const owned = keepOwnedNodes(deps.sharing);
		const restore = () => {
			if (savedStacks) undo.restoreStacks(savedStacks);
			deps.doc.suffix = savedSuffix;
			write.rollback();
			// Last: a kept node is as it stood before the write, lists and all, while a collapse the
			// rollback unwinds puts back a list from part way through.
			owned.restore();
		};
		// Only while a draft is open: otherwise the write reads nothing more.
		const capture = deps.drafts.watching()
			? captureChange(deps.doc, write.reach?.() ?? null)
			: null;
		const whole = capture && devChecksOn ? captureChange(deps.doc, null) : null;
		const heard = capture !== null || deps.starts.changesRead();
		const exact = heard ? (write.exact?.() ?? null) : null;
		const own =
			capture && exact
				? { changes: exact, at: byteIn(deps.bytes.measured(), { part: capture.lo, offset: 0 }) }
				: null;
		// Not for a keystroke written in place, which keeps its block whole, nor another editor's
		// bytes, which are as it wrote them; up to the size the other whole-document checks read.
		const bytesBefore =
			devChecksOn &&
			!perfEnabled() &&
			write.history !== 'burst' &&
			!remote &&
			deps.doc.children.length <= 2000
				? serialize(deps.doc)
				: null;
		const announced = (): FrameOutcome => {
			let ended = 'written' as FrameOutcome;
			try {
				// Inside the try: the push reads the live selection through plugin block refs.
				undo.push(write.snapshot, write.history);
				const wasOpen = endsOpen(deps.doc);
				const lastLine = devChecksOn && !remote ? lastLineOf(deps.doc) : null;
				deps.starts.duringWrite(() => {
					const changed = owned.during(() => write.apply(wasOpen));
					if (write.discardIfNoop && !changed) {
						restore();
						ended = 'discarded';
						return { touched: 'unchanged' };
					}
					if (devChecksOn) {
						const written = write.written();
						assertCommittedNodes(written.nodes, deps.reading.grammar);
						if (lastLine) assertLastLineKept(deps.doc, lastLine);
						assertKeepsABlock(deps.doc, written.nodes);
						assertReadsBack(written.tops, deps.reading.grammar);
						assertListMarkerWidths(written.tops);
						write.check?.(written);
					}
					const typedEnd = heard ? (write.typedEnd?.() ?? null) : null;
					if (capture) {
						const change = changeAfter(deps.doc, capture, typedEnd, own);
						if (devChecksOn && whole) {
							assertChangeInReach(changeAfter(deps.doc, whole, null, null), change);
						}
						deps.drafts.record(change);
					}
					return { touched: () => write.touched(), exact, typedEnd };
				});
				if (bytesBefore !== null && ended === 'written')
					assertInvariant('stranded-break', () =>
						checkNoStrandedBreak(bytesBefore, serialize(deps.doc), deps.reading.grammar)
					);
			} catch (err) {
				restore();
				return failed(write, err);
			}
			return ended;
		};
		let outcome = 'written' as FrameOutcome;
		// A selection the write changes is announced once the write is, so no listener is called on
		// a half-written tree.
		deps.selectionState.batch(() => {
			outcome = announced();
		});
		if (outcome !== 'written') return outcome;
		undo.wrote(write.history);
		// A write moves what the gap caret's boundary index names; after the push, so the stored
		// entry keeps the gap.
		deps.selectionState.clearGapCaret();
		return 'written';
	}

	/** Announces a written write's `edit`, with a peer's changes made from a listener held until
	 *  every listener heard it. */
	function announce(write: FrameWrite): void {
		if (!write.op) return;
		const release = deps.holds.hold(false);
		try {
			const event = toEditEvent(write.op, write.op.eventPath, Date.now(), write.origin);
			emitEdit(deps, event, write.replaced());
		} finally {
			release();
		}
	}

	/** The write's `prepare`, run before anything is written: null when the write goes ahead. */
	function prepared(write: FrameWrite): FrameOutcome | null {
		try {
			if (!write.prepare || write.prepare()) return null;
		} catch (err) {
			stoodStill();
			return failed(write, err);
		}
		stoodStill();
		return 'refused';
	}

	// A prepare may copy the path it will write into the tree's slots. One that goes no further
	// leaves those copies, so the list read before it ends here, as it does at every write.
	const stoodStill = () => void deps.starts.duringWrite(() => ({ touched: 'unchanged' as const }));

	function failed(write: FrameWrite, err: unknown): 'failed' {
		failWrite(deps, err, write.op);
		return 'failed';
	}

	function runFrame(write: FrameWrite): FrameOutcome {
		// Its bytes are worked out already, so the frame lands nothing that waits.
		if (writeOpen(deps, write.op)) return 'failed';
		const target = write.op?.eventPath ?? write.snapshot.path;
		const op = write.op?.kind ?? write.entry;
		const admitted =
			write.history === 'remote'
				? admitsPeerWrite(deps)
				: admitsWrite(deps, op, () => blockNodeAt(deps.doc, target)?.kind);
		if (!admitted) return 'refused';
		const outcome = deps.holds.opened(() => prepared(write) ?? run(write));
		if (outcome === 'written') announce(write);
		return outcome;
	}

	return runFrame;
}
