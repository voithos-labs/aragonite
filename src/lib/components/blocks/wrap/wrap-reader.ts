/**
 * How a wrap reads: it opens at its opening side and closes at the first closing side after it, both
 * in one range. Each search is remembered, so a line of unclosed openers costs one look ahead.
 */
import type { InlineNode, PluginInlineKind } from '../../../core/nodes';
import type { ClaimRange } from '../../../core/inline/scan/plugin-syntax';

/** One side: what it starts with, and where it ends and its data at `pos`, or null where it isn't
 *  one. */
export interface WrapSide {
	readonly prefix: string;
	take(raw: string, pos: number, end: number): { end: number; data: unknown } | null;
}

export interface WrapSides {
	readonly open: WrapSide;
	readonly close: WrapSide;
}

/** The wrap opening at `pos` in `[pos, end)`, or null where no closing side follows or another
 *  opening side comes first: a wrap never holds another of its kind. */
export function readWrap(
	sides: WrapSides,
	raw: string,
	pos: number,
	end: number,
	kind: PluginInlineKind,
	range: ClaimRange
): InlineNode | null {
	const next = (side: WrapSide) => range.once(side, () => sideFinder(raw, end, side));
	const opened = sides.open.take(raw, pos, end);
	const closed = opened && next(sides.close)(opened.end);
	if (!closed) return null;
	const other = next(sides.open)(opened.end);
	if (other && other.start < closed.start) return null;
	return {
		kind,
		start: pos,
		end: closed.end,
		content: { start: opened.end, end: closed.start },
		data: { open: opened.data, close: closed.data },
		children: range.inlinesOf(opened.end, closed.start)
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
function sideFinder(raw: string, end: number, side: WrapSide): (at: number) => FoundSide | null {
	const searched = end < raw.length ? raw.slice(0, end) : raw;
	let from = Infinity;
	let found: FoundSide | null = null;
	return (at) => {
		if (at >= from && (found === null || at <= found.start)) return found;
		from = at;
		found = null;
		let start = searched.indexOf(side.prefix, at);
		while (start >= 0 && !found) {
			const taken = side.take(raw, start, end);
			if (taken) found = { start, ...taken };
			else start = searched.indexOf(side.prefix, start + 1);
		}
		return found;
	};
}
