/**
 * The caret memory's record at a hidden edge: what overrides the edge rule, where a letter takes the
 * format of the character before the caret (`docs/design/live-mode.md` § 4.2). The edge resolver in
 * `edge-seat.ts` is the one reader; this module also says which keys end the record.
 */

import { BARE_MODIFIER_KEYS, caretEdgeKey, isCharacterKey } from '../schema/keybindings';

/**
 * `outside` puts the next letter outside every construct whose hidden run the caret touches: a fresh
 * start (Enter, a click past a line's end) or a typed closer. An offset is the stop the caret means
 * at an edge that has one on each side, which an arrow, a line-edge key or a click picks.
 */
export type EdgeAffinity = 'outside' | PinnedOffset;

/** One boundary of the caret's screen position. Every write ends it, where an insertion made
 *  `outside` leaves that standing, and the resolver ignores one the caret's position doesn't hold. */
export interface PinnedOffset {
	readonly offset: number;
	/** The construct there encloses no text and is marked to go: the next delete takes it. */
	readonly marked?: true;
}

/** Whether `side` marks an empty construct, for the next delete to take. */
export const marksEmpty = (side: EdgeAffinity | null): boolean =>
	typeof side === 'object' && side?.marked === true;

/** Which way a key steps across a code chip's border (`edge-step.ts`): only a plain ArrowLeft or
 *  ArrowRight, since Shift extends a range, Ctrl and Alt jump a word and Meta jumps the line. */
export function edgeStepDirection(
	e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>
): 'backward' | 'forward' | null {
	if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return null;
	if (e.key === 'ArrowRight') return 'forward';
	return e.key === 'ArrowLeft' ? 'backward' : null;
}

/** Where a key lands the caret: one character over or at its line's edge, and the side it comes
 *  from. */
export interface EdgeArrival {
	to: 'character' | 'line';
	from: 'left' | 'right';
}

/** Where a plain arrow or a line-edge key can land the caret at a construct's edge; null for any
 *  other key. */
export function edgeArrival(
	e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>
): EdgeArrival | null {
	const edge = caretEdgeKey(e);
	if (edge?.to === 'line' && !edge.extend) {
		return { to: 'line', from: edge.side === 'end' ? 'right' : 'left' };
	}
	const direction = edgeStepDirection(e);
	return direction && { to: 'character', from: direction === 'backward' ? 'right' : 'left' };
}

/** What a keydown does to the record: a navigation key moves the caret, any other key that isn't
 *  typing or a modifier changes the text another way, and both end it. */
export type CaretKeyAction = 'preserve' | 'navigate' | 'reset';

/** Pure on the key, so the matrix is testable without a DOM or a memory instance. */
export function classifyCaretKey(key: string): CaretKeyAction {
	switch (key) {
		case 'ArrowLeft':
		case 'ArrowRight':
		case 'ArrowUp':
		case 'ArrowDown':
		case 'PageUp':
		case 'PageDown':
		case 'Home':
		case 'End':
			return 'navigate';
		// A soft keyboard or an IME names no key; its text follows on `beforeinput`, which reads it.
		case 'Unidentified':
		case 'Process':
			return 'preserve';
	}
	// Bare modifiers come from the key-combination parser, which knows AltGraph. A printable key
	// preserves because the typing path reads the record later in this same keydown.
	return BARE_MODIFIER_KEYS.includes(key) || isCharacterKey(key) ? 'preserve' : 'reset';
}
