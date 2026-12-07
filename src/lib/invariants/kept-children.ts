/**
 * G1.337: a container's height table keeps a child past a write only where its bytes stand. The
 * table finds the children a write changed from the container's bytes and child spans, so a span
 * left stale would keep a child whose bytes moved, with the height of its old text.
 */
import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import type { NodeView } from '../core/node-views';

/** Children compared whole up to this many; past it, those either side of the run and the ends. */
const WHOLE_UP_TO = 2000;

/** `kept` is the table's node per child, and `reread` the children it read again from the tree. */
export function checkKeptChildren(
	kept: readonly NodeView[],
	children: readonly NodeView[],
	reread: ReadonlySet<number>
): InvariantViolation | null {
	for (const i of compared(children.length, reread)) {
		if (reread.has(i) || kept[i].raw === children[i].raw) continue;
		return {
			code: 'kept-children-stale',
			message: `a container's height table kept child ${i}, whose bytes changed`
		};
	}
	return null;
}

function compared(count: number, reread: ReadonlySet<number>): number[] {
	if (count <= WHOLE_UP_TO) return Array.from({ length: count }, (_, i) => i);
	const ends = [0, 1, count - 2, count - 1];
	const near = [...reread].flatMap((i) => [i - 2, i - 1, i + 1, i + 2]);
	return [...new Set([...ends, ...near])].filter((i) => i >= 0 && i < count);
}
