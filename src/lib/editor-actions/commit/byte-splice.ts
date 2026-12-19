/**
 * The byte splice: the commit for an edit that decided its bytes before touching the tree. It makes
 * the byte changes, plus a closing line under any opener they write that a block below would close,
 * reads the top-level blocks they reach again, and lands the caret at a byte of the new bytes. No
 * list fix-up or open-tail step runs (`docs/design/commit-and-undo.md` § The byte splice). Another
 * editor's changes are written exactly as given, with no closer and no break dropped.
 */

import type { CstNode } from '../../core/nodes';
import type { NodeView } from '../../core/node-views';
import type { BlockComponent } from '../../block-component';
import type { SourceSplice, SpliceCaret } from '../../action-contracts';
import type { ScopedOpDescriptor } from '../../schema/operations';
import { docPathFrom } from '../../core/coordinate-spaces';
import {
	runsOf,
	spliceReading,
	withWindows,
	type SpliceReading,
	type SpliceWindow
} from '../../tree-operations/byte-splice';
import type { ByteChange } from '../../tree-operations/byte-changes';
import {
	applyStructuralChangeToIdsRefs,
	replaceReadBack,
	type StructuralChange
} from '../../tree-operations/structural-change';
import { byteOfLeaf } from '../../tree-operations/container-offsets';
import { topsOf } from '../../tree-operations/top-level-starts';
import { readCurrentSelection } from '../../selection/native-bridge';
import type { BlockReach } from './change-record';
import { landingAt } from '../../selection/range-bytes';
import { replaceRefs } from '../../block-lists/child-refs';
import { assertIdsInLockstep, assertSpliceReadsBack } from '../../invariants/install';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkSplicedChangesClosed, closedSplice } from '../../tree-operations/spliced-openers';
import { offsetPastClosers } from '../../tree-operations/written-openers';
import type { EditorActionsDeps } from '../deps';
import type { CommitArgs } from './structural-commit';
import type { ReplacedBlocks } from './emit-edit';

export function createByteSplice(
	deps: EditorActionsDeps,
	__commit: (args: CommitArgs) => Promise<boolean>
): (splice: SourceSplice) => Promise<boolean> {
	return (splice) => {
		const { grammar } = deps.reading;
		const remote = splice.history === 'remote';
		// Read before the write, so the check after it still reads the document as it stood.
		let was = deps.bytes.measured();
		const before = deps.bytes.source();
		let changes = splice.changes;
		let reading: SpliceReading | null = null;
		let windows: SpliceWindow[] = [];
		let caret: SpliceCaret | null = null;
		// Until the read finds the first window, the event names the block the snapshot sits in.
		const op: ScopedOpDescriptor = {
			eventPath: docPathFrom([splice.snapshot.path[0] ?? 0]),
			...splice.op
		};
		let saved: {
			children: CstNode[];
			ids: readonly string[];
			refs: (BlockComponent | undefined)[];
		} | null = null;
		let replaced: ReplacedBlocks = 'unknown';
		return __commit({
			entry: 'commitSource',
			snapshot: splice.snapshot,
			op,
			history: splice.history ?? 'entry',
			origin: splice.origin,
			removal: splice.removal,
			exact: splice.exact,
			reach: () => reachOf(windows),
			discardIfNoop: true,
			// Inside the frame, so a block opener that throws on the new bytes fails the write.
			prepare: () => {
				const closed = remote
					? exactly(splice.changes)
					: closedSplice(was, before, splice.changes, grammar);
				const { closers } = closed;
				changes = closed.changes;
				reading = closed.reading;
				// The record already reported what it found, so the write is refused with no second error;
				// another editor's changes, which nobody would make again, fail out loud.
				if (reading && !tookTreeBytes(deps, reading)) {
					if (remote) throw new Error('aragonite: applyChanges read a document out of step');
					return false;
				}
				windows = reading?.windows ?? [];
				if (remote && caretRead(deps, windows)) deps.caretMemory.forget();
				if (!('eventPath' in splice.op)) op.eventPath = docPathFrom([windows[0]?.at ?? 0]);
				// Measured in the caller's bytes, then past the dropped breaks and the closers, so a caret
				// inside a write stays in front.
				const named =
					splice.caret === 'keep' ? caretKept(deps, splice.changes, windows) : splice.caret;
				const gone = (at: number) => closed.dropped.filter((byte) => byte < at).length;
				caret = named && { ...named, at: offsetPastClosers(named.at - gone(named.at), closers) };
				return true;
			},
			apply: () => {
				if (!reading) return false;
				saved = { children: deps.doc.children, ids: deps.blockIds, refs: [...deps.blockRefs] };
				replaced = installReading(deps, reading, topsOf(was));
				// A range the editor holds names the blocks just replaced; the landing puts the caret down.
				if (deps.selectionState.ownsRange) {
					deps.selectionState.clear();
					deps.caretWriter.clear();
				}
				return true;
			},
			written: () => {
				// Re-read through the tree, whose proxies are the nodes from here on.
				const tops = placed(windows).flatMap(({ at, count }) =>
					deps.doc.children.slice(at, at + count)
				);
				return { nodes: tops, tops };
			},
			replaced: () => replaced,
			touched: () => runsOf(windows),
			check: () => {
				assertSpliceReadsBack(deps.doc.children, placed(windows), grammar);
				if (reading && !remote)
					assertInvariant('spliced-opener-closed', () =>
						checkSplicedChangesClosed(was, before, changes, reading!, grammar)
					);
			},
			rollback: () => {
				if (!saved) return;
				deps.doc.children = saved.children;
				deps.setBlockIds(saved.ids);
				replaceRefs(deps.blockRefs, saved.refs);
			},
			landing: () => caret && landingAt(deps.bytes.measured(), caret),
			reveal: splice.reveal
		});

		/** `changes` read as given. Vouching forgets a kept record found off the tree, so the read is
		 *  made once more from a fresh measure, since a peer's changes can't be asked for again. */
		function exactly(changes: readonly ByteChange[]) {
			let reading = spliceReading(was, before, changes, grammar);
			if (reading && !tookTreeBytes(deps, reading)) {
				was = deps.bytes.measured();
				reading = spliceReading(was, before, changes, grammar);
			}
			return { changes, closers: [], dropped: [] as number[], reading };
		}
	};
}

/** Whether what the editor keeps of the blocks `reading` took its bytes from is what the tree
 *  holds: asked before the reading is installed (`KeptStarts.vouch`). */
export function tookTreeBytes(
	deps: Pick<EditorActionsDeps, 'starts'>,
	reading: SpliceReading
): boolean {
	return reading.took.every(({ from, to }) => deps.starts.vouch(from, to));
}

/** The live document's top-level blocks (`tops`, a plain list of them as they stand) read again as
 *  `reading` says, ids and refs moved with them. Returns the blocks it replaced. */
export function installReading(
	deps: EditorActionsDeps,
	reading: SpliceReading,
	tops: readonly NodeView[]
): ReplacedBlocks {
	const replaced = replacedBy(tops, reading.windows);
	// A new list: on the tree's `$state` proxy every index a splice shifts is a tracked write.
	const children = withWindows(tops, reading.windows);
	const ids = [...deps.blockIds];
	const refs = [...deps.blockRefs];
	// Last window first, so each one's indices still hold.
	for (const window of [...reading.windows].reverse()) {
		// The reading gave its blocks their ids, so a window holding a long container's kept
		// children walks none of them.
		for (const block of window.blocks) deps.sharing.stamp(block);
		applyStructuralChangeToIdsRefs(changeOf(window), ids, refs);
	}
	deps.doc.children = children;
	deps.doc.suffix = reading.suffix;
	assertIdsInLockstep('byte splice', ids.length, children.length);
	deps.setBlockIds(ids);
	replaceRefs(deps.blockRefs, refs);
	return replaced;
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** The blocks `windows` take out of `tops` and put in; a window inside a container names only the
 *  run of its children read again, so a long list isn't walked whole. */
function replacedBy(tops: readonly NodeView[], windows: readonly SpliceWindow[]): ReplacedBlocks {
	const kids = (at: number) => tops[at].children ?? [];
	return {
		before: windows.flatMap(({ at, count, run }) =>
			run ? kids(at).slice(run.at, run.at + run.count) : tops.slice(at, at + count)
		),
		after: windows.flatMap(({ at, blocks, run }) => {
			if (!run) return blocks;
			const now = blocks[0].children ?? [];
			return now.slice(run.at, run.at + run.count + now.length - kids(at).length);
		})
	};
}

function changeOf({ at, count, blocks }: SpliceWindow): StructuralChange {
	if (count > 0 && blocks.length > 0) return replaceReadBack(at, count, blocks.length);
	if (blocks.length > 0) return { op: 'insert', at, count: blocks.length };
	return count > 0 ? { op: 'delete', at, count } : { op: 'noop' };
}

/** The top-level blocks the windows replace, and every one between them. */
function reachOf(windows: readonly SpliceWindow[]): BlockReach {
	const last = windows.at(-1);
	return last ? { from: windows[0].at, to: last.at + Math.max(last.count, 1) } : { from: 0, to: 0 };
}

/** The author's caret past `changes`, put back only where a window read its block again: elsewhere
 *  it stays as it is, an IME composition included. Null with no caret, or none to move. */
function caretKept(
	deps: EditorActionsDeps,
	changes: readonly ByteChange[],
	windows: readonly SpliceWindow[]
): SpliceCaret | null {
	const live = readCurrentSelection(deps.selectionState, deps.blockRefs);
	if (!live || live.focus.cellCoordinate) return null;
	if (!readsAgain(windows, live.focus.path[0]) && !deps.selectionState.ownsRange) return null;
	let at = byteOfLeaf(deps.bytes.measured(), live.focus.path, live.focus.offset);
	if (at === null) return null;
	let shift = 0;
	for (const change of changes) {
		if (at < change.from) break;
		if (at < change.to) return { at: change.from + shift + change.insert.length, holds: 'text' };
		shift += change.insert.length - (change.to - change.from);
	}
	at += shift;
	return { at, holds: 'text' };
}

/** Whether a window reads the block holding the author's caret again. */
function caretRead(deps: EditorActionsDeps, windows: readonly SpliceWindow[]): boolean {
	const top = readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus.path[0];
	return top !== undefined && readsAgain(windows, top);
}

const readsAgain = (windows: readonly SpliceWindow[], top: number) =>
	windows.some(({ at, count }) => top >= at && top < at + count);

/** Where each window's blocks stand once every window is in. */
function placed(windows: readonly SpliceWindow[]): { at: number; count: number }[] {
	let shift = 0;
	return windows.map(({ at, count, blocks }) => {
		const span = { at: at + shift, count: blocks.length };
		shift += blocks.length - count;
		return span;
	});
}
