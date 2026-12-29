/**
 * What the editor remembers about the caret beyond its offset: the sticky column (the x a run of
 * Up/Down arrows keeps), the edge record (what overrides the character-before rule at a hidden edge),
 * the pending marks (the formats a toggle promised the next insertion), the pending break and the
 * held space. They share one lifetime: a keydown updates them through `noteKey`, and any other caret
 * move calls `forget`, which drops them all at once.
 */

import type { EditorX } from '../core/coordinate-spaces';
import { classifyStickyKey } from './sticky-column';
import { classifyCaretKey, type EdgeAffinity } from './edge-affinity';
import { createPendingMarks, type BlockPendingMarks } from './pending-marks';
import { createPendingBreak, type BlockPendingBreak } from './pending-break.svelte';
import { createHeldSpace, type HeldSpaceView } from './held-space';
import { createTypedRun, type TypedRunRecord } from './typed-run';
import {
	createInsertionRecords,
	insertionStart,
	type HeldInsertion,
	type InsertionPlacement,
	type InsertionRecord,
	type PreviewInsertion
} from './next-insertion';
import type { AnyCommandId } from '../schema/command-id';
import { BLOCK_MOVE_COMMAND_IDS } from '../schema/commands';
import { caretEdgeKey, type EdgeKeys } from '../schema/keybindings';
import {
	isInteractionTraceEnabled,
	traceStickyCapture,
	traceStickyReset
} from '../debug/interaction-trace';

/** The part of a keydown the classifiers read: one past its handler's `neverACommand`, so it
 *  names its key. */
export type CaretKey = EdgeKeys & Pick<KeyboardEvent, 'key'>;

export interface CaretMemory {
	/** The editor-relative x a vertical move aims for, or null outside an Up/Down run. */
	column(): EditorX | null;
	/** The record the edge resolver reads at a hidden edge; null leaves the character-before rule. */
	side(): EdgeAffinity | null;
	/** The record as the key now handled found it, which `noteKey` may have ended since. */
	sideAtKey(): EdgeAffinity | null;
	/** Whether the caret's last move was a navigation key (an arrow, Page, Home, End), not a click,
	 *  a write or a command. */
	arrivedByKey(): boolean;
	/** Whether the caret's last move was a removal's landing, where the removed bytes left it. */
	arrivedByRemoval(): boolean;
	/** The marks a toggle at a collapsed caret promised the next insertion in a block; a toggle
	 *  ends a held space instead when it is that space's own construct's chord. */
	readonly pendingMarks: { forBlock(block: object): BlockPendingMarks };
	/** The line Shift+Enter at a block's end opened; `noteKey` leaves it, since the text block's
	 *  own keys decide which of them end it. */
	readonly pendingBreak: { forBlock(block: object): BlockPendingBreak };
	/** The space typed at a hidden closer while the caret still means inside; anything that names
	 *  a side ends it, a format toggle included, which leaves the construct. */
	readonly heldSpace: { forBlock(block: object): HeldSpaceView };
	/** What was typed so far, while a marker it finished holds the caret past it. */
	readonly typedRun: Omit<TypedRunRecord, keyof InsertionRecord>;
	/** Takes what the next insertion in `block` spends, with the caret's side and what the block does
	 *  to an insertion (`placement`), so a route that forgets the memory can spend them. */
	holdInsertion(block: object, placement?: InsertionPlacement): HeldInsertion;
	/** What `holdInsertion` would make of an insertion, read without spending or keeping anything. */
	previewInsertion(block: object, placement?: InsertionPlacement): PreviewInsertion;
	/** Grows each time what the memory answers changes, a write taking or letting go of a record
	 *  included (which asks for no paint), for a reader that caches an answer. */
	changeCount(): number;

	/** Classify a keydown; `command` is the chord's meaning at the focused block, so a rebound chord
	 *  reads as what it does. Without `measureX` (a caller holding a range) the column is kept. */
	noteKey(e: CaretKey, command: AnyCommandId | null, measureX?: () => EditorX | null): void;
	/** A committed keystroke: the next byte follows the one just typed. */
	noteTyping(): void;
	/** The caret was put down where a removal left it, after the landing forgot the rest. */
	noteRemovalLanding(): void;
	/** The next letter types outside every construct at the caret's hidden edge, until the caret
	 *  moves: a fresh start (Enter, a click past a line's end) or a typed closer. */
	noteOutside(): void;
	/** The caret means the stop at `offset` (`edge-step.ts`): the next byte lands there. Called
	 *  instead of `noteKey` where a press moved the stop and not the caret. */
	pin(offset: number, marked?: true): void;
	/** Key `e` lands the caret at a code chip's edge, where the next byte goes at `offset`; noting
	 *  `e` records it, and the resolver reads it once the caret is there. */
	pinOnArrival(e: CaretKey, offset: number | null): void;
	/** Record a column a surface measured itself on the way out (the table, which has no caret
	 *  of its own at the moment it leaves). Keeps a column already held. */
	captureColumn(x: EditorX): void;
	/** A caret move that is not a key: a click, a paste, an undo, a document swap, a blur. */
	forget(): void;
}

export interface CaretMemoryDeps {
	/** Hears every change to what the memory answers, and nothing else; it may write no reactive
	 *  state, since the memory forgets during teardown. */
	onChange?: () => void;
}

export function createCaretMemory(deps: CaretMemoryDeps = {}): CaretMemory {
	let column: EditorX | null = null;
	let changes = 0;
	let side: EdgeAffinity | null = null;
	let arrival: 'key' | 'removal' | null = null;
	let arriving: { key: CaretKey; offset: number } | null = null;
	let keyed: { key: CaretKey; side: EdgeAffinity | null } | null = null;
	const pendingMarks = createPendingMarks();
	const pendingBreak = createPendingBreak();
	const heldSpace = createHeldSpace();
	const typedRun = createTypedRun();
	// Everything the next insertion spends, in the order each applies: the marks wrap the inserted
	// text before the open line's break goes in ahead of it. A new kind of record is one more entry.
	const records = createInsertionRecords([pendingMarks, pendingBreak, heldSpace, typedRun]);

	function dropColumn(): void {
		// Runs on nearly every keystroke, so the enabled check short-circuits first.
		if (isInteractionTraceEnabled() && column !== null) traceStickyReset();
		column = null;
	}

	function captureColumn(x: EditorX): void {
		if (column !== null || !Number.isFinite(x)) return;
		column = x;
		traceStickyCapture(x);
	}

	function changed(): void {
		changes++;
		deps.onChange?.();
	}

	// Promised marks and a held space belong to one side of the caret, a typed run to its spot.
	function settleSide(next: EdgeAffinity | null, key: CaretKey | null = null): void {
		if (!key) keyed = null;
		const moved = !sameSide(side, next);
		side = next;
		const own = [pendingMarks, heldSpace, typedRun];
		const ended = own.map((record) => records.end(record)).includes(true);
		if (ended || moved) changed();
	}

	// The write's own reset ends the side with the letter it placed, so a second letter would join
	// the construct the first one stayed out of.
	function stayingOutside(held: HeldInsertion): HeldInsertion {
		let inserted = false;
		return {
			...held,
			spend: (before, edit, caret) => {
				inserted = insertionStart(before, edit) !== null;
				return held.spend(before, edit, caret);
			},
			finish: (written) => {
				held.finish(written);
				if (!inserted || !written || side !== null) return;
				side = 'outside';
				changed();
			}
		};
	}

	return {
		column: () => column,
		side: () => side,
		sideAtKey: () => side ?? keyed?.side ?? null,
		arrivedByKey: () => arrival === 'key',
		arrivedByRemoval: () => arrival === 'removal',
		pendingMarks: {
			forBlock: (block) => ({
				toggle: (kind) => {
					// The held construct's own chord is the way out of it; another chord pends its
					// mark past it, as at any caret.
					const ownChord = heldSpace.holdsInside(kind);
					records.end(heldSpace);
					records.end(typedRun);
					if (!ownChord) pendingMarks.toggle(block, kind, records.holds(pendingMarks));
					changed();
				},
				end: () => {
					if (records.end(pendingMarks, block)) changed();
				}
			})
		},
		pendingBreak: {
			forBlock: (block) => {
				const lines = pendingBreak.forBlock(block);
				return {
					lines: lines.lines,
					at: lines.at,
					open: (line) => {
						lines.open(line);
						changed();
					},
					end: () => {
						if (records.end(pendingBreak, block)) changed();
					}
				};
			}
		},
		heldSpace: {
			forBlock: (block) => {
				const view = heldSpace.forBlock(block);
				return {
					...view,
					passCloser: (next) => {
						const passed = view.passCloser(next);
						if (passed) changed();
						return passed;
					}
				};
			}
		},
		typedRun,
		holdInsertion: (block, placement) => {
			const held = records.hold(block, side, placement);
			return side === 'outside' ? stayingOutside(held) : held;
		},
		previewInsertion: (block, placement) => records.preview(block, side, placement),
		changeCount: () => changes + records.holdChanges(),
		pinOnArrival: (e, offset) => {
			arriving = offset === null ? null : { key: e, offset };
		},
		noteKey: (e, command, measureX) => {
			// A keydown is noted twice, by the cross-block dispatch and by the block, so the pin
			// stays with its own event.
			if (keyed?.key !== e) keyed = { key: e, side };
			const landing = arriving?.key === e ? arriving.offset : null;
			if (landing === null) arriving = null;
			// A block move leaves the caret where it was; the move's own commit forgets the memory.
			if (command !== null && BLOCK_MOVE_COMMAND_IDS.has(command)) return;

			// Cmd+Up and Cmd+Down jump to an edge as Mod+Home does, so they end the column too.
			const columnAction = caretEdgeKey(e) ? 'reset' : classifyStickyKey(e.key);
			if (columnAction === 'reset') dropColumn();
			// A held column needs no measure, and measuring at a soft wrap asks the browser, which resets
			// the column Firefox keeps for its own next arrow.
			else if (columnAction === 'capture' && column === null) {
				const x = measureX?.();
				if (x !== null && x !== undefined) captureColumn(x);
			}

			const keyAction = classifyCaretKey(e.key);
			// A preserved key left the caret where it was: the chord that pends a mark and the
			// character that spends it both preserve, so neither may clear the marks.
			if (keyAction === 'preserve') return;
			arrival = keyAction === 'navigate' ? 'key' : null;
			settleSide(keyAction === 'navigate' && landing !== null ? { offset: landing } : null, e);
		},
		noteTyping: () => {
			dropColumn();
			arrival = null;
			settleSide(null);
		},
		noteRemovalLanding: () => {
			arrival = 'removal';
		},
		noteOutside: () => {
			arrival = null;
			settleSide('outside');
		},
		pin: (offset, marked) => {
			arrival = 'key';
			settleSide(marked ? { offset, marked } : { offset });
		},
		captureColumn,
		forget: () => {
			dropColumn();
			arrival = null;
			settleSide(null);
			if (records.end()) changed();
		}
	};
}

/** Whether two sides name the same one, a pinned offset by its value. */
function sameSide(a: EdgeAffinity | null, b: EdgeAffinity | null): boolean {
	if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
		return a.offset === b.offset && a.marked === b.marked;
	}
	return a === b;
}
