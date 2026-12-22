/**
 * The undo stacks beside a peer: from the first peer's write, every entry keeps a trail, its step
 * as byte changes (`docs/design/commit-and-undo.md` § Undo beside a peer). That write works each
 * entry's trail out from its snapshot, each peer's write moves every trail past itself, and each
 * of the editor's own writes goes on the front of the top's. Until then nothing is kept, and a
 * `load` or a `source` swap ends the keeping.
 */

import type { UndoEntry } from '../../undo/types';
import type { DocumentView, NodeView } from '../../core/node-views';
import {
	mapChanges,
	mapPos,
	writeChanges,
	type ByteChange
} from '../../tree-operations/byte-changes';
import { changedRuns, measured, piecesOf, topsOf } from '../../tree-operations/top-level-starts';
import { selectionBytes, selectionThrough } from '../../selection/range-bytes';
import { lineKey } from '../../schema/line-keys';
import { writeAndUndo, type DocumentEnds } from './edit-changes';
import type { FrameHistory } from './commit-frame';
import type { DocumentStamp } from './document-stamp';
import type { EditorActionsDeps } from '../deps';

export interface Trails {
	/** Before a peer's write lands: the first gives every entry on both stacks its trail. */
	beforeRemote(): void;
	/** A write through the commit frame landed: a peer's moves every trail, the editor's own goes on
	 *  the front of the top's. */
	wrote(history: FrameHistory): void;
	/** `entry` is about to be pushed: it keeps a trail while the stacks do. */
	pushing(entry: UndoEntry): void;
}

export function createTrails(
	deps: Pick<EditorActionsDeps, 'doc' | 'bytes' | 'starts' | 'undoManager' | 'stamps'>
): Trails {
	let stop: (() => void) | null = null;
	// The document the trails were first kept in: a `load` or a `source` swap ends it and the keeping.
	let sealedIn: DocumentStamp | null = null;
	let ends: DocumentEnds = { prefix: '', suffix: '' };
	let last: ReturnType<typeof writeAndUndo> | null = null;

	const stacks = () => deps.undoManager.getStacks();

	function sealed(): boolean {
		if (stop && !sealedIn?.live) {
			stop();
			stop = last = sealedIn = null;
		}
		return stop !== null;
	}

	function seal(): void {
		const both = stacks();
		const live = deps.bytes.measured();
		for (const stack of [both.undo, both.redo]) {
			let above: Text = { ...live.doc, tops: topsOf(live) };
			for (let i = stack.length - 1; i >= 0; i--) {
				const { snapshot } = stack[i];
				const revert = revertBetween(above, snapshot);
				stack[i].trail = { revert: revert.length ? [revert] : [], selection: null, moved: false };
				above = { ...snapshot, tops: snapshot.children };
			}
		}
		sealedIn = deps.stamps.current();
		ends = { prefix: deps.doc.prefix, suffix: deps.doc.suffix };
		stop = deps.starts.follow({
			heard(write) {
				const was = ends;
				ends = { prefix: deps.doc.prefix, suffix: deps.doc.suffix };
				last = writeAndUndo(write, deps.doc, was, () => deps.bytes.source());
			},
			readsBefore: () => true,
			readsChanges: () => true
		});
	}

	return {
		beforeRemote() {
			if (!sealed()) seal();
		},
		wrote(history) {
			const write = last?.();
			last = null;
			if (!sealed() || !write) return;
			if (history !== 'remote') {
				const top = deps.undoManager.peekUndo();
				if (top?.trail && write.undo.length > 0) top.trail.revert.unshift(write.undo);
				return;
			}
			const both = stacks();
			moveStack(both.undo, write.changes);
			moveStack(both.redo, write.changes);
		},
		pushing(entry) {
			if (sealed()) entry.trail = { revert: [], selection: null, moved: false };
		}
	};
}

/** A document's text as its ends and top-level blocks. */
type Text = DocumentEnds & { tops: readonly NodeView[] };

/** The write that turns `from` into `to`: each run of blocks they don't share, cut to the bytes
 *  that differ. The two share every block a write left alone, so the runs are short. */
function revertBetween(from: Text, to: DocumentView): ByteChange[] {
	const out: ByteChange[] = [];
	if (from.prefix !== to.prefix) out.push({ from: 0, to: from.prefix.length, insert: to.prefix });
	let at = from.prefix.length;
	let block = 0;
	let grown = 0;
	const textOf = (tops: readonly NodeView[], start: number, end: number) =>
		piecesOf(tops, start, end).join('');
	for (const run of changedRuns(from.tops, to.children)) {
		at += textOf(from.tops, block, run.at).length;
		const old = textOf(from.tops, run.at, run.at + run.removed);
		const now = textOf(to.children, run.at + grown, run.at + grown + run.inserted);
		for (const change of writeChanges(old, now, null, null, lineKey))
			out.push({ from: at + change.from, to: at + change.to, insert: change.insert });
		at += old.length;
		block = run.at + run.removed;
		grown += run.inserted - run.removed;
	}
	at += textOf(from.tops, block, from.tops.length).length;
	if (from.suffix !== to.suffix)
		out.push({ from: at, to: at + from.suffix.length, insert: to.suffix });
	return out;
}

/** Every trail of `stack`, top first, moved past `changes`, a peer's write on the text the top
 *  applies to; carried down past each entry's parts, it reaches the next in that one's bytes. */
function moveStack(stack: readonly UndoEntry[], changes: readonly ByteChange[]): void {
	let past = changes;
	for (let i = stack.length - 1; i >= 0; i--) {
		const { trail, snapshot, selection } = stack[i];
		if (!trail) continue;
		if (!trail.moved) {
			trail.selection = selectionBytes(measured(snapshot), selection);
			trail.moved = true;
		}
		const parts: ByteChange[][] = [];
		for (const part of trail.revert) {
			const moved = mapChanges(part, past, 'past');
			past = mapChanges(past, part, 'changes');
			if (moved.length > 0) parts.push(moved);
		}
		trail.revert = parts;
		if (trail.selection)
			trail.selection = selectionThrough(trail.selection, (at, assoc) => mapPos(at, past, assoc));
	}
}
