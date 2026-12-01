/**
 * Keys by block path, and the indexed decoration a block's readers render against. The find bar
 * buckets its matches by path once a scan, so each block reads only its own.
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

/** Bucket `{ path }`-bearing items by block path, preserving flat order. */
export function groupByPathKey<T extends { path: readonly number[] }, E>(
	items: readonly T[],
	wrap: (item: T, index: number) => E
): Map<string, E[]> {
	const buckets = new Map<string, E[]>();
	items.forEach((item, index) => {
		const key = pathKey(item.path);
		const bucket = buckets.get(key);
		if (bucket) bucket.push(wrap(item, index));
		else buckets.set(key, [wrap(item, index)]);
	});
	return buckets;
}
