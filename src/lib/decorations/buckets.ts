/**
 * Keys by block path, and the indexed decoration a block's readers render against.
 */

import type { Decoration } from './types';

/** A decoration paired with its position in the flat list: the stable key overlays render
 *  against. */
export interface IndexedDecoration<D extends Decoration = Decoration> {
	dec: D;
	index: number;
}

/** Stable key for a block path; distinct paths never collide, elements being numbers. */
export function pathKey(path: readonly number[]): string {
	return path.join(',');
}
