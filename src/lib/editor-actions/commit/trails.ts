/**
 * The undo stacks beside a peer: from the first peer's write that finds a step to undo, every entry
 * keeps a trail, its step as byte changes (`docs/design/commit-and-undo.md` § Undo beside a peer).
 * That write seals each entry from its snapshot, each peer's write moves every trail past itself,
 * and each of the editor's own writes goes on the front of the top's. Until then nothing is kept,
 * and once both stacks are empty again the keeping stops.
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
import type { EditorActionsDeps } from '../deps';

export interface Trails {
	/** Before a peer's write lands: the first that finds a step seals both stacks. */
	beforeRemote(): void;
	/** A write through the commit frame landed: a peer's moves every trail, the editor's own goes on
	 *  the front of the top's. */
	wrote(history: FrameHistory): void;
	/** `entry` is about to be pushed: it keeps a trail while the stacks do. */
	pushing(entry: UndoEntry): void;
}

export function createTrails(
	deps: Pick<EditorActionsDeps, 'doc' | 'bytes' | 'starts' | 'undoManager'>
): Trails {
	let stop: (() => void) | null = null;
	let ends: DocumentEnds = { prefix: '', suffix: '' };
	let last: ReturnType<typeof writeAndUndo> | null = null;

	const stacks = () => deps.undoManager.getStacks();
	const empty = ({ undo, redo }: ReturnType<typeof stacks>) => undo.length + redo.length === 0;

	function unseal(): void {
		stop?.();
		stop = last = null;
	}

	function seal(both: ReturnType<typeof stacks>): void {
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
			const both = stacks();
			if (empty(both)) unseal();
			else if (!stop) seal(both);
		},
		wrote(history) {
			const write = last?.();
			last = null;
			if (!stop || !write) return;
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
			if (!stop) return;
			if (empty(stacks())) unseal();
			else entry.trail = { revert: [], selection: null, moved: false };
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
