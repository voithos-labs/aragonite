/**
 * The two sides of a construct that encloses ordinary text: found in one range, each search
 * remembered, so a line of unclosed openers costs one look for the closer.
 */
import type { PluginInlineKind } from '../../nodes';

/** What one side reads at `pos`: where it ends and its data, or null where it isn't one. */
export type SideRead = (
	raw: string,
	pos: number,
	end: number
) => { end: number; data: unknown } | null;

export interface EnclosingSide {
	readonly prefix: string;
	readonly take: SideRead;
}

export interface EnclosingSides {
	readonly kind: PluginInlineKind;
	readonly open: EnclosingSide;
	readonly close: EnclosingSide;
}

export interface Enclosed {
	/** The enclosed text, which may be empty. */
	content: { start: number; end: number };
	end: number;
	data: { open: unknown; close: unknown };
}

/** Reads the construct opening at a position. It closes at the first closing side after it, and not
 *  at all where another opening side comes first, so it never nests. */
export function enclosedReader(
	raw: string,
	end: number,
	{ open, close }: EnclosingSides
): (pos: number) => Enclosed | null {
	const nextOpen = sideFinder(raw, end, open);
	const nextClose = sideFinder(raw, end, close);
	return (pos) => {
		const opened = open.take(raw, pos, end);
		const closed = opened && nextClose(opened.end);
		if (!closed) return null;
		const other = nextOpen(opened.end);
		if (other && other.start < closed.start) return null;
		return {
			content: { start: opened.end, end: closed.start },
			end: closed.end,
			data: { open: opened.data, close: closed.data }
		};
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

interface FoundSide {
	start: number;
	end: number;
	data: unknown;
}

/** The first `side` at or after a position, the last answer kept while it still holds: the scan
 *  asks from left to right. */
function sideFinder(raw: string, end: number, { prefix, take }: EnclosingSide) {
	const searched = end < raw.length ? raw.slice(0, end) : raw;
	let from = Infinity;
	let found: FoundSide | null = null;
	return (at: number): FoundSide | null => {
		if (at >= from && (found === null || at <= found.start)) return found;
		from = at;
		found = null;
		let start = searched.indexOf(prefix, at);
		while (start >= 0 && !found) {
			const taken = take(raw, start, end);
			if (taken) found = { start, ...taken };
			else start = searched.indexOf(prefix, start + 1);
		}
		return found;
	};
}
