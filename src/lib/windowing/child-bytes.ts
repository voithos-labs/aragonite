/**
 * Which children of a container changed between two readings, told from the container's bytes:
 * its text and where each child's bytes sit in it. Neither sits behind Svelte's proxy, so a height
 * table finds a write's children without reading every child through the tree. A child is kept
 * when it leads or trails with the same span and the same bytes; everything between is the run.
 */
import type { TopLevelChange } from '../tree-operations/top-level-starts';

/** A container's text and its children's spans in it, two bounds per child. */
export interface ContainerBytes {
	raw: string;
	/** Absent where a write dropped them until the next full rebuild. */
	spans: Uint32Array | undefined;
}

/** The run of children between the equal ends of `was` and `now`; null without spans on both, or
 *  where no child is kept and reading every child costs less than following a run. */
export function changedRun(was: ContainerBytes, now: ContainerBytes): TopLevelChange | null {
	const before = was.spans;
	const after = now.spans;
	if (!before || !after) return null;
	const wasCount = before.length / 2;
	const nowCount = after.length / 2;
	const most = Math.min(wasCount, nowCount);

	let sameSpans = 0;
	while (sameSpans < most && spanAgrees(before, sameSpans, after, sameSpans, 0)) sameSpans++;
	const end = (n: number) => before[n * 2 - 1];
	const head = longest(sameSpans, (n) => was.raw.slice(0, end(n)) === now.raw.slice(0, end(n)));

	const shift = now.raw.length - was.raw.length;
	const tailRoom = most - head;
	let shiftedSpans = 0;
	while (
		shiftedSpans < tailRoom &&
		spanAgrees(before, wasCount - 1 - shiftedSpans, after, nowCount - 1 - shiftedSpans, shift)
	)
		shiftedSpans++;
	const tail = longest(
		shiftedSpans,
		(n) => was.raw.slice(before[(wasCount - n) * 2]) === now.raw.slice(after[(nowCount - n) * 2])
	);
	if (head + tail === 0) return null;
	return { at: head, removed: wasCount - head - tail, inserted: nowCount - head - tail };
}

/** A copy a later write can't change: a node's spans may be written in place. */
export function heldBytes(bytes: ContainerBytes): ContainerBytes {
	return { raw: bytes.raw, spans: bytes.spans?.slice() };
}

function spanAgrees(a: Uint32Array, i: number, b: Uint32Array, j: number, shift: number): boolean {
	return a[i * 2] + shift === b[j * 2] && a[i * 2 + 1] + shift === b[j * 2 + 1];
}

/** The largest `n` up to `most` that `holds`, for a test that holds up to some `n` and no further. */
function longest(most: number, holds: (n: number) => boolean): number {
	let low = 0;
	let high = most;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (holds(mid)) low = mid;
		else high = mid - 1;
	}
	return low;
}
