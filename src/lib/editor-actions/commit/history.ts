/**
 * Undo and redo: capture the current state for the opposite stack, put the entry back, restore its
 * selection. A snapshot shares the live tree's nodes, so a restore marks the tree shared again; a
 * snapshot read under another grammar has its bytes read again instead of installed. Nothing
 * writes while an entry is installed (G1.156).
 */

import { rendered } from '../../rendered';
import type { HistoryActions } from '../../action-contracts';
import type { UndoEntry } from '../../undo/types';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { checkSnapshotIntegrity } from '../../invariants/snapshot-integrity';
import { checkInstalledEntry, checkTrailInstalled } from '../../invariants/history-install';
import { composedRevert } from '../../undo/trail';
import { admitsHistoryRequest, startsAlone } from './reading-write-gate';
import { installReading, tookTreeBytes } from './byte-splice';
import { selectionAtBytes, selectionBytes, type SelectionBytes } from '../../selection/range-bytes';
import { emitEdit, NOTHING_REPLACED, type ReplacedBlocks } from './emit-edit';
import type { EditorActionsDeps, UndoController } from '../deps';
import { grammarStamp, sameGrammar } from './grammar-stamp';
import { captureChange, changeAfter } from './change-record';
import { serialize } from '../../core/serializer';
import { changedBytes, changesBetween, invertChanges } from '../../tree-operations/byte-changes';
import type { Change } from '../../core/change';
import { runsOf, spliceReading, type SpliceReading } from '../../tree-operations/byte-splice';
import {
	changedRun,
	measured,
	topsOf,
	type Measured,
	type TopLevelChange
} from '../../tree-operations/top-level-starts';
import { assertRestoredUnderGrammar } from '../../invariants/install';

export function createHistoryActions(
	deps: EditorActionsDeps,
	controller: UndoController
): HistoryActions {
	/** `from` is the state the restore replaces, captured for the opposite stack. */
	async function restore(entry: UndoEntry, op: 'undo' | 'redo', from: UndoEntry): Promise<void> {
		assertInvariant('snapshot-integrity', () => {
			const violation = checkSnapshotIntegrity(entry);
			return violation && { ...violation, message: `${op}: ${violation.message}` };
		});
		// Before the swap itself, so a caret placement waiting across it sees the new counter
		// whichever side of the document write its scroll-into-view finishes on.
		deps.caretLanding.noteTreeSwap();
		const generation = deps.caretLanding.generation();
		// Firm: a peer's change made from the undo's `edit` lands after the check below, even past an
		// undo started inside this one.
		const release = deps.holds.hold(true);
		try {
			// The caret move below blurs blocks, and a block that repairs itself on blur would write.
			const expected = await deps.stamps.duringHistorySwap(() => install(entry, op, from));
			// Unless a later undo, redo or `source` swap has replaced the document since.
			if (deps.caretLanding.generation() !== generation) return;
			if (expected !== null)
				assertInvariant('trail-install', () => checkTrailInstalled(op, expected, deps.doc));
			if (!entry.trail?.moved)
				assertInvariant('history-install', () => checkInstalledEntry(op, entry.snapshot, deps.doc));
		} finally {
			release();
		}
	}

	/** Resolves, in a dev build, to the text an entry with a trail must leave. */
	async function install(
		entry: UndoEntry,
		op: 'undo' | 'redo',
		from: UndoEntry
	): Promise<string | null> {
		deps.sharing.markSnapshotTaken();
		// The standing range addresses the outgoing tree; read during the render below, its path
		// could name another block in the incoming one.
		deps.selectionState.dropForDocumentSwap();
		const capture = deps.drafts.watching() ? captureChange(deps.doc, null) : null;
		const { trail } = entry;
		const before = trail ? deps.bytes.source() : '';
		const revert = trail ? composedRevert(trail) : null;
		const kept = !trail?.moved && sameGrammar(entry.grammar, grammarStamp(deps.reading.grammar));
		// Read before the write's window opens, where a read would measure again.
		const reading = kept ? null : readingFor((text) => revert ?? snapshotChanges(entry, text));
		const { caret, replaced } = deps.starts.duringWrite(() => {
			const installed = kept
				? putBack(entry, from)
				: readAgain(reading, trail?.moved ? trail.selection : snapshotCaret(entry));
			if (!kept && !trail?.moved)
				assertRestoredUnderGrammar(deps.doc.children, deps.reading.grammar, entry.grammar);
			if (capture) deps.drafts.record(changeAfter(deps.doc, capture, null, null));
			return revert ? { ...installed, exact: revert } : installed;
		});
		// A peer's write may land once the install ends, so the entry for the other stack is in bytes
		// before its `edit` is heard.
		if (revert)
			from.trail = { revert: [invertChanges(revert, before)], selection: null, moved: false };
		const selection = caret();
		// Before the awaits below, so a host that loads another document meanwhile never hears
		// this undo after its own swap.
		emitEdit(deps, { op, path: [], timestamp: Date.now() }, replaced);
		// The wait belongs to the document swap above, not to the restore: the new tree must
		// render before the selection restore can scroll to or address anything in it.
		await rendered();
		// Into view, not held: a caret the undo put off screen comes to the nearest edge, and one
		// already on screen stays where it is.
		const outcome = selection
			? await deps.caretLanding.restore(selection, { reveal: 'into-view' })
			: 'unresolvable';
		// An entry can name an index its own snapshot never had, and the restore then declines. Clear
		// here and announce it, since the swap already dropped the range without a notification.
		if (outcome === 'unresolvable') {
			deps.selectionState.batch(() => {
				deps.selectionState.clear();
				deps.selectionState.announceSelection();
			});
		}
		return revert && devChecksOn ? changedBytes(before, 0, before.length, revert) : null;
	}

	/** The entry's snapshot, installed as it stands: the editor still reads the grammar it was read under. */
	function putBack(entry: UndoEntry, from: UndoEntry): Installed {
		const before = devChecksOn ? new Set(deps.doc.children) : null;
		deps.setDoc({ ...entry.snapshot, children: [...entry.snapshot.children] });
		deps.setBlockIds(entry.blockIds);
		if (before) {
			const swapped = deps.doc.children.filter((top) => !before.has(top));
			assertRestoredUnderGrammar(swapped, deps.reading.grammar, entry.grammar);
		}
		// The whole tree swaps, and naming the nodes that changed would walk it. No write runs
		// between two snapshots, so the blocks they share by identity kept their bytes.
		const to = entry.snapshot.children;
		return {
			caret: () => entry.selection,
			replaced: 'unknown',
			touched: () => [changedRun(from.snapshot.children, to, to)]
		};
	}

	/** The live document read again with `changesOf` its text made; null when they change nothing. */
	function readingFor(changesOf: (text: string) => Change[]): Reread | null {
		const read = (): Reread | null => {
			const before = deps.bytes.source();
			const was = deps.bytes.measured();
			const reading = spliceReading(was, before, changesOf(before), deps.reading.grammar);
			return reading && { reading, was };
		};
		const first = read();
		// A reading off a record the tree has left is made again; the record is forgotten by then.
		return first && !tookTreeBytes(deps, first.reading) ? read() : first;
	}

	/** `read` installed: the blocks the undo leaves alone keep their nodes, and the caret goes to the
	 *  bytes it held. */
	function readAgain(read: Reread | null, caret: SelectionBytes | null): Installed {
		const replaced = read ? installReading(deps, read.reading, topsOf(read.was)) : NOTHING_REPLACED;
		return {
			caret: () => caret && selectionAtBytes(deps.bytes.measured(), caret),
			replaced,
			touched: () => (read ? runsOf(read.reading.windows) : [])
		};
	}

	// An open draft or a drawing's save commits as a step this undo takes back (G1.246); the typing
	// batch ends, so the next keystroke snapshots the restored tree, not an entry on the other stack.
	async function beginHistorySwap(): Promise<void> {
		const top = deps.undoManager.peekUndo();
		deps.drafts.closeAll('undo');
		deps.caretMemory.forget();
		controller.flushDebouncedCheckpoint();
		// A draft's step renders first, so its block repaints when the undo takes the edit back.
		if (deps.undoManager.peekUndo() !== top) await rendered();
	}

	return {
		async requestUndo(): Promise<void> {
			if (!startsAlone(deps, { kind: 'undo' }) || !admitsHistoryRequest(deps, 'undo')) return;
			await beginHistorySwap();
			// Check the stack before capturing: captureCurrentState marks the whole tree as
			// shared with a snapshot, forcing the next edit to copy its path first.
			if (!deps.undoManager.canUndo) return;
			const from = controller.captureCurrentState();
			const entry = deps.undoManager.undo(from);
			if (!entry) return;
			await restore(entry, 'undo', from);
		},

		async requestRedo(): Promise<void> {
			if (!startsAlone(deps, { kind: 'redo' }) || !admitsHistoryRequest(deps, 'redo')) return;
			await beginHistorySwap();
			if (!deps.undoManager.canRedo) return;
			const from = controller.captureCurrentState();
			const entry = deps.undoManager.redo(from);
			if (!entry) return;
			await restore(entry, 'redo', from);
		}
	};
}

/** The changes that turn `text` into the bytes of `entry`'s snapshot, which was read under another
 *  grammar. */
function snapshotChanges(entry: UndoEntry, text: string): Change[] {
	return changesBetween(text, serialize(entry.snapshot));
}

/** The bytes `entry`'s selection names in its snapshot, which nobody keeps starts for. */
const snapshotCaret = (entry: UndoEntry) =>
	selectionBytes(measured(entry.snapshot), entry.selection);

/** A reading of the live document, and the document it was read from. */
interface Reread {
	reading: SpliceReading;
	was: Measured;
}

/** An undo entry installed: where its caret goes, asked once the install is announced, the blocks
 *  the install replaced, and the runs of top-level blocks it changed. */
interface Installed {
	caret(): UndoEntry['selection'] | null;
	replaced: ReplacedBlocks;
	touched(): TopLevelChange[];
}
