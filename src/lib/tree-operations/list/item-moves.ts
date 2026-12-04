/**
 * The two list item moves Tab and Shift+Tab make, as one commit each: nest an item under the item
 * above it, or lift a nested item out to its parent's list. A caret's own key and a range's both
 * run these, so one item moves the same way whichever asked. Writes go through the commit's scope
 * views only, never a node read before it.
 */

import type { CommitLanding, ContainerScope } from '../../action-contracts';
import { metadataOf, type CstNode } from '../../core/nodes';
import type { DocumentView, NodeView } from '../../core/node-views';
import { blockNodeAt } from '../node-primitives';
import { facingRun } from './list-runs';
import type { GrammarView } from '../../schema/block-openers';
import type { SharingState } from '../sharing';
import { docPathFrom } from '../../core/coordinate-spaces';
import { ensureUnsharedChild } from '../unshare';
import { trackChildIds } from '../structural-change';
import { spliceChildren } from '../children';
import { cascadeCleanupEmptyAncestors } from '../cleanup';
import { isBlankParagraph } from '../../core/parser';
import { leavesOnEnter } from './empty-check';
import type { StructuralChange } from '../structural-change';
import {
	holdOrderedRun,
	joinItemsToList,
	numberingOf,
	numberingOfList,
	renumberOrderedList,
	type ListPlace,
	normalizeItemMarkerToList,
	type OrderedNumbering
} from './ordered-markers';
import { buildListShell } from './list-builders';
import { lacksSublistSeparator, settleSublistSeparator } from './sublist-separator';
import { isBlankText, ownTrailingLineEnding } from '../../core/lines';
import { keepingListOrder } from './keeping-order';
import { containerScopeState } from '../paste/parent-scope';
import type { MultiScopeTarget, PasteCommitCoordinator } from '../paste/paste-deps';

/** What a move commits through; a container that isn't mounted moves by its ids alone. The
 *  document scope reaches the list beside a run, where a loose list's previous item stands. */
export type ItemMoveCommits = Pick<PasteCommitCoordinator, 'commitMultiScope' | 'resolveState'> & {
	getDocScope(): MultiScopeTarget;
};

type Landed = ReturnType<CommitLanding>;

/** Nests item `itemIndex` of `list` at the end of the item above, the run above's last for item 0;
 *  in its last child when that's a same-kind sublist. `landing` gets the moved item's path. */
export function nestListItem(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	list: MultiScopeTarget,
	itemIndex: number,
	landing: (movedTo: number[]) => Landed = () => null
): Promise<boolean> {
	const node = list.node;
	if (!node.children) return Promise.resolve(false);
	if (itemIndex === 0) return nestAcrossRuns(commits, grammar, list, landing);

	const prevItem = node.children[itemIndex - 1];
	if (!prevItem.children) return Promise.resolve(false);

	const ordered = metadataOf(node, 'list').ordered;
	const lastIdx = prevItem.children.length - 1;
	const existingNestedIdx = isListOfKind(prevItem.children[lastIdx], ordered) ? lastIdx : -1;
	const existingNestedList =
		existingNestedIdx === -1 ? undefined : prevItem.children[existingNestedIdx];

	// One test, one destination: a matching sublist adopts the item whether or not it holds any yet,
	// so the scope list and the mutate branch cannot disagree about where it goes.
	const destination: MultiScopeTarget = existingNestedList
		? {
				node: existingNestedList,
				state: containerScopeState(commits, existingNestedList),
				path: [...list.path, itemIndex - 1, existingNestedIdx]
			}
		: {
				node: prevItem,
				state: containerScopeState(commits, prevItem),
				path: [...list.path, itemIndex - 1]
			};

	let movedTo: number[] = [];
	return commits.commitMultiScope({
		scopes: [list, destination],
		snapshot: { path: docPathFrom([...list.path, itemIndex]), offset: 0 },
		mutate: ([outerScope, destScope]) =>
			keepingListOrder(
				() => [outerScope.node],
				() => {
					const sharing = outerScope.sharing;
					const outerNumbering = numberingOfList(outerScope.place!);
					const [movedItem] = outerScope.children.splice(itemIndex, 1);
					const at = destScope.children.length;
					movedTo = existingNestedList
						? [itemIndex - 1, existingNestedIdx, at]
						: [itemIndex - 1, at, 0];

					// Each branch renumbers the moved item's marker through `sharing`, which copies it first.
					if (existingNestedList) {
						const destNumbering = numberingOfList(destScope.place!);
						destScope.children.push(movedItem);
						// The item takes the sublist's marker style, as a paste does; a fresh list has none.
						const at = destScope.children.length - 1;
						joinItemsToList(destScope.node, at, destNumbering, sharing, grammar);
					} else {
						const shell = buildListShell(ordered, [movedItem]);
						sharing.stamp(shell);
						destScope.children.push(shell);
						// Write, then read back (tree-operations/unshare.ts): the writes below go through the
						// value in the tree, not the list the proxy has observed.
						const destList = destScope.children[destScope.children.length - 1];
						renumberOrderedList(destList, 0, FRESH_LIST, sharing, grammar);
						// A new sublist sits below the commit's chain, which never rebuilds it; the blank-line
						// rule below reads its bytes too.
						destScope.rebuild(destList);
						settleSublistSeparator(destScope.children, destScope.children.length - 1);
					}
					renumberOrderedList(outerScope.node, itemIndex, outerNumbering, sharing, grammar);

					return [
						{ op: 'delete', at: itemIndex, count: 1 },
						{ op: 'insert', at: destScope.children.length - 1, count: 1 }
					];
				}
			),
		op: {
			kind: 'replaceBlock',
			detail: { action: 'indentItem', itemIndex },
			eventPath: docPathFrom(list.path)
		},
		landing: () => landing([...list.path, ...movedTo])
	});
}

/** Nests a loose list run's first item under the run above's last, the blank lines staying above it,
 *  so only its own lines change indent; the rest of its run joins the run above. */
function nestAcrossRuns(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	list: MultiScopeTarget,
	landing: (movedTo: number[]) => Landed
): Promise<boolean> {
	const docScope = commits.getDocScope();
	const doc = docScope.node as unknown as DocumentView;
	const above = facingRun(doc, list.path, -1);
	const run = above && blockNodeAt(doc, above.listPath);
	const prevItem = run?.children?.[above!.index];
	if (!above || !run || !prevItem?.children) return Promise.resolve(false);

	const parent = parentScopeOf(commits, list.path);
	const runAt = above.listPath[above.listPath.length - 1];
	const at = list.path[list.path.length - 1];
	const itemPath = [...above.listPath, above.index];
	const scopes = [
		parent,
		{ node: run, state: containerScopeState(commits, run), path: above.listPath },
		{ node: prevItem, state: containerScopeState(commits, prevItem), path: itemPath }
	] as const;
	const ordered = metadataOf(list.node, 'list').ordered;
	let movedTo: number[] = [];
	return commits.commitMultiScope({
		scopes,
		snapshot: { path: docPathFrom([...list.path, 0]), offset: 0 },
		mutate: ([parentScope, runScope, itemScope]) =>
			keepingListOrder(
				() => [run, list.node],
				() => {
					const sharing = parentScope.sharing;
					const numbering = numberingOfList(runScope.place!);
					// The runs below count on from the run above once this one is gone.
					const carry = holdOrderedRun(parentScope, at);
					// The blank paragraphs between the runs, then the run itself, leave the parent.
					const gap = parentScope.children.splice(runAt + 1, at - runAt);
					const own = gap.pop()!;
					const [moved, ...rest] = own.children!;
					const shell = buildListShell(ordered, [moved]);
					shell.leadingTrivia = own.leadingTrivia;
					sharing.stamp(shell);
					const held = itemScope.children.length - 1;
					const continues = isListOfKind(itemScope.children[held], ordered);
					for (const block of [...gap, shell]) itemScope.children.push(block);
					const last = itemScope.children.length - 1;
					const destList = itemScope.children[last];
					if (continues) {
						normalizeItemMarkerToList(
							ensureUnsharedChild(destList, 0, sharing),
							itemScope.children[held],
							grammar
						);
					}
					const destNumbering = continues
						? numberingOfList({ siblings: itemScope.children, index: last })
						: FRESH_LIST;
					renumberOrderedList(destList, 0, destNumbering, sharing, grammar);
					itemScope.rebuild(destList);
					movedTo = [...itemPath, last, 0];

					// The rest of the run follows the moved item's line flush, so it joins the run above.
					const from = runScope.children.length;
					for (const item of rest) runScope.children.push(item);
					renumberOrderedList(runScope.node, from, numbering, sharing, grammar);
					carry?.(true, sharing, grammar);
					return [
						{ op: 'delete', at: runAt + 1, count: at - runAt },
						rest.length > 0 ? { op: 'insert', at: from, count: rest.length } : { op: 'noop' },
						{ op: 'insert', at: held + 1, count: last - held }
					];
				},
				() => [parentScope.children[runAt]]
			),
		op: {
			kind: 'replaceBlock',
			// Indexed as in the run above, as if the item stood right after its last.
			detail: { action: 'indentItem', itemIndex: above.index + 1 },
			eventPath: docPathFrom(above.listPath)
		},
		landing: () => landing(movedTo)
	});
}

/** Lifts item `nestedItemIdx` of `nestedList`, a sublist of `outer`'s item `parentItemIdx`, to just
 *  after that item, taking everything after it there as its own children; `landing` gets its path. */
export function liftNestedItem(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	outer: MultiScopeTarget,
	parentItemIdx: number,
	nestedList: NodeView,
	nestedItemIdx: number,
	landing: (movedTo: number[]) => Landed = () => null
): Promise<boolean> {
	const node = outer.node;
	if (!node.children || !nestedList.children) return Promise.resolve(false);

	const parentItem = node.children[parentItemIdx];
	if (!parentItem?.children) return Promise.resolve(false);

	const nestedIdxInParent = parentItem.children.indexOf(nestedList);
	if (nestedIdxInParent === -1) return Promise.resolve(false);

	// The move can empty the nested list and then the parent item, so both are scopes; a lift that
	// starts a run of its own writes the list beside `outer` too.
	const startsRun = liftStartsRun(parentItem.children, nestedIdxInParent, nestedItemIdx);
	const lifting: MultiScopeTarget[] = [
		outer,
		{
			node: nestedList,
			state: containerScopeState(commits, nestedList),
			path: [...outer.path, parentItemIdx, nestedIdxInParent]
		},
		{
			node: parentItem,
			state: containerScopeState(commits, parentItem),
			path: [...outer.path, parentItemIdx]
		}
	];
	const scopes = startsRun ? [parentScopeOf(commits, outer.path), ...lifting] : lifting;
	let promotedTo: number[] = [];
	const at = { parentItemIdx, nestedIdxInParent, nestedItemIdx };
	const outerAt = outer.path[outer.path.length - 1];

	return commits.commitMultiScope({
		scopes,
		// The promoted item's pre-move path (its nested-list slot).
		snapshot: {
			path: docPathFrom([...outer.path, parentItemIdx, nestedIdxInParent, nestedItemIdx]),
			offset: 0
		},
		mutate: (views) => {
			const besideScope = startsRun ? views[0] : null;
			const scopeViews = startsRun ? views.slice(1) : views;
			const [outerScope, nestedScope, parentScope] = scopeViews;
			// Opened before the move, since the cleanup in it can splice any of the three lists.
			const ledgers = scopeViews.map((v) => trackChildIds(v.node));
			let beside: StructuralChange = { op: 'noop' };
			// The runs below count on from the lifted item's run, which the commit doesn't carry.
			const carry = besideScope && holdOrderedRun(besideScope, outerAt);
			const writes: LiftWrites = {
				outer: outerScope.node,
				outerPlace: outerScope.place!,
				nested: nestedScope.node,
				parent: parentScope.node,
				sharing: outerScope.sharing,
				rebuild: outerScope.rebuild,
				splice: outerScope.splice,
				besideOuter: besideScope
					? (blocks) => {
							blocks.forEach((block, i) => besideScope.children.splice(outerAt + 1 + i, 0, block));
							beside = { op: 'insert', at: outerAt + 1, count: blocks.length };
						}
					: undefined
			};
			const [listAt, index] = liftItemOut(at, writes, grammar);
			carry?.(true, outerScope.sharing, grammar);
			promotedTo = [...outer.path.slice(0, -1), listAt, index];
			const changes = ledgers.map((ledger) => {
				const change = ledger.read();
				ledger.release();
				return change;
			});
			return besideScope ? [beside, ...changes] : changes;
		},
		op: {
			kind: 'replaceBlock',
			detail: { action: 'promoteNestedItem', parentItemIdx, nestedItemIdx },
			eventPath: docPathFrom(outer.path)
		},
		landing: () => landing(promotedTo)
	});
}

/** The scope of the block list holding the list at `listPath`: a container, or the document. */
function parentScopeOf(commits: ItemMoveCommits, listPath: readonly number[]): MultiScopeTarget {
	const docScope = commits.getDocScope();
	const path = listPath.slice(0, -1);
	const node = path.length > 0 && blockNodeAt(docScope.node as unknown as DocumentView, path);
	return node ? { node, state: containerScopeState(commits, node), path } : docScope;
}

/** Whether a lift of item `nestedItemIdx` of the sublist `parentChildren[nestedIdxInParent]` has a
 *  blank line above it, which stays there, so the item starts a run of the outer list. */
export function liftStartsRun(
	parentChildren: readonly NodeView[],
	nestedIdxInParent: number,
	nestedItemIdx: number
): boolean {
	const nested = parentChildren[nestedIdxInParent];
	// An empty item's blank line only kept its list from reading as text under the line above
	// (`docs/design/syntax-tree.md` § Where the separators get fixed up), so it goes with the lift.
	if (nestedItemIdx !== 0 || leavesOnEnter(nested.children![0])) return false;
	const above = parentChildren[nestedIdxInParent - 1];
	return nested.leadingTrivia !== '' || (!!above && isBlankParagraph(above));
}

/** Where a nested item stands: item `nestedItemIdx` of the sublist at child `nestedIdxInParent` of
 *  item `parentItemIdx` of the outer list. */
export interface NestedItemAt {
	parentItemIdx: number;
	nestedIdxInParent: number;
	nestedItemIdx: number;
}

/** The three containers a lift writes, each one the caller owns, and how it writes the rest: through
 *  `sharing`, rebuilding a node off the caller's chain with `rebuild`, splicing below `outer` with
 *  `splice`. */
export interface LiftWrites extends Pick<ContainerScope, 'sharing' | 'rebuild' | 'splice'> {
	outer: CstNode;
	/** Where `outer` stands, read before the lift: its numbering counts across a loose list's runs. */
	outerPlace: ListPlace;
	nested: CstNode;
	parent: CstNode;
	/** Puts `blocks` right after `outer` in its parent; needed only where `liftStartsRun` holds. */
	besideOuter?: (blocks: CstNode[]) => void;
}

/** The moves of `liftNestedItem`, made on `writes`: the item at `at` follows its parent item,
 *  holding everything after it. Returns its list's index beside `outer` and its index there. */
export function liftItemOut(
	at: NestedItemAt,
	writes: LiftWrites,
	grammar: GrammarView
): [number, number] {
	const { parentItemIdx, nestedIdxInParent, nestedItemIdx } = at;
	const { outer, outerPlace, nested, parent, sharing, rebuild } = writes;
	const startsRun =
		!!writes.besideOuter && liftStartsRun(parent.children!, nestedIdxInParent, nestedItemIdx);
	const trivia = nested.leadingTrivia;
	let run: CstNode | null = null;
	return keepingListOrder(
		() => [outer],
		() => {
			// The promoted item is moved and written (marker normalization, renumbering), so copy it
			// before it leaves the nested list.
			const item = ensureUnsharedChild(nested, nestedItemIdx, sharing);
			const outerNumbering = numberingOfList(outerPlace);
			const nestedNumbering = numberingOfList({
				siblings: parent.children!,
				index: nestedIdxInParent
			});
			const laterItems = nested.children!.slice(nestedItemIdx + 1);
			spliceChildren(nested, nestedItemIdx, 1 + laterItems.length, []);
			const laterBlocks = parent.children!.slice(nestedIdxInParent + 1);
			spliceChildren(parent, nestedIdxInParent + 1, laterBlocks.length, []);
			const ordered = metadataOf(nested, 'list').ordered;
			adoptAsLastChildren(item, laterItems, ordered, nestedNumbering, sharing, grammar, rebuild);
			appendLaterBlocks(item, laterBlocks, sharing);
			if (laterItems.length + laterBlocks.length > 0) rebuild(item);
			normalizeItemMarkerToList(item, outer, grammar);
			let promotedAt = parentItemIdx + 1;
			spliceChildren(outer, promotedAt, 0, [item]);

			// What the move emptied goes, up to this list, which now holds the promoted item.
			const outerCount = outer.children!.length;
			cascadeCleanupEmptyAncestors(outer, writes, [
				parentItemIdx,
				nestedIdxInParent,
				nestedItemIdx
			]);
			promotedAt -= outerCount - outer.children!.length;

			// The items left in the nested list are the ones above the lifted item, so they keep theirs.
			renumberOrderedList(outer, promotedAt, outerNumbering, sharing, grammar);
			if (!startsRun) return [outerPlace.index, promotedAt];

			// The blank lines above the item stay above it, so it and the items after it are a run.
			let blanks = 0;
			while (isBlankParagraph(parent.children!.at(-1 - blanks) ?? { kind: '', raw: '' })) blanks++;
			const gap = parent.children!.slice(parent.children!.length - blanks);
			spliceChildren(parent, parent.children!.length - blanks, blanks, []);
			const tail = outer.children!.slice(promotedAt);
			spliceChildren(outer, promotedAt, tail.length, []);
			run = buildListShell(metadataOf(outer, 'list').ordered, tail);
			run.leadingTrivia = trivia;
			sharing.stamp(run);
			rebuild(run);
			writes.besideOuter!([...gap, run]);
			return [outerPlace.index + gap.length + 1, 0];
		},
		() => (run ? [outer, run] : [outer])
	);
}

/** The siblings after a lifted item become its last children: in its last child when that's a
 *  sublist of the same kind, else in a new one after everything it holds. */
function adoptAsLastChildren(
	item: CstNode,
	later: CstNode[],
	ordered: boolean,
	nestedNumbering: OrderedNumbering,
	sharing: SharingState,
	grammar: GrammarView,
	rebuild: (node: CstNode) => void
): void {
	if (later.length === 0 || !item.children) return;
	const last = item.children.length - 1;
	if (isListOfKind(item.children[last], ordered)) {
		const list = ensureUnsharedChild(item, last, sharing);
		const numbering = numberingOfList({ siblings: item.children, index: last });
		const first = list.children!.length;
		spliceChildren(list, first, 0, later);
		joinItemsToList(list, first, numbering, sharing, grammar);
	} else {
		const shell = buildListShell(ordered, later);
		sharing.stamp(shell);
		spliceChildren(item, item.children.length, 0, [shell]);
		// A fresh sublist starts at 1 and counts the way the list the items came from did.
		const numbering = { ...FRESH_LIST, step: nestedNumbering.step };
		// Write, then read back (tree-operations/unshare.ts) before the writes below.
		renumberOrderedList(item.children[item.children.length - 1], 0, numbering, sharing, grammar);
	}
	const at = item.children.length - 1;
	const list = item.children[at];
	rebuild(list);
	settleSublistSeparator(item.children, at);
}

/** What followed the lifted item's sublist inside its old parent item (a paragraph, another
 *  sublist) follows it in the lifted item, each block keeping the blank line it had above it. */
function appendLaterBlocks(item: CstNode, later: CstNode[], sharing: SharingState): void {
	if (later.length === 0 || !item.children?.length) return;
	const at = item.children.length;
	spliceChildren(item, at, 0, later);
	const trivia = separatorBelow(item.children[at - 1], item.children[at]);
	if (trivia !== null) {
		ensureUnsharedChild(item, at, sharing).leadingTrivia = trivia;
	} else if (lacksSublistSeparator(item.children, at)) {
		ensureUnsharedChild(item, at, sharing);
		settleSublistSeparator(item.children, at);
	}
}

/** The line `below` needs above it to read back where it now stands, or null to keep its own. */
function separatorBelow(above: CstNode, below: CstNode): string | null {
	// An item whose first line is empty ends at a blank line, so nothing it holds may follow one.
	if (above.kind === 'paragraph' && isBlankText(above.raw)) {
		return below.leadingTrivia === '' ? null : '';
	}
	// Two same-kind lists with no line between them would read back as one.
	const merges =
		above.kind === 'list' &&
		isListOfKind(below, metadataOf(above, 'list').ordered) &&
		below.leadingTrivia === '';
	return merges ? ownTrailingLineEnding(above.raw) : null;
}

/** A list a move creates starts at 1. */
const FRESH_LIST: OrderedNumbering = numberingOf(null, null);

function isListOfKind(node: NodeView | undefined, ordered: boolean): boolean {
	return node?.kind === 'list' && metadataOf(node, 'list').ordered === ordered;
}
