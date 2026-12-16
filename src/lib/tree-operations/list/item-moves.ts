/**
 * The two list item moves Tab and Shift+Tab make: nest an item under the item above it, or lift a
 * nested item out to its parent's list. A caret's own key commits one move; a range's key makes all
 * of its moves inside one commit (`nestItemBelow`, `liftItemBelow`). Both run the same moves, so an
 * item moves the same way whichever asked. Writes go through the commit's scope views only, never
 * a node read before it.
 */

import type { CommitLanding, ContainerScope } from '../../action-contracts';
import { metadataOf, type CstNode } from '../../core/nodes';
import type { DocumentView, NodeView } from '../../core/node-views';
import { blockNodeAt } from '../node-primitives';
import { previousRun } from './list-runs';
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
import { containerScopeState } from '../parent-scope';
import type { MultiScopeTarget, PasteCommitCoordinator } from '../commit-deps';
import type { ScopedOpDescriptor } from '../../schema/operations';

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
	const doc = commits.getDocScope().node as unknown as DocumentView;
	const place = nestPlace(doc, [...list.path, itemIndex]);
	if (!place) return Promise.resolve(false);
	if (place.runAt !== null) return nestAcrossRuns(commits, grammar, list, place, landing);

	const node = list.node;
	const prevItem = node.children![itemIndex - 1];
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
		mutate: ([outerScope, destScope]) => {
			const writes: NestWrites = {
				list: outerScope.node,
				listPlace: outerScope.place!,
				dest: destScope.node,
				destPlace: existingNestedList ? destScope.place! : null,
				sharing: outerScope.sharing,
				rebuild: destScope.rebuild
			};
			movedTo = keepingListOrder(
				() => [outerScope.node],
				() => nestItemIn(writes, itemIndex, grammar)
			);
			return [
				{ op: 'delete', at: itemIndex, count: 1 },
				{ op: 'insert', at: destScope.children.length - 1, count: 1 }
			];
		},
		op: indentOp(list.path, itemIndex),
		landing: () => landing([...list.path, ...movedTo])
	});
}

/** The containers a nest writes, each one the caller owns: `dest` is the item above, or its last
 *  child when that's a sublist of the list's kind, standing at `destPlace`. */
interface NestWrites extends Pick<ContainerScope, 'sharing' | 'rebuild'> {
	list: CstNode;
	listPlace: ListPlace;
	dest: CstNode;
	destPlace: ListPlace | null;
}

/** The move of `nestListItem`, made on `writes`; returns the moved item's path below the list. */
function nestItemIn(writes: NestWrites, itemIndex: number, grammar: GrammarView): number[] {
	const { list, dest, destPlace, sharing } = writes;
	const ordered = metadataOf(list, 'list').ordered;
	const outerNumbering = numberingOfList(writes.listPlace);
	const movedItem = list.children![itemIndex];
	spliceChildren(list, itemIndex, 1, []);
	let movedTo: number[];
	// Each branch renumbers the moved item's marker through `sharing`, which copies it first.
	if (destPlace) {
		const destNumbering = numberingOfList(destPlace);
		spliceChildren(dest, dest.children!.length, 0, [movedItem]);
		// The item takes the sublist's marker style, as a paste does; a fresh list has none.
		const at = dest.children!.length - 1;
		joinItemsToList(dest, at, destNumbering, sharing, grammar);
		movedTo = [itemIndex - 1, destPlace.index, at];
	} else {
		const shell = buildListShell(ordered, [movedItem]);
		sharing.stamp(shell);
		spliceChildren(dest, dest.children!.length, 0, [shell]);
		const at = dest.children!.length - 1;
		// Write, then read back (tree-operations/unshare.ts): the writes below go through the
		// value in the tree, not the list the proxy has observed.
		const destList = dest.children![at];
		renumberOrderedList(destList, 0, FRESH_LIST, sharing, grammar);
		// A new sublist sits below the commit's chain, which never rebuilds it; the blank-line
		// rule below reads its bytes too.
		writes.rebuild(destList);
		settleSublistSeparator(dest.children!, at);
		movedTo = [itemIndex - 1, at, 0];
	}
	renumberOrderedList(list, itemIndex, outerNumbering, sharing, grammar);
	return movedTo;
}

/** Nests a loose list run's first item under the run above's last, the blank lines staying above it,
 *  so only its own lines change indent; the rest of its run joins the run above. */
function nestAcrossRuns(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	list: MultiScopeTarget,
	place: RunPlace,
	landing: (movedTo: number[]) => Landed
): Promise<boolean> {
	const doc = commits.getDocScope().node as unknown as DocumentView;
	const above = { listPath: [...place.parentPath, place.runAt], index: place.runLast };
	const run = blockNodeAt(doc, above.listPath)!;
	const prevItem = run.children![above.index];

	const parent = parentScopeOf(commits, list.path);
	const runAt = above.listPath[above.listPath.length - 1];
	const at = list.path[list.path.length - 1];
	const itemPath = [...above.listPath, above.index];
	const scopes = [
		parent,
		{ node: run, state: containerScopeState(commits, run), path: above.listPath },
		{ node: prevItem, state: containerScopeState(commits, prevItem), path: itemPath }
	] as const;
	let movedTo: number[] = [];
	return commits.commitMultiScope({
		scopes,
		snapshot: { path: docPathFrom([...list.path, 0]), offset: 0 },
		mutate: ([parentScope, runScope, itemScope]) => {
			const writes: AcrossRunsWrites = {
				parent: parentScope.body,
				run: runScope.node,
				runPlace: runScope.place!,
				item: itemScope.node,
				sharing: parentScope.sharing,
				rebuild: itemScope.rebuild
			};
			const done = keepingListOrder(
				() => [run, list.node],
				() => nestAcrossRunsIn(writes, runAt, at, grammar),
				() => [parentScope.children[runAt]]
			);
			movedTo = [...itemPath, done.last, 0];
			return [
				{ op: 'delete', at: runAt + 1, count: at - runAt },
				done.rest > 0 ? { op: 'insert', at: done.from, count: done.rest } : { op: 'noop' },
				{ op: 'insert', at: done.held + 1, count: done.last - done.held }
			];
		},
		// Indexed as in the run above, as if the item stood right after its last.
		op: indentOp(above.listPath, above.index + 1),
		landing: () => landing(movedTo)
	});
}

/** The containers a nest across runs writes, each one the caller owns: the block list holding both
 *  runs, the run above, standing at `runPlace`, and that run's last item. */
interface AcrossRunsWrites extends Pick<ContainerScope, 'sharing' | 'rebuild'> {
	parent: { children?: CstNode[] };
	run: CstNode;
	runPlace: ListPlace;
	item: CstNode;
}

/** The move of `nestAcrossRuns` for the run at `at` in `writes.parent`, the run above at `runAt`. */
function nestAcrossRunsIn(
	writes: AcrossRunsWrites,
	runAt: number,
	at: number,
	grammar: GrammarView
) {
	const { parent, run, item, sharing } = writes;
	const own = parent.children![at];
	const ordered = metadataOf(own, 'list').ordered;
	const numbering = numberingOfList(writes.runPlace);
	// The runs below count on from the run above once this one is gone.
	const carry = holdOrderedRun(parent as CstNode, at);
	// The blank paragraphs between the runs, then the run itself, leave the parent.
	const gap = parent.children!.slice(runAt + 1, at);
	spliceChildren(parent as CstNode, runAt + 1, at - runAt, []);
	const [moved, ...rest] = own.children!;
	const shell = buildListShell(ordered, [moved]);
	shell.leadingTrivia = own.leadingTrivia;
	sharing.stamp(shell);
	const held = item.children!.length - 1;
	const continues = isListOfKind(item.children![held], ordered);
	spliceChildren(item, held + 1, 0, [...gap, shell]);
	const last = item.children!.length - 1;
	const destList = item.children![last];
	if (continues) {
		normalizeItemMarkerToList(
			ensureUnsharedChild(destList, 0, sharing),
			item.children![held],
			grammar
		);
	}
	const destNumbering = continues
		? numberingOfList({ siblings: item.children!, index: last })
		: FRESH_LIST;
	renumberOrderedList(destList, 0, destNumbering, sharing, grammar);
	writes.rebuild(destList);

	// The rest of the run follows the moved item's line flush, so it joins the run above.
	const from = run.children!.length;
	spliceChildren(run, from, 0, rest);
	renumberOrderedList(run, from, numbering, sharing, grammar);
	carry?.(true, sharing, grammar);
	return { held, last, from, rest: rest.length };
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
			// A lift that starts a run leaves the lifted item heading a list beside `outer`.
			const [listAt, index] = keepingListOrder(
				() => [outerScope.node],
				() => liftItemOut(at, writes, grammar),
				([moved]) =>
					moved === outerAt ? [outerScope.node] : [outerScope.node, besideScope!.children[moved]]
			);
			carry?.(true, outerScope.sharing, grammar);
			promotedTo = [...outer.path.slice(0, -1), listAt, index];
			const changes = ledgers.map((ledger) => {
				const change = ledger.read();
				ledger.release();
				return change;
			});
			return besideScope ? [beside, ...changes] : changes;
		},
		op: liftOp(outer.path, parentItemIdx, nestedItemIdx),
		landing: () => landing(promotedTo)
	});
}

// ── Several moves in one commit ────────────────────────────────────────────

/** A commit's document scope, which a gesture moving several items writes them all through. */
export type MoveScope = Pick<
	ContainerScope,
	'body' | 'own' | 'splice' | 'writeLeaf' | 'sharing' | 'rebuild'
>;

/** A block list a move reads: the document's working body, or a container. */
type BlockList = { children?: readonly NodeView[] };

/** The event the nest of the item at `itemPath` in `top` reports, as the caret's Tab would; null
 *  where the item has nowhere to go. */
export function nestOpAt(top: BlockList, itemPath: readonly number[]): ScopedOpDescriptor | null {
	const at = nestPlace(top, itemPath);
	if (!at) return null;
	return at.runAt === null
		? indentOp(itemPath.slice(0, -1), at.index)
		: indentOp([...at.parentPath, at.runAt], at.runLast + 1);
}

/** The event the lift of the item at `itemPath` in `top` reports, as the caret's Shift+Tab would;
 *  null where its list sits in no item of another list. */
export function liftOpAt(top: BlockList, itemPath: readonly number[]): ScopedOpDescriptor | null {
	const at = liftPlace(top, itemPath);
	return at && liftOp(at.outerPath, at.item.parentItemIdx, at.item.nestedItemIdx);
}

/** Nests the item at `itemPath` below `scope` as `nestListItem` does; false where nothing moved. */
export function nestItemBelow(scope: MoveScope, itemPath: number[], grammar: GrammarView): boolean {
	const at = nestPlace(scope.body, itemPath);
	if (!at) return false;
	const { parentPath, listAt, index } = at;
	const parent = blockListAt(scope, parentPath);
	if (at.runAt !== null) {
		const run = ownedAt(scope, [...parentPath, at.runAt]);
		nestAcrossRunsIn(
			{
				parent,
				run,
				runPlace: { siblings: parent.children!, index: at.runAt },
				item: ownedAt(scope, [...parentPath, at.runAt, at.runLast]),
				sharing: scope.sharing,
				rebuild: scope.rebuild
			},
			at.runAt,
			listAt,
			grammar
		);
		return true;
	}
	const listPath = [...parentPath, listAt];
	const prevPath = [...listPath, index - 1];
	const list = ownedAt(scope, listPath);
	const prev = ownedAt(scope, prevPath);
	const lastIdx = prev.children!.length - 1;
	const intoSublist = isListOfKind(prev.children![lastIdx], metadataOf(list, 'list').ordered);
	// The commit numbers on the later runs of a list it scopes; this list sits below its scope.
	const carry = holdOrderedRun(parent as CstNode, listAt);
	nestItemIn(
		{
			list,
			listPlace: { siblings: parent.children!, index: listAt },
			dest: intoSublist ? ownedAt(scope, [...prevPath, lastIdx]) : prev,
			destPlace: intoSublist ? { siblings: prev.children!, index: lastIdx } : null,
			sharing: scope.sharing,
			rebuild: scope.rebuild
		},
		index,
		grammar
	);
	carry?.(true, scope.sharing, grammar);
	return true;
}

/** Lifts the item at `itemPath` below `scope` as `liftNestedItem` does; false where nothing moved. */
export function liftItemBelow(scope: MoveScope, itemPath: number[], grammar: GrammarView): boolean {
	const at = liftPlace(scope.body, itemPath);
	if (!at) return false;
	const { outerPath, item } = at;
	const outerParent = blockListAt(scope, outerPath.slice(0, -1));
	const outerAt = outerPath[outerPath.length - 1];
	const parentPath = [...outerPath, item.parentItemIdx];
	const parent = ownedAt(scope, parentPath);
	const startsRun = liftStartsRun(parent.children!, item.nestedIdxInParent, item.nestedItemIdx);
	// The commit numbers on the later runs of a list it scopes; this list sits below its scope.
	const carry = holdOrderedRun(outerParent as CstNode, outerAt);
	liftItemOut(
		item,
		{
			outer: ownedAt(scope, outerPath),
			outerPlace: { siblings: outerParent.children!, index: outerAt },
			nested: ownedAt(scope, [...parentPath, item.nestedIdxInParent]),
			parent,
			sharing: scope.sharing,
			rebuild: scope.rebuild,
			splice: (rel, from, count, add) => scope.splice([...outerPath, ...rel], from, count, add),
			besideOuter: startsRun
				? (blocks) => spliceChildren(outerParent as CstNode, outerAt + 1, 0, blocks)
				: undefined
		},
		grammar
	);
	carry?.(true, scope.sharing, grammar);
	return true;
}

/** Where the item at `itemPath` nests: under the item above in its list, or, for a list's first
 *  item, under the last item of the run above (`runAt`); null where it has nowhere to go. */
type NestPlace = { parentPath: number[]; listAt: number; index: number } & (
	{ runAt: null } | RunPlace
);
type RunPlace = { parentPath: number[]; runAt: number; runLast: number };

function nestPlace(top: BlockList, itemPath: readonly number[]): NestPlace | null {
	const parentPath = itemPath.slice(0, -2);
	const listAt = itemPath[itemPath.length - 2];
	const index = itemPath[itemPath.length - 1];
	const siblings = nodeIn(top, parentPath)?.children;
	const list = siblings?.[listAt];
	if (!siblings || list?.kind !== 'list' || !list.children?.[index]) return null;
	if (index > 0) {
		return list.children[index - 1].children ? { parentPath, listAt, index, runAt: null } : null;
	}
	const runAt = previousRun(siblings, listAt);
	const runLast = (siblings[runAt]?.children?.length ?? 0) - 1;
	if (runAt < 0 || !siblings[runAt].children![runLast]?.children) return null;
	return { parentPath, listAt, index, runAt, runLast };
}

/** Where the item at `itemPath` lifts to: the list holding the item its own list sits in. */
function liftPlace(top: BlockList, itemPath: readonly number[]) {
	const outerPath = itemPath.slice(0, -3);
	if (outerPath.length === 0) return null;
	const item: NestedItemAt = {
		parentItemIdx: itemPath[itemPath.length - 3],
		nestedIdxInParent: itemPath[itemPath.length - 2],
		nestedItemIdx: itemPath[itemPath.length - 1]
	};
	const outer = nodeIn(top, outerPath);
	const nested = outer?.children?.[item.parentItemIdx]?.children?.[item.nestedIdxInParent];
	return nested?.children?.[item.nestedItemIdx] ? { outerPath, item } : null;
}

function nodeIn(top: BlockList, path: readonly number[]): BlockList | undefined {
	let node: BlockList | undefined = top;
	for (const i of path) node = node?.children?.[i];
	return node;
}

/** The block list at `path` below `scope`, owned: the scope's own body at its root. */
function blockListAt(scope: MoveScope, path: readonly number[]): { children?: CstNode[] } {
	return path.length === 0 ? scope.body : ownedAt(scope, path);
}

const ownedAt = (scope: MoveScope, path: readonly number[]): CstNode => scope.own(path).at(-1)!;

const indentOp = (listPath: readonly number[], itemIndex: number): ScopedOpDescriptor => ({
	kind: 'replaceBlock',
	detail: { action: 'indentItem', itemIndex },
	eventPath: docPathFrom(listPath)
});

const liftOp = (
	outerPath: readonly number[],
	parentItemIdx: number,
	nestedItemIdx: number
): ScopedOpDescriptor => ({
	kind: 'replaceBlock',
	detail: { action: 'promoteNestedItem', parentItemIdx, nestedItemIdx },
	eventPath: docPathFrom(outerPath)
});

/** The scope of the block list holding the list at `listPath`: a container, or the document. */
function parentScopeOf(commits: ItemMoveCommits, listPath: readonly number[]): MultiScopeTarget {
	const docScope = commits.getDocScope();
	const path = listPath.slice(0, -1);
	const node = path.length > 0 && blockNodeAt(docScope.node as unknown as DocumentView, path);
	return node ? { node, state: containerScopeState(commits, node), path } : docScope;
}

/** Whether a lift of item `nestedItemIdx` of the sublist `parentChildren[nestedIdxInParent]` has a
 *  blank line above it, which stays there, so the item starts a run of the outer list. */
function liftStartsRun(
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
	cascadeCleanupEmptyAncestors(outer, writes, [parentItemIdx, nestedIdxInParent, nestedItemIdx]);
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
	const run = buildListShell(metadataOf(outer, 'list').ordered, tail);
	run.leadingTrivia = trivia;
	sharing.stamp(run);
	rebuild(run);
	writes.besideOuter!([...gap, run]);
	return [outerPlace.index + gap.length + 1, 0];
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
