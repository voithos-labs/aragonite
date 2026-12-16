/**
 * An indent key over a live range: each block it covers does what its kind registered for the
 * command its keymap binds the key to (a list item nests or lifts, code lines shift), and a kind
 * with no such form is left as it is. A press is one commit (one undo entry, one `edit`), and the
 * range stays over the same text, so the key repeats.
 */

import { parkRangeCaret } from '../native-bridge';
import type { CstNode, Document } from '../../core/nodes';
import type { NodeParentView, NodeView } from '../../core/node-views';
import { documentLineEnding, ownTrailingLineEnding } from '../../core/lines';
import type { CrossBlockDispatchContext } from './dispatch';
import { deleteSnapshot, type SelectionPoint } from '../primitives';
import { comparePaths } from '../path-math';
import {
	coverRange,
	forEachCoveredLeaf,
	rangeCoverage,
	type RangeCoverage
} from '../range-coverage';
import { blockNodeAt, isBlockNode } from '../../tree-operations/node-primitives';
import { firstRun } from '../../tree-operations/list/list-runs';
import {
	documentTarget,
	itemMoveOp,
	liftItemBelow,
	moveTarget,
	nestItemBelow,
	type MoveScope
} from '../../tree-operations/list/item-moves';
import { getStateForNode } from '../../block-lists/state-registry';
import { legalizeWrite } from '../../tree-operations/content-write';
import type { GrammarView } from '../../schema/block-openers';
import { docPathFrom } from '../../core/coordinate-spaces';
import type { ScopedOpDescriptor } from '../../schema/operations';
import { commandForKey } from '../../schema/commands';
import type { ChordKeys } from '../../schema/keybindings';
import type { CommandDispatchContext } from '../../schema/block-commands';
import {
	rangeIndentForm,
	type RangeIndentForm,
	type RangeLineShift
} from '../../schema/range-indent-forms';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { checkIndentKeepsText, leafText } from '../../invariants/range-indent-keeps-text';

export type RangeIndentContext = Pick<
	CrossBlockDispatchContext,
	| 'selection'
	| 'getDoc'
	| 'controller'
	| 'reading'
	| 'caretLanding'
	| 'caretWriter'
	| 'getBlockElByPath'
	| 'heldRangeInput'
	| 'caretMemory'
	| 'commands'
>;

// ── Public API ─────────────────────────────────────────────────────────────

export async function indentRange(ctx: RangeIndentContext, e: ChordKeys): Promise<void> {
	const { anchor, focus, start } = ctx.selection;
	if (!ctx.selection.ownsRange || !anchor || !focus || !start) return;
	if (!ctx.controller.admitsGesture('rangeIndent')) return;
	ctx.caretMemory.forget();
	ctx.selection.resetSelectAllCount();

	const doc = ctx.getDoc();
	const coverage = rangeCoverage(doc, coverRange(doc, anchor, focus));
	const plan = planIndent(doc, coverage, indentFormsFor(e, ctx.commands));
	if (plan.items.length === 0 && plan.lines.length === 0) return;

	const scan = scanOf(doc, coverage.range.start.path[0], coverage.range.end.path[0]);
	const op = pressOp(ctx, plan);
	if (!op) return;
	const before = devChecksOn ? leafText(doc, topsOf(doc, scan)) : null;
	const unit = ctx.selection.wholeUnitPath;
	let ends: Ends = { anchor, focus };
	let wrote = false;
	const commits = {
		commitMultiScope: ctx.controller.commitMultiScope.bind(ctx.controller),
		getDocScope: () => ctx.controller.getDocScope(),
		resolveState: getStateForNode
	};
	// A line shift writes its own top-level block, so only items alone can stay in one list.
	const target = plan.lines.length > 0 ? documentTarget(commits) : moveTarget(commits, plan.items);
	// Seeded with the range, so one Ctrl+Z puts it back as it stood.
	await ctx.controller.undoStep(deleteSnapshot(start.path, start.offset), async () => {
		wrote = await ctx.controller.commitMultiScope({
			scopes: [target.scope],
			snapshot: deleteSnapshot(start.path, start.offset),
			mutate: ([view]) => [
				target.write(view, (scope) => {
					ends = writePress(scope, plan, ends, scan, ctx.reading.grammar);
				})
			],
			op
		});
	});
	if (before) {
		assertInvariant('range-indent-keeps-text', () =>
			checkIndentKeepsText(before, leafText(ctx.getDoc(), topsOf(ctx.getDoc(), scan)))
		);
	}
	if (wrote) await restoreRange(ctx, ends, unit);
}

// ── The plan ───────────────────────────────────────────────────────────────

/** What a key means at a block over a range: its kind's form for the command the key names there. */
export type IndentFormOf = (node: CstNode) => RangeIndentForm | null;

/** {@link IndentFormOf} for one keypress, read once per kind. */
export function indentFormsFor(
	e: ChordKeys,
	commands: Pick<CommandDispatchContext, 'keybindingOverrides' | 'activation'>
): IndentFormOf {
	const byKind = new Map<string, RangeIndentForm | null>();
	return (node) => {
		if (!byKind.has(node.kind)) {
			const command = commandForKey(e, node.kind, commands);
			byKind.set(node.kind, rangeIndentForm(node.kind, command));
		}
		return byKind.get(node.kind) ?? null;
	};
}

interface ItemShift {
	path: number[];
	move: 'nest' | 'lift';
}

interface LineShift {
	path: number[];
	from: number;
	to: number;
	shift: RangeLineShift;
}

interface IndentPlan {
	/** Every item the range reaches into, in document order. */
	items: ItemShift[];
	lines: LineShift[];
}

function planIndent(doc: Document, coverage: RangeCoverage, formOf: IndentFormOf): IndentPlan {
	const plan: IndentPlan = { items: [], lines: [] };
	const seen = new Set<string>();
	forEachCoveredLeaf(doc, coverage, (path, from, to) => {
		const target = indentTargetAt(doc, path, formOf);
		if (!target) return false;
		if ('lines' in target.form) {
			plan.lines.push({ path, from, to, shift: target.form.lines });
			return false;
		}
		const key = target.path.join(',');
		if (!seen.has(key)) plan.items.push({ path: target.path, move: target.form.item });
		seen.add(key);
		return false;
	});
	plan.items.sort((a, b) => comparePaths(a.path, b.path));
	return plan;
}

/** What the key does for the leaf at `path`: a lines form shifts the leaf's own lines, an item form
 *  on the nearest block holding it moves that item; null when neither applies. */
function indentTargetAt(
	doc: Document,
	path: number[],
	formOf: IndentFormOf
): { path: number[]; form: RangeIndentForm } | null {
	const leaf = blockNodeAt(doc, path);
	const own = leaf ? formOf(leaf) : null;
	if (own && 'lines' in own) return { path, form: own };
	for (let depth = path.length - 1; depth > 0; depth--) {
		const holder = blockNodeAt(doc, path.slice(0, depth));
		const form = holder ? formOf(holder) : null;
		if (form && 'item' in form) return { path: path.slice(0, depth), form };
	}
	return null;
}

/** Whether the key indents anything the range covers, read the way the plan above reads it. */
export function coversIndentBinding(
	doc: Document,
	coverage: RangeCoverage,
	formOf: IndentFormOf
): boolean {
	let found = false;
	forEachCoveredLeaf(doc, coverage, (path) => (found = bindsIndentAt(doc, path, formOf)));
	return found;
}

/** Whether the key indents the leaf at `path` or the item holding it. */
export function bindsIndentAt(doc: Document, path: number[], formOf: IndentFormOf): boolean {
	return indentTargetAt(doc, path, formOf) !== null;
}

// ── The writes ─────────────────────────────────────────────────────────────

/** Where the range's two ends sit, each tracked by the block it is in. */
interface Ends {
	anchor: SelectionPoint;
	focus: SelectionPoint;
}

/** The event a press reports: its first moved item's, marked `crossBlock` when it moves more, else
 *  its line shifts' as a write over the range; null when the press writes nothing. */
function pressOp(ctx: RangeIndentContext, plan: IndentPlan): ScopedOpDescriptor | null {
	const doc = ctx.getDoc();
	const written = plan.lines.flatMap((shift) => {
		const write = lineWrite(blockNodeAt(doc, shift.path), shift);
		return write ? [{ shift, write }] : [];
	});
	const movable = plan.items.filter((shift) => itemMoveOp(doc, shift.move, shift.path));
	// An item inside a moving item goes with it rather than moving on its own.
	const moved = movable.filter(
		({ path }) =>
			!movable.some((outer) => outer.path.length < path.length && within(outer.path, path))
	);
	const first = moved[0] && itemMoveOp(doc, moved[0].move, moved[0].path);
	if (first) {
		const more = moved.length > 1 || written.length > 0;
		return more ? { ...first, detail: { ...first.detail, crossBlock: true } } : first;
	}
	if (written.length === 0) return null;
	const { shift, write } = written[0];
	// The event names the first block's length once its write rule has run, as its own write does.
	const owner = blockNodeAt(doc, shift.path.slice(0, -1));
	const target = owner
		? { children: owner.children!, owner, lineEnding: documentLineEnding(doc) }
		: doc;
	const index = shift.path[shift.path.length - 1];
	const length = legalizeWrite(target, index, write.text, 'literal', ctx.reading.grammar).text
		.length;
	return {
		kind: 'updateContent',
		detail: written.length > 1 ? { length, crossBlock: true } : { length },
		eventPath: docPathFrom(shift.path)
	};
}

/** Nesting runs top down, so an item lands under the one above as it now stands; lifting runs
 *  outermost first, then bottom up, so lifted siblings keep their order. */
function moveOrder(items: ItemShift[]): ItemShift[] {
	if (items[0]?.move !== 'lift') return items;
	return [...items].sort((a, b) => a.path.length - b.path.length || comparePaths(b.path, a.path));
}

/** The text a line shift writes in the leaf at its path, its own line ending kept, and where the
 *  covered lines end up; null when no line changes. */
function lineWrite(node: NodeView | undefined | null, shift: LineShift) {
	if (!node) return null;
	const range = { start: shift.from, end: Math.min(shift.to, node.raw.length) };
	const result = shift.shift(node, range);
	return result && { text: result.text + ownTrailingLineEnding(node.raw), range, result };
}

/** The whole press, written through the commit's document scope: the item moves, then the line
 *  shifts, each in the leaf it planned on, wherever a move carried it. Returns the range's ends. */
function writePress(
	scope: MoveScope,
	plan: IndentPlan,
	ends: Ends,
	scan: TopScan,
	grammar: GrammarView
): Ends {
	const top = scope.body;
	// Read by identity before anything moves: a move carries leaves along unwritten.
	const endLeaves = {
		anchor: blockIn(top, ends.anchor.path),
		focus: blockIn(top, ends.focus.path)
	};
	const lines = plan.lines.flatMap((shift) => {
		const write = lineWrite(blockIn(top, shift.path), shift);
		return write ? [{ leaf: blockIn(top, shift.path), path: shift.path, write }] : [];
	});
	const paths = plan.items.length > 0 ? moveItems(scope, plan.items, scan, grammar) : null;
	const pathOf = (leaf: unknown, was: number[]) => paths?.get(leaf) ?? was;
	let anchor = { ...ends.anchor, path: pathOf(endLeaves.anchor, ends.anchor.path) };
	let focus = { ...ends.focus, path: pathOf(endLeaves.focus, ends.focus.path) };
	for (const { leaf, path, write } of lines) {
		scope.writeLeaf(pathOf(leaf, path), write.text);
		const moved = (point: SelectionPoint, at: unknown): SelectionPoint => {
			if (at !== leaf || point.cellCoordinate) return point;
			const lead = point.offset <= write.range.start;
			return { ...point, offset: lead ? write.result.selection.start : write.result.selection.end };
		};
		anchor = moved(anchor, endLeaves.anchor);
		focus = moved(focus, endLeaves.focus);
	}
	return { anchor, focus };
}

/** Each planned item's move, one at a time on the tree as the moves before it left it; an item a
 *  move already carried moves no further. Returns every node's path once they all moved. */
function moveItems(
	scope: MoveScope,
	items: ItemShift[],
	scan: TopScan,
	grammar: GrammarView
): Map<unknown, number[]> {
	const top = scope.body;
	// An item is found again by its first block, which a move carries along unwritten.
	const order = moveOrder(items).map((s) => ({ ...s, first: blockIn(top, s.path)?.children?.[0] }));
	const find = itemFinder(
		top,
		scan,
		order.map((s) => s.first)
	);
	const moved = new Set<unknown>();
	for (const shift of order) {
		const itemPath = shift.first && find.pathOf(shift.first);
		if (!itemPath || carriedBy(top, itemPath, moved)) continue;
		const ok =
			shift.move === 'nest'
				? nestItemBelow(scope, itemPath, grammar)
				: liftItemBelow(scope, itemPath, grammar);
		if (ok) {
			moved.add(shift.first);
			find.moved(itemPath, shift.move);
		}
	}
	return pathsOf(top, scan);
}

/** Finds a planned item by its first block without walking the scan per move: a nest takes its
 *  item out of its list, so the later items there stand one place up; any other move reads again. */
function itemFinder(top: NodeParentView, scan: TopScan, firsts: readonly unknown[]) {
	let known = new Map<unknown, number[]>();
	// Items nested out of each list since the paths were read, keyed by the list's path then.
	const taken = new Map<string, number>();
	const read = () => {
		const paths = pathsOf(top, scan);
		known = new Map(firsts.map((first) => [first, paths.get(first)?.slice(0, -1) ?? []]));
		taken.clear();
	};
	const holds = (path: number[], first: unknown) =>
		path.length > 0 && blockIn(top, path)?.children?.[0] === first;
	const guess = (path: number[]) => {
		const shift = taken.get(path.slice(0, -1).join(',')) ?? 0;
		return [...path.slice(0, -1), path[path.length - 1] - shift];
	};
	read();
	return {
		pathOf(first: unknown): number[] | null {
			const at = guess(known.get(first) ?? []);
			if (holds(at, first)) return at;
			read();
			const now = known.get(first) ?? [];
			return holds(now, first) ? now : null;
		},
		moved(itemPath: number[], move: ItemShift['move']) {
			if (move !== 'nest') return;
			const list = itemPath.slice(0, -1).join(',');
			taken.set(list, (taken.get(list) ?? 0) + 1);
		}
	};
}

/** Whether an item holding `itemPath` already moved this press, taking this one with it. */
function carriedBy(top: NodeParentView, itemPath: number[], moved: Set<unknown>): boolean {
	for (let depth = itemPath.length - 1; depth > 0; depth--) {
		const first = blockIn(top, itemPath.slice(0, depth))?.children?.[0];
		if (first && moved.has(first)) return true;
	}
	return false;
}

/** The block at `path` below `top`, the commit's working list or the document. */
function blockIn(top: NodeParentView, path: readonly number[]): NodeView | undefined {
	let node: NodeView | undefined;
	let list: readonly NodeView[] | undefined = top.children;
	for (const i of path) {
		node = list?.[i];
		list = node?.children;
	}
	return node;
}

/** The top-level blocks a press reads: from the first run of the range's loose list, where a nested
 *  item can land, to its last block, counted from the end since a nest can take a run away. */
interface TopScan {
	first: number;
	fromEnd: number;
}

function scanOf(doc: Document, start: number, end: number): TopScan {
	return { first: firstRun(doc.children, start), fromEnd: doc.children.length - 1 - end };
}

const topsOf = (doc: NodeParentView, scan: TopScan): readonly [number, number] => [
	scan.first,
	doc.children.length - 1 - scan.fromEnd
];

/** Every node under the scan's top-level blocks, by identity. */
function pathsOf(doc: NodeParentView, scan: TopScan): Map<unknown, number[]> {
	const paths = new Map<unknown, number[]>();
	const walk = (node: NodeView, path: number[]) => {
		paths.set(node, path);
		node.children?.forEach((child, i) => walk(child, [...path, i]));
	};
	const tops = topsOf(doc, scan);
	for (let i = tops[0]; i <= tops[1]; i++) {
		const top = doc.children[i];
		if (top && isBlockNode(top)) walk(top, [i]);
	}
	return paths;
}

/** A range held whole as one unit is put back whole, since a same-path pair is no range. */
async function restoreRange(
	ctx: RangeIndentContext,
	ends: Ends,
	unit: number[] | null
): Promise<void> {
	if (unit && comparePaths(ends.anchor.path, ends.focus.path) === 0) {
		const path = ends.anchor.path;
		ctx.selection.enterCrossBlock({ path, wholeBlock: true }, { path, wholeBlock: true });
		parkRangeCaret(ctx.selection, (point) => ctx.selection.cellLandingFor(point), ctx);
		return;
	}
	await ctx.caretLanding.restore({ anchor: ends.anchor, focus: ends.focus });
}

const within = (outer: readonly number[], path: readonly number[]) =>
	outer.every((index, depth) => path[depth] === index);
