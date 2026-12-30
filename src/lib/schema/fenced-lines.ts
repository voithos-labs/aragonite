/** Lines of a container's own around its body (`<details>` … `</details>`), which bring their own
 *  reader and writer so an app with no such container ships neither. */

import type { CstNode } from '../core/nodes';
import { concatChildren } from '../core/serializer';
import { firstLineEnding, ownTrailingLineEnding, trimTrailingLineEnding } from '../core/lines';
import { READS_LINES, WRITES_LINES, type FencedLines } from '../core/strip-lines';
import { fencedReading, type FencedReading, type FencedSpec } from './fence-shape';

/** A container's own lines around its body: only `write`'s and `close.write`'s lines open and
 *  close it; a body line those or `open` and `close.match` leave unpaired goes through `escape`. */
export function fencedLines<D extends object>(spec: FencedSpec<D>): FencedLines<D> {
	const reading = fencedReading(spec);
	return {
		shape: 'fenced',
		[WRITES_LINES]: (node) => writeFenced(node, spec, reading),
		[READS_LINES]: reading
	};
}

// The opening lines stay as written while they read as the data and title; each line written takes
// the opening line's ending, the closing one only where it had one.
function writeFenced<D extends object>(
	node: CstNode,
	spec: FencedSpec<D>,
	reading: FencedReading<D>
): void {
	const [row, ...rest] = node.children!;
	const body = spec.title ? rest : node.children!;
	const data = (node.metadata ?? {}) as D;
	const ending = firstLineEnding(node.raw) ?? '\n';
	const title = row ? trimTrailingLineEnding(row.raw) : '';
	const inner = (node.innerPrefix ?? '') + concatChildren(body) + (node.innerSuffix ?? '');
	const closer = spec.close.write(data) + (ownTrailingLineEnding(node.raw) ? ending : '');
	const opening =
		reading.keptOpening(node.raw, data, title, inner + closer) ??
		spec.write(data) + ending + (spec.title ? spec.title.write(title) + ending : '');
	node.raw = opening + inner + closer;
}
