/**
 * The two list item moves Tab and Shift+Tab make: nest an item under the item above it, or lift a
 * nested item out to its parent's list. Each writes through a commit's scope, never a node read
 * before it: a caret's key commits one move, a range's key all of its moves in one commit, so an
 * item moves the same way whichever asked. The scope is the narrowest block holding every write,
 * the document only when one lands at the top level (`moveTarget`).
 */

import type { CommitLanding, ContainerScope } from '../../action-contracts';
import { metadataOf, type CstNode } from '../../core/nodes';
import type { DocumentView, NodeView } from '../../core/node-views';
import { previousRun } from './list-runs';
import type { GrammarView } from '../../schema/block-openers';
import type { SharingState } from '../sharing';
import { docPathFrom, type DocPath } from '../../core/coordinate-spaces';
import { ensureUnsharedChild } from '../unshare';
import { trackChildIds, type StructuralChange } from '../structural-change';
import { spliceChildren } from '../children';
import { cascadeCleanupEmptyAncestors } from '../cleanup';
import { isBlankParagraph } from '../../core/parser';
import { leavesOnEnter } from './empty-check';
import {
	holdOrderedRun,
	joinItemsToList,
	numberingOf,
	numberingOfList,
	renumberOrderedList,
	type ListPlace,
	joinItemToList,
	type OrderedNumbering
} from './ordered-markers';
import { buildListShell } from './list-builders';
import { lacksSublistSeparator, settleSublistSeparator } from './sublist-separator';
import { isBlankText, ownTrailingLineEnding } from '../../core/lines';
import { keepingListOrder } from './keeping-order';
import type { MultiScopeTarget, PasteCommitCoordinator } from '../commit-deps';
import type { OperationDetailMap } from '../../schema/operations';
import type { BodyParent } from '../node-primitives';
import { containerScopeState } from '../parent-scope';

/** What item moves commit through: the scope of the block holding their writes, or the document's. */
export type ItemMoveCommits = Pick<PasteCommitCoordinator, 'commitMultiScope' | 'resolveState'> & {
	getDocScope(): MultiScopeTarget;
};

type Landed = ReturnType<CommitLanding>;

/** Nests item `itemIndex` of the list at `listPath` at the end of the item above, the run above's
 *  last for item 0; in its last child when that's a same-kind sublist. `landing` gets its path. */
export function nestListItem(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	listPath: readonly number[],
	itemIndex: number,
	landing: (movedTo: number[]) => Landed = () => null
): Promise<boolean> {
	return commitMove(commits, grammar, 'nest', [...listPath, itemIndex], landing);
}

/** Lifts item `nestedItemIdx` of `nestedList`, a sublist of item `parentItemIdx` of the list at
 *  `outerPath`, to just after that item, taking everything after it there as its own children. */
export function liftNestedItem(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	outerPath: readonly number[],
	parentItemIdx: number,
	nestedList: NodeView,
	nestedItemIdx: number,
	landing: (movedTo: number[]) => Landed = () => null
): Promise<boolean> {
	const doc = commits.getDocScope().node as unknown as DocumentView;
	const nestedAt = nodeIn(doc, [...outerPath, parentItemIdx])?.children?.indexOf(nestedList) ?? -1;
	if (nestedAt === -1) return Promise.resolve(false);
	const itemPath = [...outerPath, parentItemIdx, nestedAt, nestedItemIdx];
	return commitMove(commits, grammar, 'lift', itemPath, landing);
}

/** One move as its own commit, named as a range's first move would be. */
function commitMove(
	commits: ItemMoveCommits,
	grammar: GrammarView,
	move: 'nest' | 'lift',
	itemPath: number[],
	landing: (movedTo: number[]) => Landed
): Promise<boolean> {
	const doc = commits.getDocScope().node as unknown as DocumentView;
	const op = itemMoveOp(doc, move, itemPath);
	if (!op) return Promise.resolve(false);
	// The block list holding the moved item's list, or the list it lifts out of.
	const around = itemPath.slice(0, move === 'nest' ? -2 : -4);
	const target = moveTarget(commits, [{ move, path: itemPath }]);
	let movedTo: number[] = [];
	return commits.commitMultiScope({
		scopes: [target.scope],
		snapshot: { path: docPathFrom(itemPath), offset: 0 },
		mutate: ([view]) => [
			target.write(view, (scope) => {
				// A range's press checks its moves once, as a whole (G1.58).
				movedTo = keepingListOrder(
					() => nodeIn(scope.body, around)?.children ?? [],
					() => (move === 'nest' ? nestItemBelow : liftItemBelow)(scope, itemPath, grammar)!
				);
			})
		],
		op,
		landing: () => landing(movedTo)
	});
}

// ── The scope a press commits over ─────────────────────────────────────────

/** A move a press plans: the item at `path`, nested or lifted. */
export interface PlannedMove {
	path: readonly number[];
	move: 'nest' | 'lift';
}

/** The one scope a press commits over, and how its moves write through that scope's view. */
export interface MoveTarget {
	scope: MultiScopeTarget;
	/** Runs `moves` on `view` as a scope read from the document root, and returns what they did
	 *  to the scope's own block list. */
	write(view: ContainerScope, moves: (scope: MoveScope) => void): StructuralChange;
}

/** The scope of the narrowest block holding every block a press writes, its moves' and those of the
 *  `leaves` whose lines it shifts: the document's only when one is at the top level. */
export function moveTarget(
	commits: ItemMoveCommits,
	moves: readonly PlannedMove[],
	leaves: readonly (readonly number[])[] = []
): MoveTarget {
	const doc = commits.getDocScope().node as unknown as DocumentView;
	const roots: (readonly number[])[] = leaves.map((leaf) => leaf.slice(0, -1));
	for (const planned of moves) {
		const root = moveRoot(doc, planned);
		if (root) roots.push(root);
	}
	const home = roots.length > 0 ? roots.reduce(sharedPrefix) : [];
	if (home.length === 0) {
		return {
			scope: commits.getDocScope(),
			write: (view, write) => tracked(view.body, () => write(view))
		};
	}
	const node = nodeIn(doc, home) as NodeView;
	return {
		scope: { node, state: containerScopeState(commits, node), path: [...home] },
		write: (view, write) => {
			const live = commits.getDocScope().node as unknown as DocumentView;
			return tracked(view.node, () => write(homeScope(view, live, home)));
		}
	};
}

function tracked(ids: { children?: CstNode[]; childIds?: string[] }, write: () => void) {
	const ledger = trackChildIds(ids);
	write();
	const change = ledger.read();
	ledger.release();
	return change;
}

/** The block list a planned move writes: its own list, or the one holding that list where the move
 *  writes beside it (a loose list's run joins the run above, or a lift starts a run). */
function moveRoot(doc: DocumentView, { move, path }: PlannedMove): number[] | null {
	const at = move === 'nest' ? nestPlace(doc, path) : liftPlace(doc, path);
	if (!at) return null;
	const list = path.slice(0, move === 'nest' ? -1 : -3);
	const beside = 'startsRun' in at ? at.startsRun : at.runAt !== null;
	return beside ? list.slice(0, -1) : list;
}

const sharedPrefix = (a: readonly number[], b: readonly number[]) => {
	const at = a.findIndex((i, d) => b[d] !== i);
	return at === -1 ? a : a.slice(0, at);
};

/** `view`, the commit's scope over the block at `home`, as a move scope read from the document
 *  root: paths stay the document's, and a copy, splice or leaf write outside `home` throws. */
function homeScope(view: ContainerScope, doc: DocumentView, home: readonly number[]): MoveScope {
	const below = (path: readonly number[]) => {
		if (home.some((i, d) => path[d] !== i)) throw outside(home);
		return path.slice(home.length);
	};
	return {
		// Read only: the moves read the list's place and numbering there.
		body: readOnly(doc, home) as unknown as BodyParent,
		own: (path) =>
			path.length < home.length
				? [readOnly(nodeIn(doc, path) as CstNode, home)]
				: [view.node, ...view.own(below(path))],
		splice: (path, at, count, add) => view.splice(below(path), at, count, add),
		writeLeaf: (path, write) => view.writeLeaf(below(path), write),
		sharing: view.sharing,
		rebuild: view.rebuild
	};
}

const outside = (home: readonly number[]) =>
	new Error(`a list move wrote outside its scope at [${home.join(',')}]`);

/** `target` and its children array, each refusing every write: what lies above a move's scope. */
function readOnly<T extends object>(target: T, home: readonly number[]): T {
	const refuse = () => {
		throw outside(home);
	};
	const view = new Proxy(target, {
		get: (on, key) => {
			const value = Reflect.get(on, key);
			return key === 'children' && value ? readOnly(value, home) : value;
		},
		set: refuse,
		defineProperty: refuse,
		deleteProperty: refuse
	});
	aboveScope.add(view);
	return view;
}

const aboveScope = new WeakSet<object>();

/** The carry of the list at `at` in `parent`'s later runs, for a move to run; none above the move's
 *  scope, where the commit counts the scope's own later runs on. */
const carryBelow = (parent: { children?: CstNode[] }, at: number) =>
	aboveScope.has(parent) ? null : holdOrderedRun(parent as CstNode, at);

// ── Moves inside a commit ──────────────────────────────────────────────────

/** A commit's scope as a move writes through it: the document's, or one list's read from the
 *  document root (`homeScope`), so a move's paths are the document's either way. */
export type MoveScope = Pick<
	ContainerScope,
	'body' | 'own' | 'splice' | 'writeLeaf' | 'sharing' | 'rebuild'
>;

/** A block list a move reads: the document's working body, or a container. */
type BlockList = { kind?: string; children?: readonly NodeView[] };

/** The event an item move reports: the move's own detail, at its list. */
export interface ItemMoveOp {
	kind: 'replaceBlock';
	detail: Extract<OperationDetailMap['replaceBlock'], { action: unknown }>;
	eventPath: DocPath;
}

/** The event the move of the item at `itemPath` in `top` reports; null where it can't move. */
export function itemMoveOp(
	top: BlockList,
	move: 'nest' | 'lift',
	itemPath: readonly number[]
): ItemMoveOp | null {
	if (move === 'lift') {
		const at = liftPlace(top, itemPath);
		return at && liftOp(at.outerPath, at.item.parentItemIdx, at.item.nestedItemIdx);
	}
	const at = nestPlace(top, itemPath);
	if (!at) return null;
	// A run's first item is indexed as in the run above, as if it stood right after its last.
	return at.runAt === null
		? indentOp(itemPath.slice(0, -1), at.index)
		: indentOp([...at.parentPath, at.runAt], at.runLast + 1);
}

/** Nests the item at `itemPath` below `scope` under the item above it, or, for a loose list run's
 *  first item, the run above's last; returns where it landed, or null where it has nowhere to go. */
export function nestItemBelow(
	scope: MoveScope,
	itemPath: number[],
	grammar: GrammarView
): number[] | null {
	const at = nestPlace(scope.body, itemPath);
	if (!at) return null;
	return at.runAt === null ? nestInList(scope, at, grammar) : nestAcrossRuns(scope, at, grammar);
}

/** Nests item `index` of its list at the end of the item above; in its last child when that's a
 *  same-kind sublist. */
function nestInList(scope: MoveScope, at: NestPlace, grammar: GrammarView): number[] {
	const { parentPath, listAt, index } = at;
	const { sharing } = scope;
	const parent = blockListAt(scope, parentPath);
	const listPath = [...parentPath, listAt];
	const prevPath = [...listPath, index - 1];
	const list = ownedAt(scope, listPath);
	const prev = ownedAt(scope, prevPath);
	const ordered = metadataOf(list, 'list').ordered;
	const lastIdx = prev.children!.length - 1;
	const intoSublist = isListOfKind(prev.children![lastIdx], ordered);
	// A list's later runs count on from it, whichever block list holds it.
	const carry = carryBelow(parent, listAt);
	const outerNumbering = numberingOfList({ siblings: parent.children!, index: listAt });
	const movedItem = list.children![index];
	spliceChildren(list, index, 1, []);
	let movedTo: number[];
	// Each branch renumbers the moved item's marker through `sharing`, which copies it first.
	if (intoSublist) {
		const dest = ownedAt(scope, [...prevPath, lastIdx]);
		// A plugin can leave a sublist with no items spelled as no children at all.
		dest.children ??= [];
		const destNumbering = numberingOfList({ siblings: prev.children!, index: lastIdx });
		spliceChildren(dest, dest.children.length, 0, [movedItem]);
		// The item takes the sublist's style and indent, as a paste does; a fresh list has none.
		const last = dest.children!.length - 1;
		joinItemsToList(dest, last, destNumbering, sharing, grammar);
		movedTo = [...prevPath, lastIdx, last];
	} else {
		const shell = buildListShell(ordered, [movedItem]);
		sharing.stamp(shell);
		spliceChildren(prev, prev.children!.length, 0, [shell]);
		const last = prev.children!.length - 1;
		// Write, then read back (tree-operations/unshare.ts): the writes below go through the
		// value in the tree, not the list the proxy has observed.
		const destList = prev.children![last];
		renumberOrderedList(destList, 0, FRESH_LIST, sharing, grammar);
		// A new sublist sits below the commit's chain, which never rebuilds it; the blank-line
		// rule below reads its bytes too.
		scope.rebuild(destList);
		settleSublistSeparator(prev.children!, last);
		movedTo = [...prevPath, last, 0];
	}
	renumberOrderedList(list, index, outerNumbering, sharing, grammar);
	carry?.(true, sharing, grammar);
	return movedTo;
}

/** Nests a loose list run's first item under the run above's last, the blank lines staying above it,
 *  so only its own lines change indent; the rest of its run joins the run above. */
function nestAcrossRuns(scope: MoveScope, at: RunPlace, grammar: GrammarView): number[] {
	const { parentPath, listAt, runAt, runLast } = at;
	const { sharing } = scope;
	const parent = blockListAt(scope, parentPath);
	const run = ownedAt(scope, [...parentPath, runAt]);
	const item = ownedAt(scope, [...parentPath, runAt, runLast]);
	const own = parent.children![listAt];
	const ordered = metadataOf(own, 'list').ordered;
	const numbering = numberingOfList({ siblings: parent.children!, index: runAt });
	// The runs below count on from the run above once this one is gone.
	const carry = carryBelow(parent, listAt);
	// The blank paragraphs between the runs, then the run itself, leave the parent.
	const gap = parent.children!.slice(runAt + 1, listAt);
	spliceChildren(parent as CstNode, runAt + 1, listAt - runAt, []);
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
		const above = item.children![held];
		const nested = ensureUnsharedChild(destList, 0, sharing);
		joinItemToList(nested, above, above.children!.length, grammar);
	}
	const destNumbering = continues
		? numberingOfList({ siblings: item.children!, index: last })
		: FRESH_LIST;
	renumberOrderedList(destList, 0, destNumbering, sharing, grammar);
	scope.rebuild(destList);

	// The rest of the run follows the moved item's line flush, so it joins the run above.
	const from = run.children!.length;
	spliceChildren(run, from, 0, rest);
	renumberOrderedList(run, from, numbering, sharing, grammar);
	carry?.(true, sharing, grammar);
	return [...parentPath, runAt, runLast, last, 0];
}

/** Lifts the item at `itemPath` below `scope` to just after the item holding its list; returns
 *  where it landed, or null where its list sits in no item of another list. */
export function liftItemBelow(
	scope: MoveScope,
	itemPath: number[],
	grammar: GrammarView
): number[] | null {
	const at = liftPlace(scope.body, itemPath);
	if (!at) return null;
	const { outerPath, item, startsRun } = at;
	const outerParentPath = outerPath.slice(0, -1);
	const outerParent = blockListAt(scope, outerParentPath);
	const outerAt = outerPath[outerPath.length - 1];
	const parentPath = [...outerPath, item.parentItemIdx];
	const parent = ownedAt(scope, parentPath);
	// Owned where it stands and again where it lands, so the commit fixes up the blocks it takes in.
	ownedAt(scope, itemPath);
	// A list's later runs count on from it, whichever block list holds it.
	const carry = carryBelow(outerParent, outerAt);
	const [listAt, index] = liftItemOut(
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
	const movedTo = [...outerParentPath, listAt, index];
	ownedAt(scope, movedTo);
	return movedTo;
}

/** Where the item at `itemPath` nests: under the item above in its list, or, for a list's first
 *  item, under the last item of the run above (`runAt`); null where it has nowhere to go. */
type NestPlace = { parentPath: number[]; listAt: number; index: number } & (
	{ runAt: null } | { runAt: number; runLast: number }
);
type RunPlace = NestPlace & { runAt: number; runLast: number };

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
	const holder = outer?.children?.[item.parentItemIdx]?.children;
	const nested = holder?.[item.nestedIdxInParent];
	// An item lifts out of a list in another list's item, never out of a quote in that item.
	if (outer?.kind !== 'list' || !nested?.children?.[item.nestedItemIdx]) return null;
	const startsRun = liftStartsRun(holder!, item.nestedIdxInParent, item.nestedItemIdx);
	return { outerPath, item, startsRun };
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

const indentOp = (listPath: readonly number[], itemIndex: number): ItemMoveOp => ({
	kind: 'replaceBlock',
	detail: { action: 'indentItem', itemIndex },
	eventPath: docPathFrom(listPath)
});

const liftOp = (
	outerPath: readonly number[],
	parentItemIdx: number,
	nestedItemIdx: number
): ItemMoveOp => ({
	kind: 'replaceBlock',
	detail: { action: 'promoteNestedItem', parentItemIdx, nestedItemIdx },
	eventPath: docPathFrom(outerPath)
});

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
	return nested.leadingTrivia !== '' || blankBlocksAbove(parentChildren, nestedIdxInParent) > 0;
}

/** How many blank lines stand as blocks right above child `index` of an item, whose first child sits
 *  on the marker line and parts nothing even when it's blank. */
function blankBlocksAbove(itemChildren: readonly NodeView[], index: number): number {
	let at = index;
	while (at > 1 && isBlankParagraph(itemChildren[at - 1])) at--;
	return index - at;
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
	/** Puts `blocks` right after `outer` in its parent, the last a run the caller rebuilds; given only
	 *  where the lift starts one. */
	besideOuter?: (blocks: CstNode[]) => void;
}

/** The moves of a lift, made on `writes`: the item at `at` follows its parent item,
 *  holding everything after it. Returns its list's index beside `outer` and its index there. */
export function liftItemOut(
	at: NestedItemAt,
	writes: LiftWrites,
	grammar: GrammarView
): [number, number] {
	const { parentItemIdx, nestedIdxInParent, nestedItemIdx } = at;
	const { outer, outerPlace, nested, parent, sharing, rebuild } = writes;
	const startsRun = !!writes.besideOuter;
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
	joinItemToList(item, outer, parentItemIdx + 1, grammar);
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
	const held = parent.children!.length;
	const blanks = blankBlocksAbove(parent.children!, held);
	const gap = parent.children!.slice(held - blanks);
	spliceChildren(parent, held - blanks, blanks, []);
	const tail = outer.children!.slice(promotedAt);
	spliceChildren(outer, promotedAt, tail.length, []);
	const run = buildListShell(metadataOf(outer, 'list').ordered, tail);
	run.leadingTrivia = trivia;
	sharing.stamp(run);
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
