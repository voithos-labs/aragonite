/**
 * A claim an editor's inline construct makes on one character: what the parse asks at a trigger
 * before its own reading. An editor's inline table (`inline-table.ts`) holds them in order.
 */
import type { InlineNode } from '../../nodes';

/** Inspect `raw` at `pos` (the trigger) within `[pos, end)`. Return a node with `start === pos`
 *  and `pos < node.end <= end` to claim that span, or `null` to leave the trigger literal. */
export interface InlineHandler {
	/** The characters a claim starts with; the first is the trigger. */
	prefix: string;
	recognizer(raw: string, pos: number, end: number, range: ClaimRange): InlineNode | null;
}

/** What a claim may ask of the range the parse is reading. */
export interface ClaimRange {
	/** What `make` returned the first time `key` asked in this range: where a search ahead keeps what
	 *  it found, so many openers cost one search. */
	once<T>(key: object, make: () => T): T;
	/** `[from, to)` read as inline content of its own: nothing in it pairs with anything outside. */
	inlinesOf(from: number, to: number): InlineNode[];
}

const BUILT_IN_TRIGGERS = new Set(['\\', '`', '&', '\n', '*', '_', '~', '[', ']', '!', '<']);

/** Whether the parse reads `char` itself, so a claim on it needs a longer prefix. */
export const isBuiltInTrigger = (char: string) => BUILT_IN_TRIGGERS.has(char);
