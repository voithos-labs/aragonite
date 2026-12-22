/**
 * The remote write: changes another editor made, written exactly as given (`applyChanges`). Each
 * is cut to the bytes that differ and written as one byte splice with no undo entry, heard as
 * `edit` with the caller's `origin`. A call whose changes don't fit the current bytes throws and
 * writes nothing, and one made while a write is open throws too. One made while the editor holds
 * waits, in call order, and lands when the hold ends or a public write starts
 * (`docs/design/commit-and-undo.md` § Remote writes).
 */

import { untrack } from 'svelte';
import { rendered } from '../../rendered';
import { docPathFrom } from '../../core/coordinate-spaces';
import type { WaitedWrite } from '../../action-contracts';
import { splitsSurrogatePair } from '../../core/lines';
import { splitsLineEndingPair } from '../../core/line-ending-pairs';
import {
	changedBytes,
	changesBetween,
	mapChanges,
	mapPos,
	trimmedChange,
	type ByteChange
} from '../../tree-operations/byte-changes';
import type { Change } from '../../core/change';
import type { OpDescriptor } from '../../schema/operations';
import type { CompositionTracker } from '../../browser/composition';
import { rangeRead, type DocumentBytes } from '../../selection/range-bytes';
import { emitCommitError, type EditorEvents } from '../../editor-events';
import type { UndoController } from '../deps';

/** A peer's changes waiting for the editor, in the bytes every change before them leaves. */
export interface WaitingChange {
	readonly changes: readonly ByteChange[];
	land(): void;
}

/** When a peer's changes may land: never while a write is open, and only once every hold ends.
 *  A public write takes what waits first (`take`), unless an undo or redo is installing. */
export interface WriteHolds {
	/** Runs `write` as an open write, until its `edit` is announced. */
	opened<T>(write: () => T): T;
	isOpen(): boolean;
	held(): boolean;
	/** Holds peer changes until the returned call; a `firm` hold keeps `take` from landing them. */
	hold(firm: boolean): () => void;
	wait(change: WaitingChange): void;
	waiting(): readonly WaitingChange[];
	/** Lands what waits, unless a write is open or a firm hold runs. */
	take(): void;
	/** Drops what waits: the document it was made for is gone. */
	drop(): void;
}

export function createWriteHolds(): WriteHolds {
	let open = false;
	let held = 0;
	let firm = 0;
	let queue: WaitingChange[] = [];
	const holds: WriteHolds = {
		opened(write) {
			const was = open;
			open = true;
			try {
				return write();
			} finally {
				open = was;
			}
		},
		isOpen: () => open,
		held: () => held > 0,
		hold(isFirm) {
			held++;
			if (isFirm) firm++;
			let released = false;
			return () => {
				if (released) return;
				released = true;
				held--;
				if (isFirm) firm--;
				if (held === 0) holds.take();
			};
		},
		wait: (change) => void queue.push(change),
		waiting: () => queue,
		take() {
			while (!open && firm === 0 && queue.length > 0) queue.shift()!.land();
		},
		drop() {
			queue = [];
		}
	};
	return holds;
}

export interface RemoteWritesDeps {
	controller: Pick<UndoController, 'commitSource'>;
	holds: WriteHolds;
	events: EditorEvents;
	/** The document's bytes now. */
	source(): string;
	composition: Pick<CompositionTracker, 'live' | 'subscribe'>;
	/** The bytes of the top-level block holding the open composition, or of the whole document
	 *  where it can't be told; null with none open. */
	composing(): { from: number; to: number } | null;
}

export function createRemoteWrites(deps: RemoteWritesDeps) {
	const { holds } = deps;
	// What waited on a composition that wrote nothing of its own lands once it has ended and rendered.
	deps.composition.subscribe(() => {
		if (!deps.composition.live()) void rendered().then(() => holds.take());
	});
	return {
		apply(changes: readonly Change[], origin: unknown): void {
			if (holds.isOpen()) throw new Error('aragonite: applyChanges was called inside a write');
			// Checked against the bytes the changes waiting before it leave, which it lands after.
			const text = holds
				.waiting()
				.reduce((was, { changes }) => changedBytes(was, 0, was.length, changes), deps.source());
			const narrowed = fitted(text, changes).flatMap((change) => trimmedChange(text, change, null));
			if (narrowed.length === 0) return;
			const land = () =>
				// Untracked, so a host's effect that calls it doesn't subscribe to the document it writes.
				untrack(
					() =>
						void deps.controller.commitSource({
							changes: narrowed,
							exact: () => narrowed,
							caret: 'keep',
							op: { kind: 'applyChanges' },
							snapshot: { path: docPathFrom([0]), offset: 0 },
							history: 'remote',
							origin,
							reveal: 'mount'
						})
				);
			const composing = untrack(deps.composing);
			// A word being composed is the browser's until it ends, so a write reaching its block waits.
			const reaches =
				composing !== null &&
				narrowed.some(({ from, to }) => from <= composing.to && to >= composing.from);
			if (holds.waiting().length === 0 && !holds.held() && !reaches) return land();
			holds.wait({
				changes: narrowed,
				// An undo started inside another's `edit` installs past a firm hold and can move the bytes;
				// a change that then doesn't fit them is dropped and reported.
				land: () => {
					try {
						fitted(deps.source(), narrowed);
					} catch (error) {
						return emitCommitError(deps.events, { error, op: 'applyChanges' });
					}
					land();
				}
			});
		}
	};
}

export interface OverWaitingDeps {
	holds: WriteHolds;
	bytes: DocumentBytes;
	controller: Pick<UndoController, 'commitSource'>;
}

/** A local write made while peer changes wait (a composition's own): they land first, then its
 *  change, moved past them, joins the typing burst. Null when nothing waits or it can't be placed. */
export function writeOverWaiting(
	deps: OverWaitingDeps,
	write: WaitedWrite,
	op?: OpDescriptor
): Promise<boolean> | null {
	const waiting = deps.holds.waiting().slice();
	if (waiting.length === 0) return null;
	// One run from the first byte that differs to the last, the bytes between kept in it.
	const [own] = changesBetween(write.before, write.after);
	// A line break inside a nested block takes its container's prefix, which plain bytes don't carry.
	if (!own || (write.path.length > 1 && own.insert.includes('\n'))) return null;
	const end = own.from + own.insert.length;
	const outside = write.caret < own.from ? write.caret : write.caret - end + own.to;
	const caretAt: { byte: number | null } = { byte: null };
	const read = rangeRead(deps.bytes, [write.path], (layout) => {
		const from = layout.byteOf(write.path, own.from);
		const to = layout.byteOf(write.path, own.to);
		caretAt.byte = layout.byteOf(write.path, outside);
		return from === null || to === null ? null : { from, to };
	});
	if (!read || caretAt.byte === null) return null;
	deps.holds.take();
	// Moved past what landed only: a change a firm hold kept waiting lands later, and G1.351 names it.
	const left = new Set(deps.holds.waiting());
	let changes: ByteChange[] = [{ ...read.range, insert: own.insert }];
	let caret = caretAt.byte;
	for (const past of waiting) {
		if (left.has(past)) break;
		changes = mapChanges(changes, past.changes, 'past');
		caret = mapPos(caret, past.changes);
	}
	const inOwn = write.caret >= own.from && write.caret <= end && changes.length > 0;
	const at = inOwn ? changes[0].from + (write.caret - own.from) : mapPos(caret, changes);
	return deps.controller.commitSource({
		changes,
		caret: { at, holds: 'text' },
		op: op ?? { kind: 'updateContent', detail: { length: write.after.length } },
		snapshot: { path: write.path, offset: write.began },
		history: 'join-typing'
	});
}

/** `changes` as plain changes to `text`, or a throw naming the first that doesn't fit: each must be
 *  whole characters inside it, in order, none overlapping the one before. */
function fitted(text: string, changes: readonly Change[]): ByteChange[] {
	let end = 0;
	return changes.map(({ from, to, insert }, i) => {
		const fits =
			Number.isInteger(from) &&
			Number.isInteger(to) &&
			end <= from &&
			from <= to &&
			to <= text.length &&
			typeof insert === 'string' &&
			![from, to].some((at) => splitsLineEndingPair(text, at) || splitsSurrogatePair(text, at));
		if (!fits) throw new RangeError(`aragonite: applyChanges change ${i} doesn't fit the document`);
		end = to;
		return { from, to, insert };
	});
}
