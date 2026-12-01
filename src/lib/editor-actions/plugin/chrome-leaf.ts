/** The node a container's title row starts as: one line of plain text at its reserved child 0. */

import { makeBlockNode, type AnyBlockKind, type CstNode } from '../../core/nodes';

/**
 * Create the reserved child-0 node for a title-row leaf. An empty title becomes a bare
 * newline, so the empty leaf still holds a line.
 */
export function chromeChild(kind: AnyBlockKind, text: string): CstNode {
	return makeBlockNode({ kind, leadingTrivia: '', raw: text ? `${text}\n` : '\n' });
}
