/**
 * A claim an editor's inline construct makes on one character: what the parse asks at a trigger
 * before its own reading. An editor's inline table (`inline-table.ts`) holds them in order.
 */
import type { InlineNode } from '../../nodes';
import type { EnclosingSides } from './enclosed';

/** Inspect `raw` at `pos` (the trigger) within `[pos, end)`. Return a node with `start === pos`
 *  and `pos < node.end <= end` to claim that span, or `null` to leave the trigger literal. */
export interface InlineHandler {
	/** The characters a claim starts with; the first is the trigger. */
	prefix: string;
	recognizer(raw: string, pos: number, end: number): InlineNode | null;
	/** A construct that encloses text: the scan finds its closing side, and `recognizer` goes unasked. */
	encloses?: EnclosingSides;
}

const BUILT_IN_TRIGGERS = new Set(['\\', '`', '&', '\n', '*', '_', '~', '[', ']', '!', '<']);

/** Whether the parse reads `char` itself, so a claim on it needs a longer prefix. */
export const isBuiltInTrigger = (char: string) => BUILT_IN_TRIGGERS.has(char);
