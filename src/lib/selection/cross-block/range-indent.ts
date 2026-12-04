/**
 * An indent key over a live range: each block it covers does what its kind registered for the
 * command its keymap binds the key to (a list item nests or lifts, code lines shift), and a kind
 * with no such form is left as it is. One undo entry per press, and the range stays over the same
 * text, so the key repeats.
 */

import { parkRangeCaret } from '../native-bridge';
import type { CstNode, Document } from '../../core/nodes';
import { ownTrailingLineEnding } from '../../core/lines';
import type { CrossBlockDispatchContext } from './dispatch';
import { deleteSnapshot, type SelectionPoint } from '../primitives';
import { comparePaths } from '../path-math';
import {
	coverRange,
	forEachCoveredLeaf,
	rangeCoverage,
	type RangeCoverage
} from '../range-coverage';
import { blockNodeAt, isBlockNode, nodeAt } from '../../tree-operations/node-primitives';
import { containerScopeState } from '../../tree-operations/paste/parent-scope';
import { firstRun } from '../../tree-operations/list/list-runs';
import {
	nestListItem,
	liftNestedItem,
	type ItemMoveCommits
} from '../../tree-operations/list/item-moves';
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
	| 'pasteCoordinator'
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
	const before = devChecksOn ? leafText(doc, topsOf(doc, scan)) : null;
	const unit = ctx.selection.wholeUnitPath;
	let shifted: Shifted = { ends: { anchor, focus }, wrote: false };
	// Seeded with the range, so one Ctrl+Z puts it back as it stood.
	await ctx.controller.undoStep(deleteSnapshot(start.path, start.offset), async () => {
		// The range is put back once, at the end, so no move's own caret is put down.
		await ctx.controller.holdLandings(async () => {
			const lines = await shiftLines(ctx, plan.lines, shifted.ends);
			const items = await moveItems(ctx, plan.items, lines.ends, scan);
			shifted = { ends: items.ends, wrote: lines.wrote || items.wrote };
		});
	});
	if (before) {
		assertInvariant('range-indent-keeps-text', () =>
			checkIndentKeepsText(before, leafText(ctx.getDoc(), topsOf(ctx.getDoc(), scan)))
		);
	}
	if (shifted.wrote) await restoreRange(ctx, shifted.ends, unit);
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

interface Shifted {
	ends: Ends;
	wrote: boolean;
}

/** Line shifts first: their paths hold until an item moves, and a shifted line moves an end inside
 *  it by what was written before it. */
async function shiftLines(
	ctx: RangeIndentContext,
	shifts: LineShift[],
	ends: Ends
): Promise<Shifted> {
	let { anchor, focus } = ends;
	let wrote = false;
	for (const shift of shifts) {
		const node = blockNodeAt(ctx.getDoc(), shift.path);
		if (!node) continue;
		const range = { start: shift.from, end: Math.min(shift.to, node.raw.length) };
		const result = shift.shift(node, range);
		if (!result) continue;
		const written = await ctx.pasteCoordinator.commitLeafText(
			shift.path,
			result.text + ownTrailingLineEnding(node.raw),
			{ caret: result.selection.start, snapshotOffset: shift.from, landing: () => null }
		);
		if (!written.wrote) continue;
		wrote = true;
		const moved = (point: SelectionPoint): SelectionPoint => {
			if (comparePaths(point.path, shift.path) !== 0 || point.cellCoordinate) return point;
			const lead = point.offset <= range.start;
			return { ...point, offset: lead ? result.selection.start : result.selection.end };
		};
		anchor = moved(anchor);
		focus = moved(focus);
	}
	return { ends: { anchor, focus }, wrote };
}

/** Nesting runs top down, so an item lands under the one above as it now stands; lifting runs
 *  outermost first, then bottom up, so lifted siblings keep their order; a carried item moves once. */
async function moveItems(
	ctx: RangeIndentContext,
	shifts: ItemShift[],
	ends: Ends,
	scan: TopScan
): Promise<Shifted> {
	if (shifts.length === 0) return { ends, wrote: false };
	const doc = ctx.getDoc();
	// An item is found again by its first block, which a move carries along unwritten.
	const firstOf = (path: number[]) => blockNodeAt(doc, path)?.children?.[0] ?? null;
	const order = shifts.map((s) => ({ ...s, first: firstOf(s.path) }));
	if (shifts[0].move === 'lift') {
		order.sort((a, b) => a.path.length - b.path.length || comparePaths(b.path, a.path));
	}
	const endNodes = { anchor: nodeAt(doc, ends.anchor.path), focus: nodeAt(doc, ends.focus.path) };

	const moved = new Set<unknown>();
	for (const shift of order) {
		if (!shift.first) continue;
		const paths = pathsOf(ctx.getDoc(), scan);
		const firstPath = paths.get(shift.first);
		if (!firstPath) continue;
		const itemPath = firstPath.slice(0, -1);
		if (carriedBy(ctx.getDoc(), itemPath, moved)) continue;
		const ok =
			shift.move === 'nest' ? await nestItem(ctx, itemPath) : await liftItem(ctx, itemPath);
		if (ok) moved.add(shift.first);
	}
	if (moved.size === 0) return { ends, wrote: false };

	const paths = pathsOf(ctx.getDoc(), scan);
	const follow = (point: SelectionPoint, node: unknown): SelectionPoint => {
		const path = paths.get(node);
		return path ? { ...point, path } : point;
	};
	return {
		ends: {
			anchor: follow(ends.anchor, endNodes.anchor),
			focus: follow(ends.focus, endNodes.focus)
		},
		wrote: true
	};
}

const moveCommits = (ctx: RangeIndentContext): ItemMoveCommits => ({
	commitMultiScope: (args) => ctx.pasteCoordinator.commitMultiScope(args),
	resolveState: (node) => ctx.pasteCoordinator.resolveState(node),
	getDocScope: () => ctx.controller.getDocScope()
});

function nestItem(ctx: RangeIndentContext, itemPath: number[]): Promise<boolean> {
	const listPath = itemPath.slice(0, -1);
	const list = blockNodeAt(ctx.getDoc(), listPath);
	if (!list) return Promise.resolve(false);
	const target = {
		node: list,
		state: containerScopeState(ctx.pasteCoordinator, list),
		path: listPath
	};
	return nestListItem(moveCommits(ctx), ctx.reading.grammar, target, itemPath[itemPath.length - 1]);
}

/** Lifts the item out of the sublist its parent item holds; a list with no item above it, or one
 *  inside another container, has nowhere to lift to. */
function liftItem(ctx: RangeIndentContext, itemPath: number[]): Promise<boolean> {
	const doc = ctx.getDoc();
	const nestedPath = itemPath.slice(0, -1);
	const outerPath = nestedPath.slice(0, -2);
	const nested = blockNodeAt(doc, nestedPath);
	const outer = outerPath.length > 0 ? blockNodeAt(doc, outerPath) : null;
	if (!nested || !outer) return Promise.resolve(false);
	const target = {
		node: outer,
		state: containerScopeState(ctx.pasteCoordinator, outer),
		path: outerPath
	};
	return liftNestedItem(
		moveCommits(ctx),
		ctx.reading.grammar,
		target,
		nestedPath[nestedPath.length - 2],
		nested,
		itemPath[itemPath.length - 1]
	);
}

/** Whether an item holding `itemPath` already moved this press, taking this one with it. */
function carriedBy(doc: Document, itemPath: number[], moved: Set<unknown>): boolean {
	for (let depth = itemPath.length - 1; depth > 0; depth--) {
		const first = blockNodeAt(doc, itemPath.slice(0, depth))?.children?.[0];
		if (first && moved.has(first)) return true;
	}
	return false;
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

const topsOf = (doc: Document, scan: TopScan): readonly [number, number] => [
	scan.first,
	doc.children.length - 1 - scan.fromEnd
];

/** Every node under the scan's top-level blocks, by identity. */
function pathsOf(doc: Document, scan: TopScan): Map<unknown, number[]> {
	const paths = new Map<unknown, number[]>();
	const walk = (node: CstNode, path: number[]) => {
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
