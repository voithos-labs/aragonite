/**
 * The runs of a loose list. A blank line between two items starts a new list node in the tree
 * (`docs/design/syntax-tree.md` § Pinned divergences), while GFM reads the runs as one list. Every
 * edit that treats a loose list as one list asks here.
 */

import type { DocumentView, NodeView } from '../../core/node-views';
import { nodeAt } from '../node-primitives';
import { isBlankParagraph } from '../../core/parser';
import { metadataOf } from '../../core/nodes';

/** Whether GFM reads `lower` as continuing `upper`'s list once nothing parts the two items: the
 *  same bullet character, or the same ordered delimiter. A task item is a bullet item. */
export function itemsShareList(upper: NodeView | undefined, lower: NodeView | undefined): boolean {
	const a = markerOf(upper);
	const b = markerOf(lower);
	const ordered = (marker: string) => /^\d/.test(marker);
	return a !== '' && b !== '' && ordered(a) === ordered(b) && a.at(-1) === b.at(-1);
}

const markerOf = (item: NodeView | undefined): string =>
	item ? (metadataOf(item, 'listItem')?.marker ?? '').trimEnd() : '';

/** Whether the list nodes `siblings[upper]` and `siblings[lower]` read as one Markdown list: the same
 *  bullet or ordered delimiter, with only blank lines between them. */
export function readsAsOneList(
	siblings: readonly NodeView[],
	upper: number,
	lower: number
): boolean {
	const [a, b] = [siblings[upper], siblings[lower]];
	if (a?.kind !== 'list' || b?.kind !== 'list' || upper >= lower) return false;
	for (let j = upper + 1; j < lower; j++) if (!isBlankParagraph(siblings[j])) return false;
	return itemsShareList(a.children?.[0], b.children?.[0]);
}

/** The index of the next run of `siblings[index]`'s list, or -1 where none follows. */
export function nextRun(siblings: readonly NodeView[], index: number): number {
	let j = index + 1;
	while (j < siblings.length && isBlankParagraph(siblings[j])) j++;
	return readsAsOneList(siblings, index, j) ? j : -1;
}

/** The index of the run of `siblings[index]`'s list above it, or -1 where none stands there. */
export function previousRun(siblings: readonly NodeView[], index: number): number {
	let j = index - 1;
	while (j >= 0 && isBlankParagraph(siblings[j])) j--;
	return readsAsOneList(siblings, j, index) ? j : -1;
}

/** The index of the first run of `siblings[index]`'s list, `index` itself where none stands above. */
export function firstRun(siblings: readonly NodeView[], index: number): number {
	let first = index;
	for (let j = previousRun(siblings, index); j >= 0; j = previousRun(siblings, j)) first = j;
	return first;
}

/** The index of the last run of `siblings[index]`'s list, `index` itself where none follows. */
export function lastRun(siblings: readonly NodeView[], index: number): number {
	let last = index;
	for (let j = nextRun(siblings, index); j >= 0; j = nextRun(siblings, j)) last = j;
	return last;
}

/** An item of the list at `listPath`. */
export interface ItemAt {
	listPath: number[];
	index: number;
}

/** The facing item of the next run of the list at `listPath` towards `dir`: the first item of the
 *  run below, or the last of the run above; null where none stands there. */
export function facingRun(
	doc: DocumentView,
	listPath: readonly number[],
	dir: -1 | 1
): ItemAt | null {
	if (listPath.length === 0 || nodeAt(doc, listPath)?.kind !== 'list') return null;
	const outer = listPath.slice(0, -1);
	const siblings = nodeAt(doc, outer)?.children ?? [];
	const at = listPath[listPath.length - 1];
	const run = dir > 0 ? nextRun(siblings, at) : previousRun(siblings, at);
	if (run < 0) return null;
	const items = siblings[run].children?.length ?? 0;
	return { listPath: [...outer, run], index: dir > 0 ? 0 : items - 1 };
}
