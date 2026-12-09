/**
 * What the editor keeps of its top-level blocks is the document's: two strings a block (G1.209),
 * and apart from them a plain list of the nodes (G1.301). A write that named too few of the blocks
 * it changed leaves either wrong there: a range edit would read or cut the wrong bytes, and an undo
 * entry would hold another node than the tree's.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import type { DocumentView, NodeView } from '../core/node-views';
import type { TopLevelChange } from '../tree-operations/top-level-starts';

/** A document up to this many blocks is compared whole. A longer one is compared by its count and
 *  by the blocks either side of each run, since a whole compare reads every block on every write. */
const WHOLE_UP_TO = 2000;

/** `runs` are what the write said it changed, each `at` counted before any of them was made. */
export function checkKeptStarts(
	kept: readonly string[],
	doc: DocumentView,
	runs: readonly TopLevelChange[]
): InvariantViolation | null {
	const tops = doc.children;
	if (kept.length !== tops.length * 2) {
		return stale(`${kept.length / 2} blocks are kept for a document of ${tops.length}`);
	}
	for (const i of compared(tops.length, runs)) {
		const top = tops[i];
		if (top && (kept[2 * i] !== top.leadingTrivia || kept[2 * i + 1] !== top.raw)) {
			return stale(`block ${i} changed its bytes and the write that changed it never named it`);
		}
	}
	return null;
}

/** G1.301: the plain list kept of the top-level blocks holds the tree's own nodes, which an undo
 *  entry copied from it then shares. */
export function checkKeptTops(
	kept: readonly NodeView[],
	doc: DocumentView,
	runs: readonly TopLevelChange[]
): InvariantViolation | null {
	const tops = doc.children;
	const at =
		kept.length === tops.length ? compared(tops.length, runs).find((i) => kept[i] !== tops[i]) : -1;
	if (at === undefined) return null;
	const what = at < 0 ? `${kept.length} blocks for ${tops.length}` : `another node at block ${at}`;
	return { code: 'kept-tops-stale', message: `the kept top-level list holds ${what}, unnamed` };
}

/** Every block of a short document; in a longer one the blocks either side of each run. */
function compared(count: number, runs: readonly TopLevelChange[]): number[] {
	if (count <= WHOLE_UP_TO) return Array.from({ length: count }, (_, i) => i);
	let grown = 0;
	return runs.flatMap((run) => {
		const from = run.at + grown;
		grown += run.inserted - run.removed;
		return [from - 1, from + run.inserted];
	});
}

const stale = (message: string): InvariantViolation => ({ code: 'kept-starts-stale', message });
