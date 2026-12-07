/**
 * Pure fence grammar for the `:::name` directive, framework-free and CST-free: the opener and
 * closer lines, and how many colons a body needs so no line of it closes the fence.
 */

import { escalateTerminatorRun } from '../terminator-escalation';

// ── Opener / closer ───────────────────────────────────────────────────────────

export type DirectiveTier = 'container' | 'leaf' | 'text';

export interface DirectiveFence {
	tier: Exclude<DirectiveTier, 'text'>;
	/** 2 = leaf, ≥3 = container. */
	colonCount: number;
	/** Charset `[A-Za-z][A-Za-z0-9-]*`; no underscore. */
	name: string;
	/** Verbatim remainder of the line incl. its leading separator; no trailing newline. */
	info: string;
}

// The `s` flag lets the info string run to the line's end over a line separator (U+2028),
// which the line splitter keeps inside a line.
const OPENER = /^(:{2,})([A-Za-z][A-Za-z0-9-]*)(.*)$/s;

export function matchDirectiveOpener(lineText: string): DirectiveFence | null {
	const match = OPENER.exec(lineText);
	if (!match) return null;
	const colonCount = match[1].length;
	return {
		tier: colonCount === 2 ? 'leaf' : 'container',
		colonCount,
		name: match[2],
		info: match[3]
	};
}

/** `raw` with its opener line's name set to `name`; as it stands when its first line opens no fence. */
export function withDirectiveName(raw: string, name: string): string {
	return raw.replace(/^(:{2,})[A-Za-z][A-Za-z0-9-]*/, (_, colons: string) => colons + name);
}

const COLON = 0x3a;

// Char-scan, not `new RegExp` per call: this runs inside the parser's per-line loop and
// must not allocate.
export function isDirectiveCloser(lineText: string, openColonCount: number): boolean {
	let count = 0;
	while (count < lineText.length && lineText.charCodeAt(count) === COLON) count++;
	return count >= openColonCount && count === lineText.length;
}

/** The colon count needed to wrap `body`: one past its longest whole-line colon run, never below
 *  `minimum`, so no body line reads as the container's closer on reparse. */
export function escalatedColonCount(body: string, minimum: number): number {
	// A closer line is colons end to end, so its own length IS the run.
	return escalateTerminatorRun(body, minimum, (text, required) =>
		isDirectiveCloser(text, required) ? text.length : null
	);
}
