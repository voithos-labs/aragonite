// The open link card's target: where the construct starts, or the range a create wraps, held as
// bytes so it follows every write and is lost only to one inside it; a captured node would point
// at moved bytes, since every commit rebuilds the inline tree.

import type { LinkTarget } from '../blocks/text/link-at-point';
import type { SelectionState } from '../../selection/selection-state.svelte';
import { rangeHolder } from '../../selection/held-selection';
import type { BlockSpan, HeldPlace } from '../../selection/range-bytes';

/** The create gesture's target: the raw range a commit would wrap. A range, not a construct,
 *  since the document holds nothing until Enter writes it, so Escape has nothing to clean up. */
export type CreateLinkTarget = BlockSpan;

export interface LinkCardState {
	getTarget(): LinkTarget | null;
	/** Set and `getTarget()` are mutually exclusive: one card, one target. */
	getCreateTarget(): CreateLinkTarget | null;
	/** Zero for a click, a fresh number for each keyboard entry; the card focuses its field when
	 *  it changes, which also covers `Mod+K` on a card already open. */
	getFocusEpoch(): number;
	/** A fresh number for each entry, so the card starts over only when it opens again. */
	getEntry(): number;
	/** Whether a write landed inside the target, which the card closes on. */
	lost(): boolean;
	/** Positioned beside a live caret; the document keeps focus. The click gesture.
	 *  False when `canOpen` refused and no card opened. */
	open(target: LinkTarget): boolean;
	/** Opened and focused, so the focus trap and Escape's caret restore both apply. The chord
	 *  gesture. False when `canEnter` refused. */
	enter(target: LinkTarget): boolean;
	/** Entered over the range a commit would wrap. False when `canOpenCreate` refused. */
	enterCreate(target: CreateLinkTarget): boolean;
	close(): void;
}

export interface LinkCardOptions {
	/** Runs on every entry path before the card takes the screen: the caret snapshot lives here
	 *  rather than at each caller, so the next entry path cannot forget it. */
	onOpen: () => void;
	/** For a click: a live selection, native or the editor's cross-block range, is a gesture an
	 *  unasked-for card must not interrupt or write over. */
	canOpen: () => boolean;
	/** For the chord, looser than the click's by exactly one case: the entry resolves the
	 *  construct from the selection itself, so a range it allows is the card's own bytes. */
	canEnter: () => boolean;
	/** For create: requires the selection `canOpen` forbids, since the range is the target. All
	 *  three checks refuse a range across blocks. */
	canOpenCreate: () => boolean;
	/** Holds a target's bytes while the card shows; null where they name none. */
	hold: (span: BlockSpan) => HeldPlace<BlockSpan> | null;
}

/** The three entry checks over the editor's selection. A range across blocks refuses all three;
 *  a range inside one block, the editor's or the browser's, is one a create wraps. */
export function linkCardGates(
	selection: Pick<SelectionState, 'ownsRange' | 'rangeInOneBlock'>,
	onOpen: () => void,
	hold: LinkCardOptions['hold']
): LinkCardOptions {
	const spansBlocks = () => selection.ownsRange && !selection.rangeInOneBlock;
	return {
		onOpen,
		hold,
		canOpen: () => rangeHolder(selection) === null,
		canEnter: () => !spansBlocks(),
		canOpenCreate: () => selection.rangeInOneBlock || rangeHolder(selection) === 'browser'
	};
}

export function createLinkCardState(options: LinkCardOptions): LinkCardState {
	let held = $state.raw<{ edit: boolean; place: HeldPlace<BlockSpan> } | null>(null);
	let focusEpoch = $state(0);
	let entries = 0;
	let entry = $state(0);
	// One object while the bytes stay put, so a reader re-runs only when the target moves.
	let last: BlockSpan | null = null;
	const now = $derived.by(() => {
		const next = held?.place.now() ?? null;
		return (last = next && last && sameSpan(next, last) ? last : next);
	});

	function take(span: BlockSpan, edit: boolean, admits: () => boolean): boolean {
		if (!admits()) return false;
		const place = options.hold({ ...span, path: [...span.path] });
		if (!place) return false;
		const was = now;
		held?.place.release();
		// The same target again keeps the card, and what its fields hold.
		if (!was || held?.edit !== edit || !sameSpan(was, span)) entry++;
		held = { edit, place };
		options.onOpen();
		return true;
	}

	const seat = (next: LinkTarget, admits: () => boolean) =>
		take({ path: next.path, start: next.sourceStart, end: next.sourceStart }, true, admits);

	return {
		getTarget: () => (held?.edit && now ? { path: now.path, sourceStart: now.start } : null),
		getCreateTarget: () => (held && !held.edit ? now : null),
		getFocusEpoch: () => focusEpoch,
		getEntry: () => entry,
		lost: () => held !== null && now === null,
		open: (next) => {
			if (!seat(next, options.canOpen)) return false;
			focusEpoch = 0;
			return true;
		},
		enter: (next) => {
			if (!seat(next, options.canEnter)) return false;
			focusEpoch = ++entries;
			return true;
		},
		enterCreate: (next) => {
			if (!take(next, false, options.canOpenCreate)) return false;
			focusEpoch = ++entries;
			return true;
		},
		close: () => {
			held?.place.release();
			held = null;
		}
	};
}

const sameSpan = (a: BlockSpan, b: BlockSpan) =>
	a.start === b.start && a.end === b.end && a.path.join() === b.path.join();
