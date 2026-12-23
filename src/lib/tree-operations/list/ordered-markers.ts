/** List marker bookkeeping: reads, renumbering, and matching item style to a list. A pass over many
 *  items writes each one before the tree holds it (`writeUnsharedChild`). */

import type { CstNode } from '../../core/nodes';
import type { NodeView } from '../../core/node-views';
import { metadataIfKind, metadataOf } from '../../core/nodes';
import type { SharingState } from '../sharing';
import { writeContainerRaw } from '../../schema/container-writer';
import type { GrammarView } from '../../schema/block-openers';
import { writeUnsharedChild } from '../unshare';
import { nextRun, previousRun } from './list-runs';
import { readItemShape } from '../../core/parsers/list';
import { firstDisplayLine } from '../../core/lines';
import type { NodeParent } from '../node-primitives';

// ── Marker reads ─────────────────────────────────────────────────────────────

/** An item's number, or null for a marker with no digits or a block that is not a list item. */
function numberOf(item: NodeView | undefined): number | null {
	const digits = /^\d+/.exec(item ? (metadataIfKind(item, 'listItem')?.marker ?? '') : '');
	return digits ? Number(digits[0]) : null;
}

// ── Loose lists ──────────────────────────────────────────────────────────────

/** Where a list stands: `siblings[index]`. A list with blank lines between its items is one list
 *  node per run, and its numbers count across the runs that stand beside it. */
export interface ListPlace {
	readonly siblings: readonly NodeView[];
	readonly index: number;
}

/** A list read on its own, for one no run can continue: a fresh list, or one the caller holds
 *  apart from its parent. */
export const placeAlone = (list: NodeView): ListPlace => ({ siblings: [list], index: 0 });

// ── Renumbering ──────────────────────────────────────────────────────────────

/** How an ordered list counts, read off the numbers its author wrote before an edit. A renumber
 *  needs it read before the edit changes the list's first two items. */
export interface OrderedNumbering {
	readonly start: number;
	readonly step: 0 | 1;
}

/** The numbering of a list whose first two numbers are `first` and `second`: it starts at
 *  `first` (1 when there is none) and steps by 0 when the two match, else by 1. */
export function numberingOf(first: number | null, second: number | null): OrderedNumbering {
	return { start: first ?? 1, step: first !== null && first === second ? 0 : 1 };
}

/** The numbering of the list at `place` as it stands: the step off the first two numbers of the
 *  whole loose list, and the start its first item takes, after the run above where one stands. */
export function numberingOfList(place: ListPlace): OrderedNumbering {
	const { siblings, index } = place;
	let head = index;
	for (let above = previousRun(siblings, head); above >= 0; above = previousRun(siblings, head))
		head = above;
	const items = siblings[head].children ?? [];
	const below = nextRun(siblings, head);
	const second = items[1] ?? (below >= 0 ? siblings[below].children?.[0] : undefined);
	const { start, step } = numberingOf(numberOf(items[0]), numberOf(second));
	if (head === index) return { start, step };
	const above = siblings[previousRun(siblings, index)].children ?? [];
	return { start: (numberOf(above.at(-1)) ?? start) + step, step };
}

/** The number item `index` of `list` takes under `numbering`: the start for item 0, else the
 *  number of the item above it plus the step. */
export function numberAt(list: NodeView, index: number, numbering: OrderedNumbering): number {
	if (index === 0) return numbering.start;
	return (numberOf(list.children?.[index - 1]) ?? 0) + numbering.step;
}

/** The marker one past `marker` in a list stepping by `step`, keeping its suffix. */
export function bumpOrderedMarker(marker: string, step: 0 | 1): string {
	return marker.replace(/^(\d+)/, (_, n) => String(Number(n) + step));
}

/** Renumber an ordered list from item `from` on by `numbering` (see `numberAt`), any other block
 *  left as it is; the items above `from` keep their numbers. */
export function renumberOrderedList(
	list: CstNode,
	from: number,
	numbering: OrderedNumbering,
	sharing: SharingState,
	grammar: GrammarView
): void {
	if (!list.children || !metadataIfKind(list, 'list')?.ordered) return;
	let number = numberAt(list, from, numbering);
	for (let j = from; j < list.children.length; j++, number += numbering.step) {
		const marker = metadataOf(list.children[j], 'listItem').marker;
		const target = String(number) + (marker.replace(/^\d+/, '') || '. ');
		if (marker === target) continue;
		// Each item is copied out of the undo snapshot and written before the tree holds it, since a
		// write through the tree's `$state` proxy is paid once per item below the edit.
		writeUnsharedChild(list, j, sharing, (item) => {
			metadataOf(item, 'listItem').marker = target;
			writeContainerRaw(item, grammar);
		});
	}
}

/** Reads the list at `index` in `parent` before an edit. The carry numbers its later runs on once
 *  the edit changed its items (`edited`) or replaced it, and returns the indices it wrote. */
export function holdOrderedRun(
	parent: CstNode | NodeParent,
	index: number
): ((edited: boolean, sharing: SharingState, grammar: GrammarView) => number[]) | null {
	const siblings = parent.children!;
	const list = siblings[index];
	const next = metadataIfKind(list, 'list')?.ordered ? nextRun(siblings, index) : -1;
	if (next < 0) return null;
	const follower = siblings[next];
	const fromEnd = siblings.length - next;
	const { start, step } = numberingOfList({ siblings, index });
	return (edited, sharing, grammar) => {
		const now = parent.children!;
		if (now[index] === list && !edited) return [];
		// A fix-up may have copied the next run; one the edit left below it keeps its place from the end.
		const at = now.includes(follower) ? now.indexOf(follower) : now.length - fromEnd;
		if (at < index || !metadataIfKind(now[at], 'list')?.ordered) return [];
		const above = previousRun(now, at);
		const last = above < 0 ? null : numberOf(now[above].children?.at(-1));
		return carryOrderedRun(parent, at, last === null ? start : last + step, step, sharing, grammar);
	};
}

/** The run at `first` in `parent` and those after it, numbered from `number` by `step`; returns the
 *  indices it wrote. A run that already counts on is left as it is. */
function carryOrderedRun(
	parent: CstNode | NodeParent,
	first: number,
	number: number,
	step: 0 | 1,
	sharing: SharingState,
	grammar: GrammarView
): number[] {
	const written: number[] = [];
	for (let j = first; j >= 0; j = nextRun(parent.children!, j)) {
		const start = number;
		const items = parent.children![j].children ?? [];
		number += step * items.length;
		if (items.every((item, k) => numberOf(item) === start + k * step)) continue;
		writeUnsharedChild(parent, j, sharing, (list) => {
			renumberOrderedList(list, 0, { start, step }, sharing, grammar);
			writeContainerRaw(list, grammar);
		});
		written.push(j);
	}
	return written;
}

/** Reads an ordered list's numbering before items are removed from it, and returns the renumber
 *  to run after: from the first item the removal shifted, a new first item taking the start. */
export function holdOrderedNumbering(
	list: CstNode
): (sharing: SharingState, grammar: GrammarView) => void {
	if (!metadataIfKind(list, 'list')?.ordered || !list.children) {
		return keepNumbering;
	}
	const before = list.children.slice();
	// The removal holds no place, so it reads the list's own numbers; the commit carries the runs after.
	const numbering = numberingOfList(placeAlone(list));
	return (sharing, grammar) => {
		const after = list.children ?? [];
		if (after.length >= before.length) return;
		let shifted = 0;
		while (shifted < after.length && after[shifted] === before[shifted]) shifted++;
		if (shifted < after.length) renumberOrderedList(list, shifted, numbering, sharing, grammar);
	};
}

const keepNumbering = (): void => {};

// ── Style templating ─────────────────────────────────────────────────────────

/** `item`, joining `list` between items `at - 1` and `at`, in the list's style (`writeJoined`);
 *  the number is left to the caller's renumber pass. */
export function joinItemToList(
	item: CstNode,
	list: NodeView,
	at: number,
	grammar: GrammarView
): void {
	const meta = metadataOf(item, 'listItem');
	const indent = joinedIndent(list.children?.[at - 1], list.children?.[at]);
	writeJoined(item, styledAs(list, meta.marker), indent, grammar);
}

/** Items `from` on, which a move appended to `list`: each takes the list's style and, in an
 *  ordered list, its number by `numbering` (read before the move), written before the tree holds it. */
export function joinItemsToList(
	list: CstNode,
	from: number,
	numbering: OrderedNumbering,
	sharing: SharingState,
	grammar: GrammarView
): void {
	joinRun(list, from, numbering, sharing, grammar, true);
}

/** Tab's exception to the join (`joinItemToList`): the nested item takes the list's marker and keeps
 *  its own indent. */
export function nestItemKeepingIndent(item: CstNode, list: NodeView, grammar: GrammarView): void {
	writeJoined(item, styledAs(list, metadataOf(item, 'listItem').marker), null, grammar);
}

/** Tab's exception to `joinItemsToList`: the items keep their own indent. */
export function nestItemsKeepingIndent(
	list: CstNode,
	from: number,
	numbering: OrderedNumbering,
	sharing: SharingState,
	grammar: GrammarView
): void {
	joinRun(list, from, numbering, sharing, grammar, false);
}

function joinRun(
	list: CstNode,
	from: number,
	numbering: OrderedNumbering,
	sharing: SharingState,
	grammar: GrammarView,
	takesIndent: boolean
): void {
	const ordered = metadataIfKind(list, 'list')?.ordered ?? false;
	let number = numberAt(list, from, numbering);
	for (let j = from; j < list.children!.length; j++, number += numbering.step) {
		const item = list.children![j];
		const marker = metadataOf(item, 'listItem').marker;
		const styled = styledAs(list, marker);
		const target = ordered ? String(number) + (styled.replace(/^\d+/, '') || '. ') : styled;
		// The items after `from` joined too, so only the one above the run sets the indent.
		const indent = takesIndent ? joinedIndent(list.children![j - 1], undefined) : null;
		if (target === marker && (indent === null || indent === indentOf(item))) continue;
		writeUnsharedChild(list, j, sharing, (owned) => writeJoined(owned, target, indent, grammar));
	}
}

/** Item `at` of `list`, which a reorder put there, at the indent of the item above it, else below
 *  it, in its run or the run beside it (`place`); a block list that is no list is left alone. */
export function standMovedItem(
	list: CstNode,
	at: number,
	place: ListPlace | null,
	sharing: SharingState,
	grammar: GrammarView
): void {
	if (list.kind !== 'list' || !list.children?.[at]) return;
	const above = list.children[at - 1] ?? runEdge(place, previousRun, -1);
	const indent = joinedIndent(above, list.children[at + 1] ?? runEdge(place, nextRun, 0));
	if (indent === null || indent === indentOf(list.children[at])) return;
	writeUnsharedChild(list, at, sharing, (owned) =>
		writeJoined(owned, metadataOf(owned, 'listItem').marker, indent, grammar)
	);
}

/** An item joining a list stands at the indent of the item above it, else the one below it, so a
 *  reload reads it as the list's; null with neither, where it keeps its own. */
function joinedIndent(above: NodeView | undefined, below: NodeView | undefined): string | null {
	const beside = above ?? below;
	return beside ? indentOf(beside) : null;
}

/** The item at `edge` of the run `step` finds beside `place`, if one stands there. */
function runEdge(
	place: ListPlace | null,
	step: (siblings: readonly NodeView[], index: number) => number,
	edge: 0 | -1
): NodeView | undefined {
	const run = place ? step(place.siblings, place.index) : -1;
	return run < 0 ? undefined : place!.siblings[run].children?.at(edge);
}

const indentOf = (item: NodeView): string =>
	readItemShape(firstDisplayLine(item.raw).text)?.indent ?? '';

/** `item` written with `marker` at `indent`, every line it holds moving by as many columns. */
function writeJoined(
	item: CstNode,
	marker: string,
	indent: string | null,
	grammar: GrammarView
): void {
	const meta = metadataOf(item, 'listItem');
	const moves = indent !== null && indent !== indentOf(item);
	if (meta.marker === marker && !moves) return;
	meta.marker = marker;
	if (moves) rewriteItemAt(item, indent, grammar);
	else writeContainerRaw(item, grammar);
}

/** Rebuilds `item` at `indent` from its opener line alone, so no line below keeps a column it was
 *  written at. */
export function rewriteItemAt(item: CstNode, indent: string, grammar: GrammarView): void {
	const { marker, taskMarker } = metadataOf(item, 'listItem');
	item.raw = indent + marker + (taskMarker ?? '');
	writeContainerRaw(item, grammar);
}

/** `marker` in `parentList`'s style: its first item's glyph and suffix, an ordered number kept. */
function styledAs(parentList: NodeView, marker: string): string {
	const parentOrdered = metadataOf(parentList, 'list')?.ordered ?? false;
	const itemOrdered = /^\d/.test(marker);
	const siblings = parentList.children ?? [];
	const templateMarker =
		siblings.length > 0 ? metadataOf(siblings[0], 'listItem').marker : undefined;

	let target: string;
	if (parentOrdered) {
		const suffix = templateMarker?.replace(/^\d+/, '');
		target = itemOrdered ? marker.replace(/\D.*$/, '') + (suffix || '. ') : '1' + (suffix ?? '. ');
	} else {
		target = templateMarker ?? '- ';
	}
	return keepingWidth(target, marker);
}

/** `target`, keeping `current`'s run of spaces when it is the wider one: those spaces are the
 *  item's own bytes, which a reload reads into its marker. */
function keepingWidth(target: string, current: string): string {
	const own = / *$/.exec(current)![0];
	const theirs = / *$/.exec(target)![0];
	return own.length > theirs.length ? target.slice(0, target.length - theirs.length) + own : target;
}
