/**
 * Split, merge and delete, the operations that re-divide a body's blocks around a caret. They
 * mutate and report; the commit recomputes the separators around them.
 */

import { assertInvariant, devChecksOn, devWarn } from '@voithos-labs/aragonite/dev-checks';
import type { CstNode } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { isBlankParagraph, readBlocks } from '../core/parser';
import { unfinishedReadings, type GrammarView } from '../schema/block-openers';
import { rebalanceLiveSplit, type SplitStores } from '../core/inline/live-edit/live-split';
import type { StoredAs } from '../schema/stored-as';
import type { Reading } from '../schema/reading';
import {
	displayLength,
	isBlankText,
	lineEndingAt,
	snapToScalarBoundary,
	terminateLine,
	trailingLineEnding,
	type LineEnding
} from '../core/lines';
import { recordSettlePass } from '../perf/instruments';
import { assignChildIdsDeep } from '../block-id';
import { findMergeTarget } from '../schema/merge-rules';
import { rebuildAncestryRaw } from '../schema/container-raw';
import {
	getBlockKindDescriptor,
	tryGetBlockKindDescriptor,
	type BlockKindDescriptor
} from '../schema/block-kind-descriptor';
import type { SharingState } from './sharing';
import { ensureUnsharedPath } from './unshare';
import { replacePreservingFirst, type StructuralChange } from './structural-change';
import { checkSingleNodeSink } from '../invariants/single-node-sink';
import { checkSplitKeepsHeadingText } from '../invariants/split-keeps-heading-text';
import {
	NEXT_PROSE_LINE,
	asBody,
	normalizeBodyWrite,
	parentLineEnding,
	type BodyParentArg
} from './node-primitives';
import { ensureEditableContainers } from '../schema/opened-reading';
import { retireChildSpans } from './separator-writes';
import { holdOrderedNumbering } from './list/ordered-markers';
import { mergeJoinsAt, type TrackedPosition } from './fix-up/apply';
import { cutKeepingStructure, movedHeadingLanding } from './structural-suffix';
import { leafAtRawOffset, rawOffsetOfLeaf } from './container-offsets';
import { CURSOR_END, CURSOR_EXACT_START, CURSOR_START } from '../block-component';
import {
	adoptReparsedFields,
	closeWrittenOpeners,
	legalizeWrite,
	probeLineOpensAsProse
} from './content-write';
import { writeKeepingTaskMarker } from './list/reconcile-task';
import { fragmentReaderAt, type FragmentReader } from './list/task-paragraph';
import { storedAsIn } from './stored-as';
import { joinLeaves, wrapRulesOf } from './leaf-range';

// ── Split ──

/** What a split reports: the structural splice, plus where the second half's head ended up,
 *  past `blockIndex + 1` when the first half reparsed to several blocks. */
export interface SplitResult {
	change: StructuralChange;
	secondHalfIndex: number;
	/** Where the caret lands in the second half: inside a construct the split reopened there, at a
	 *  moved heading's text start where it stood, else at the start (outside every construct). */
	landingOffset: number;
}

/**
 * A write target that holds one block must receive exactly one; checking at the write means a
 * new write target inherits the check (G1.35).
 */
export function assertSingleNodeSink(sink: string, installed: readonly CstNode[]): void {
	assertInvariant('single-node-sink', () => checkSingleNodeSink(sink, installed.length));
}

/**
 * Split the node at `blockIndex` at `offset`; the first half keeps the ID and any setext underline.
 * A caller moving the second half elsewhere passes `secondHalfAt`, where it will be stored.
 */
export function splitNode(
	parent: BodyParentArg,
	blockIndex: number,
	offset: number,
	sharing: SharingState,
	reading: Reading,
	secondHalfAt?: StoredAs
): SplitResult {
	const { grammar } = reading;
	const noop: SplitResult = {
		change: { op: 'noop' },
		secondHalfIndex: blockIndex + 1,
		landingOffset: CURSOR_START
	};
	if (blockIndex < 0 || blockIndex >= parent.children.length) return noop;

	const node = parent.children[blockIndex];
	const descriptor = getBlockKindDescriptor(node.kind);
	const holder = {
		children: parent.children,
		owner: ownerAt(parent, [blockIndex]),
		lineEnding: parentLineEnding(parent)
	};
	const stores: SplitStores = {
		first: storedAsIn(holder, blockIndex, reading),
		second: secondHalfAt ?? storedAsIn(holder, blockIndex + 1, reading, node.kind)
	};

	// A context-dependent kind (a table cell, a container's title child) has no standalone
	// recognizer, so the reparse would destroy both halves.
	if (descriptor.contextDependentKind) return noop;

	const lineEnding = trailingLineEnding(node.raw, parentLineEnding(parent));
	const { firstRaw, secondRaw, reopened } = splitHalves(
		node,
		offset,
		holder.owner,
		holder.lineEnding,
		stores
	);

	const separator = splitSeparator(
		firstRaw,
		secondRaw,
		lineEnding,
		parent.children[blockIndex + 1],
		grammar
	);
	const first = reparseAsNodes(firstRaw, node.leadingTrivia, stores.first.readWritten, lineEnding);
	// The blank line the parse split off the first half stands between the halves, so it is the
	// second half's separator; `separator` is empty when the bytes already end in a blank line.
	const second = reparseAsNodes(
		secondRaw,
		first.suffix + separator,
		stores.second.readWritten,
		lineEnding
	);
	// Legal, since the result carries the caret index, but rare enough to keep visible. A cut inside
	// a title leaves the lines the title had taken every time, so that one is no news.
	if (devChecksOn && first.nodes.length > 1 && !waitsOnLinesBelow(first.nodes[0].raw, grammar)) {
		devWarn('tree-ops', `splitNode: the first half parsed to ${first.nodes.length} blocks`);
	}

	const halves = [...first.nodes, ...second.nodes];
	// The blank line split off the second half has no follower inside the splice, so it stays
	// in raw.
	halves[halves.length - 1].raw += second.suffix;
	const nodes = closeWrittenOpeners(holder, blockIndex, node.raw, halves, grammar);
	const splitTail = blockIndex === parent.children.length - 1;
	parent.children.splice(blockIndex, 1, ...nodes);
	// Asked here, not at the commit, which loses sight of this join once a list item's split moves the
	// second half into a new item; at the tail the trailing blank line is the commit's.
	const seamLeft = blockIndex + nodes.length - 1;
	if (!splitTail) recordSettlePass();
	const merged = splitTail
		? { op: 'noop' as const }
		: mergeJoinsAt(asBody(parent), seamLeft + 1, 0, grammar, sharing);
	const eaten = merged.op === 'replace' ? merged.count - merged.newCount : 0;
	return {
		change: replacePreservingFirst(blockIndex, 1 + eaten, nodes.length),
		secondHalfIndex: blockIndex + first.nodes.length,
		landingOffset: reopened
			? CURSOR_EXACT_START
			: (movedHeadingLanding(node, offset) ?? CURSOR_START)
	};
}

/** A split's halves of `node` cut at `offset`, and `at`, where in the text the cut stood: structure
 *  past the text stays with the first, and a run the cut tears reopens where delimiters hide. */
export function splitHalves(
	node: NodeView,
	offset: number,
	owner: NodeView | undefined,
	bodyEnding: LineEnding,
	stores: SplitStores
): { firstRaw: string; secondRaw: string; reopened: boolean; at: number } {
	const lineEnding = trailingLineEnding(node.raw, bodyEnding);
	const cut = cutPastLineEnding(getBlockKindDescriptor(node.kind), node, offset);
	const { reading } = stores.first;
	const moved = wrapRulesOf(node, reading)?.cut(node, Math.min(offset, cut), cut, reading);
	if (moved) {
		const leaf = { ...node, raw: moved.raw };
		const halves = splitHalves(leaf, moved.offset, owner, bodyEnding, stores);
		return { ...halves, reopened: true, at: offset };
	}
	const taken = cutKeepingStructure(node, cut, reading);
	// A cut moved past a line ending still stands at the caller's offset in the text.
	const at = taken.at === cut ? offset : taken.at;
	// Both halves are escaped: either can collide with the container's syntax alone (a stranded
	// `</details>`, or a first half that is a bare closer once its trailing text is cut away).
	const written = (half: string) =>
		terminateLine(normalizeBodyWrite(owner, half, bodyEnding), lineEnding);
	const literal = {
		firstRaw: written(taken.head),
		secondRaw: written(taken.rest),
		reopened: false
	};
	const halves = rebalancedHalves(node, at, literal, lineEnding, stores);
	assertInvariant('split-keeps-heading-text', () =>
		checkSplitKeepsHeadingText(node, stores.first.readWritten(halves.firstRaw).children)
	);
	return { ...halves, at };
}

/** `literal` with a format run the cut goes through closed and reopened, where delimiters hide. */
function rebalancedHalves(
	node: NodeView,
	at: number,
	literal: { firstRaw: string; secondRaw: string; reopened: boolean },
	lineEnding: LineEnding,
	stores: SplitStores
): { firstRaw: string; secondRaw: string; reopened: boolean } {
	// Only a block that hides its delimiters rebalances, since a literal half would show runs the
	// user never saw; the rebalancer declines when its bytes do not parse back.
	if (!stores.first.reading.hidesDelimitersAtCaret()) return literal;
	const rebalanced = rebalanceLiveSplit(node, at, literal.firstRaw, literal.secondRaw, stores);
	if (!rebalanced) return literal;
	// The rewrite verifies each half on its own, where a missing final line ending is legal; side
	// by side the halves would share a line and rejoin on reload.
	return {
		firstRaw: terminateLine(rebalanced.firstRaw, lineEnding),
		secondRaw: terminateLine(rebalanced.secondRaw, lineEnding),
		reopened: true
	};
}

/**
 * A line ending at the cut ends the first half rather than opening the second, which would
 * create a blank line nobody typed; a CRLF counts as one boundary.
 */
function cutPastLineEnding(
	descriptor: BlockKindDescriptor,
	node: NodeView,
	offset: number
): number {
	const raw = node.raw;
	// A surrogate pair is one boundary too: a cut through it leaves each half in a block of its
	// own, where nothing can put them back.
	const at = snapToScalarBoundary(raw, offset);
	const ending = lineEndingAt(raw, at);
	if (ending === '') return at;
	const contentEnd = descriptor.getContentRange?.(node).end;
	return contentEnd === undefined ? at + ending.length : Math.min(at + ending.length, contentEnd);
}

/**
 * The separator for a newly created blank block: a blank line is a block only past its run's
 * first line, so it separates from a non-blank predecessor unless a run is already open below.
 */
function blankBlockTrivia(
	predecessorIsBlank: boolean,
	successor: CstNode | undefined,
	lineEnding: string
): string {
	if (predecessorIsBlank) return '';
	const runOpenBelow =
		successor !== undefined && (successor.leadingTrivia !== '' || isBlankParagraph(successor));
	return runOpenBelow ? '' : lineEnding;
}

/**
 * The second half's separator: a blank half follows {@link blankBlockTrivia}; a prose half takes
 * a separator exactly when lazy continuation would join the halves back together.
 */
function splitSeparator(
	firstRaw: string,
	secondRaw: string,
	lineEnding: string,
	successor: CstNode | undefined,
	grammar: GrammarView
): string {
	if (isBlankText(secondRaw)) {
		const trivia = blankBlockTrivia(isBlankText(firstRaw), successor, lineEnding);
		// A body that swallows blank lines (an unclosed fence) takes the separator inside
		// itself and gains nothing, so ask the bytes rather than assume.
		const becomesBlock = blankHalfBecomesBlock(firstRaw, secondRaw, lineEnding, grammar);
		return trivia !== '' && becomesBlock ? trivia : '';
	}
	return separatorSplitsOffNextLine(firstRaw, secondRaw, lineEnding, grammar) ? lineEnding : '';
}

function blankHalfBecomesBlock(
	firstRaw: string,
	secondRaw: string,
	lineEnding: string,
	grammar: GrammarView
): boolean {
	return (
		readBlocks(firstRaw + lineEnding + secondRaw, { grammar, scope: 'fragment' }).children.length >
		readBlocks(firstRaw + secondRaw, { grammar, scope: 'fragment' }).children.length
	);
}

/**
 * Whether a blank line after `raw` would split off a second block, asked of the bytes rather than
 * a kind list so the separator never lands inside a body that swallows blank lines.
 */
function separatorSplitsOffNextLine(
	raw: string,
	secondRaw: string,
	lineEnding: string,
	grammar: GrammarView
): boolean {
	if (devChecksOn && !probeLineOpensAsProse(grammar)) {
		devWarn(
			'tree-ops',
			`a registered opener claims ${JSON.stringify(NEXT_PROSE_LINE)}, so the split-separator probe no longer stands in for prose`
		);
	}
	// Both lines that will ever sit under `raw`: the second half's actual head (a promoted table
	// absorbs a pipe-bearing one), and the prose stand-in for whatever a later edit puts there.
	const probes = [secondRaw.slice(0, secondRaw.indexOf('\n') + 1), NEXT_PROSE_LINE + lineEnding];
	// A first half left waiting reads on past the head line, as far as the second half runs.
	if (waitsOnLinesBelow(raw, grammar)) probes.push(secondRaw);
	return probes.some(
		(probe) =>
			contentBlockCount(raw + lineEnding + probe, grammar) > contentBlockCount(raw + probe, grammar)
	);
}

/** Whether a block of these bytes waits where no line closes it, as a definition does on a title
 *  that may run over the lines below. */
const waitsOnLinesBelow = (raw: string, grammar: GrammarView): boolean =>
	unfinishedReadings(grammar).some((reading) => reading.closer === null && reading.notFinal(raw));

/** Blank blocks don't count, or a blank line would split a block off every raw. */
function contentBlockCount(source: string, grammar: GrammarView): number {
	return readBlocks(source, { grammar, scope: 'fragment' }).children.filter(
		(node) => !isBlankParagraph(node)
	).length;
}

// ── Merge ──

/** What a join reports: the structural splice, plus where the two blocks met in the survivor's
 *  bytes, which the join cleanup moves when it drops a run on the first block's side. */
export interface MergeResult {
	change: StructuralChange;
	joinOffset: number;
}

/** Where the join landed: the block at `index` in the parent, and the leaf at `targetPath` below
 *  it (empty when that block is the leaf). */
export interface JoinLanding {
	index: number;
	targetPath: number[];
	joinOffset: number;
}

/** A join the commit still fixes up as a removal: the delete it reports, and where the join lands,
 *  read off the committed children since the fix-up can merge the survivor upward. */
export interface MergeIntoPrevResult {
	change: StructuralChange;
	landing(children: readonly NodeView[]): JoinLanding;
}

/** Join `absorbed`'s text onto the end of the leaf at `path`, leaving `absorbed` for the caller to
 *  remove; null, writing nothing, when the joined bytes read as several blocks. */
export function joinIntoLeaf(
	parent: BodyParentArg,
	path: readonly number[],
	absorbed: NodeView,
	reading: Reading,
	sharing: SharingState
): { joinOffset: number } | null {
	const slot = path[path.length - 1];
	// The decision is read off the live tree before any copy-on-write: copying the ancestors is
	// a write, and a refused join must leave the pair exactly as it stands.
	const holder = {
		children: withoutAbsorbed(holderChildrenAt(parent.children, path), slot, absorbed),
		owner: ownerAt(parent, path),
		lineEnding: parentLineEnding(parent)
	};
	const target = holder.children[slot];
	const { raw, seam } = joinLeaves(
		{ node: target, offset: displayLength(target.raw) },
		{ node: absorbed, offset: 0 },
		'',
		storedAsIn(holder, slot, reading),
		holder.lineEnding
	);
	const legal = legalizeWrite(holder, slot, raw, 'literal', reading.grammar);
	const merged = mergedLeafFor(
		target,
		legal.text,
		fragmentReaderAt(holder.owner, slot, reading.grammar)
	);
	if (!merged) return null;

	// The join writes the leaf's raw plus every ancestor's rebuilt raw, so copy the whole
	// ancestor chain first and resolve through the owned copies (`unshare.ts` header).
	ensureUnsharedPath(parent, [...path], sharing);
	const children = holderChildrenAt(parent.children, path);
	// The task state is reconciled before the ancestors' rebuild writes the list item's marker.
	writeKeepingTaskMarker(ownerAt(parent, path), children, slot, sharing, () =>
		installMergedLeaf(children, slot, merged, sharing, holder.lineEnding)
	);
	if (path.length > 1) rebuildAncestryRaw(parent.children[path[0]], path.slice(1), reading.grammar);
	return { joinOffset: legal.storedOffset(seam) };
}

/** The leaf's siblings as they stand once the join lands, without the block it absorbs. */
function withoutAbsorbed(children: CstNode[], slot: number, absorbed: NodeView): CstNode[] {
	if (children[slot + 1] !== absorbed) return children;
	return children.filter((_, i) => i !== slot + 1);
}

/** Merge `curr` into `prev`'s deepest prose leaf, which keeps its component and IME state; null
 *  when no leaf can take it. `tracked`, the commit's caret position, is set to the join. */
export function mergeIntoPrevDeepLeaf(
	parent: BodyParentArg,
	blockIndex: number,
	sharing: SharingState,
	reading: Reading,
	tracked: TrackedPosition
): MergeIntoPrevResult | null {
	if (blockIndex <= 0 || blockIndex >= parent.children.length) return null;

	const mergeTarget = findMergeTarget(parent.children[blockIndex - 1]);
	if (!mergeTarget) return null;

	const leafPath = [blockIndex - 1, ...mergeTarget.path];
	const curr = parent.children[blockIndex];
	const merged = joinIntoLeaf(parent, leafPath, curr, reading, sharing);
	if (!merged) return null;

	const { joinOffset } = merged;
	const joined: JoinLanding = { index: blockIndex - 1, targetPath: mergeTarget.path, joinOffset };
	const at = rawOffsetOfLeaf(parent.children[blockIndex - 1], mergeTarget.path, joinOffset);
	if (at !== null) Object.assign(tracked, { index: blockIndex - 1, offset: at });
	return {
		change: deleteNode(parent, blockIndex, sharing, reading.grammar),
		landing: (children) =>
			landingAfterFixUp(children, joined, at, at === null ? undefined : tracked)
	};
}

/** Where the join sits once the fix-up has run: where it was, unless a merge of neighbours moved
 *  its bytes, and then the leaf now holding them. */
function landingAfterFixUp(
	children: readonly NodeView[],
	joined: JoinLanding,
	at: number | null,
	tracked: TrackedPosition | undefined
): JoinLanding {
	if (!tracked || (tracked.index === joined.index && tracked.offset === at)) return joined;
	const leaf = leafAtRawOffset(children[tracked.index], tracked.offset);
	return leaf
		? { index: tracked.index, targetPath: leaf.path, joinOffset: leaf.offset }
		: { index: tracked.index, targetPath: [], joinOffset: CURSOR_END };
}

/** The container holding `path`'s last index: the parent's own owner for a one-step path. */
function ownerAt(parent: BodyParentArg, path: readonly number[]): CstNode | undefined {
	if (path.length === 1) return 'owner' in parent ? parent.owner : undefined;
	let owner = parent.children[path[0]];
	for (const index of path.slice(1, -1)) owner = owner.children![index];
	return owner;
}

/** The children array holding `path`'s last index, walked from `children`. */
function holderChildrenAt(children: CstNode[], path: readonly number[]): CstNode[] {
	let holder = children;
	for (const index of path.slice(0, -1)) holder = holder[index].children!;
	return holder;
}

/** What the leaf write installs: the legal bytes plus their reparse, passed whole so the install
 *  can check it received one block. */
interface MergedLeaf {
	written: string;
	blocks: readonly CstNode[];
}

/** The join's decision: the legal bytes' fragment reparse, or null when they read as several
 *  blocks, since the leaf holds one. */
function mergedLeafFor(target: CstNode, written: string, read: FragmentReader): MergedLeaf | null {
	// A context-dependent kind has no standalone recognizer, so its bytes are never read back
	// as blocks and the write keeps the kind.
	if (tryGetBlockKindDescriptor(target.kind)?.contextDependentKind) {
		return { written, blocks: [] };
	}
	const blocks = read(written).children;
	return blocks.length > 1 ? null : { written, blocks };
}

/** {@link mergedLeafFor}'s write, over the copied ancestor chain the decision was taken before. */
function installMergedLeaf(
	holderChildren: CstNode[],
	slot: number,
	merged: MergedLeaf,
	sharing: SharingState,
	ending: LineEnding
): void {
	const target = holderChildren[slot];
	const { written, blocks } = merged;
	assertSingleNodeSink('mergedLeafFor', blocks);
	const parsed = blocks[0];
	if (parsed && parsed.kind !== target.kind) {
		// The written bytes win over the reparse's split-off blank line: a one-block write target
		// keeps every byte.
		parsed.raw = written;
		parsed.leadingTrivia = target.leadingTrivia;
		ensureEditableContainers(parsed, ending);
		sharing.stamp(parsed);
		assignChildIdsDeep(parsed);
		holderChildren[slot] = parsed;
		return;
	}
	target.raw = written;
	if (!parsed) return;
	adoptReparsedFields(target, parsed);
}

/**
 * Merge the node at `blockIndex` with its successor through {@link joinIntoLeaf}, then remove the
 * successor. The merged block keeps the current block's ID. Noop at the tail or on a refused join.
 */
export function mergeWithNext(
	parent: BodyParentArg,
	blockIndex: number,
	reading: Reading,
	sharing: SharingState
): MergeResult {
	if (blockIndex < 0 || blockIndex >= parent.children.length - 1) {
		return { change: { op: 'noop' }, joinOffset: 0 };
	}

	const next = parent.children[blockIndex + 1];
	const merged = joinIntoLeaf(parent, [blockIndex], next, reading, sharing);
	if (!merged) return { change: { op: 'noop' }, joinOffset: 0 };
	parent.children.splice(blockIndex + 1, 1);
	return { change: replacePreservingFirst(blockIndex, 2, 1), joinOffset: merged.joinOffset };
}

// ── Reparse helper (private) ──

/**
 * Reparse a half's bytes as the blocks they hold, plus the trailing blank line the fragment
 * parse splits off into `doc.suffix`: every caller must put it somewhere, or the bytes are lost.
 */
function reparseAsNodes(
	raw: string,
	leadingTrivia: string,
	read: FragmentReader,
	ending: LineEnding
): { nodes: CstNode[]; suffix: string } {
	const doc = read(raw);
	if (doc.children.length === 0) {
		return { nodes: [{ kind: 'paragraph', leadingTrivia, raw }], suffix: doc.suffix };
	}
	doc.children[0].leadingTrivia = leadingTrivia;
	for (const node of doc.children) ensureEditableContainers(node, ending);
	return { nodes: doc.children, suffix: doc.suffix };
}

// ── Delete ──────────────────────────────────────────────────────────────────

/** Remove the node at `blockIndex`, an ordered list's numbers kept consecutive; the fix-up that
 *  leaves its successor separated once is the commit's. A whole document reads as its own body. */
export function deleteNode(
	parent: BodyParentArg,
	blockIndex: number,
	sharing: SharingState,
	grammar: GrammarView
): StructuralChange {
	const body = asBody(parent);
	if (blockIndex < 0 || blockIndex >= body.children.length) return { op: 'noop' };
	retireChildSpans(body);
	const renumber = body.owner ? holdOrderedNumbering(body.owner) : undefined;
	body.children.splice(blockIndex, 1);
	renumber?.(sharing, grammar);
	return { op: 'delete', at: blockIndex, count: 1 };
}
