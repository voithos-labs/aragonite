/**
 * Compares the live tree's structure (kinds, children, every metadata key) with a fresh parse
 * of its own bytes; a byte round-trip would pass trivially, since `serialize(parse(s)) === s` for
 * every input. Each read takes the grammar of the editor that holds the tree, named by the caller:
 * `defaultGrammarView` where the editor runs no plugin.
 */

import type { Document } from '../core/nodes';
import type { GrammarView } from '../schema/block-openers';
import { parse } from '../core/parser';
import { serialize } from '../core/serializer';
import { describeShapeDivergence } from '../core/shape-divergence';

/** The first structural difference from `parse(serialize(doc))`, or null when they match. */
export function describeConvergence(doc: Document, grammar: GrammarView): string | null {
	return describeShapeDivergence(doc, parse(serialize(doc), { grammar }));
}
