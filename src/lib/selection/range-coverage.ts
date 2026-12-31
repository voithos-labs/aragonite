/**
 * What a live range covers, decided once from the document so the delete, the copy and the
 * overlay all read one answer. Every reader takes a `CoveredRange`, and only `coverRange` builds
 * one, so no consumer can be handed a pair that skipped the rule; `rangeCoverage` then says which
 * edges the range keeps a part of and which subtrees it holds whole.
 */

import type { DocumentView, NodeView } from '../core/node-views';
import { getContentRange } from '../core/inline';
import { displayLength } from '../core/lines';
import { metadataOf } from '../core/nodes';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { cellIndexOf, charOffsetOf, normalize, type SelectionPoint } from './primitives';
import { snapCrossBlockTableEndpoints } from './table-endpoint-snap';
import {
	comparePaths,
	isPathBetween,
	isPathSubtreeBetween,
	pathHasPrefix,
	pathsEqual
} from './path-math';
import {
	type DocPath,
	cellRectBounds,
	docPathFrom,
	type CellRect
} from '../core/coordinate-spaces';
import { blockNodeAt, isBlockNode, nodeAt } from '../tree-operations/node-primitives';
import { isBlankParagraph } from '../core/parser';
import {
	countsCells,
	isGridKind,
	laysSideways,
	tableCellCount
} from '../schema/block-kind-descriptor';
import { isWholeBlockUnit } from '../schema/whole-block-unit';
import {
	isCollapsedContainer,
	isReservedChromeChild,
	reservedChromeKindOf
} from '../schema/reserved-chrome';

const SEAL = Symbol('coverRange');

/** A live range in document order as every reader must see it: table endpoints snapped to whole
 *  rows, and each container the range takes whole by one end named in `wholeUnits`. */
export class CoveredRange {
	// Never read: the private field makes the type nominal, so a spread or a literal isn't one.
	// eslint-disable-next-line no-unused-private-class-members
	readonly #covered = true;
	readonly start: SelectionPoint;
	readonly end: SelectionPoint;
	/** The containers `takenWhole` answers for the two ends, in document order. */
	readonly wholeUnits: readonly DocPath[];

	/** Built by `coverRange` only, which holds the module-private key. */
	constructor(
		key: typeof SEAL,
		start: SelectionPoint,
		end: SelectionPoint,
		wholeUnits: readonly DocPath[]
	) {
		if (key !== SEAL) throw new Error('a CoveredRange is built by coverRange');
		this.start = start;
		this.end = end;
		this.wholeUnits = wholeUnits;
		Object.freeze(this);
	}

	/** The container in `wholeUnits` holding `path`, or null. */
	unitHolding(path: readonly number[]): DocPath | null {
		return this.wholeUnits.find((unit) => pathHasPrefix(path, unit)) ?? null;
	}
}

/** A half-open run of row-major cell indices inside one table. */
export interface CellRun {
	readonly from: number;
	readonly to: number;
}

/** How much of a table a pair inside it holds: all of it, whole rows or columns, or less. */
export type GridKind = 'table' | 'row' | 'column' | 'cells';

/** The cells a pair inside one table holds, as a rectangle, and what that rectangle amounts to. */
export type GridCoverage = {
	[K in GridKind]: { readonly kind: K; readonly path: DocPath; readonly rect: CellRect };
}[GridKind];

/** A same-path pair (a block held whole, a cell rectangle) is returned as is. An end on a title
 *  row's first byte takes nothing of its container. */
export function coverRange(doc: DocumentView, a: SelectionPoint, b: SelectionPoint): CoveredRange {
	const ordered = normalize({ anchor: a, focus: b });
	if (pathsEqual(ordered.start.path, ordered.end.path)) {
		return sealed(ordered.start, ordered.end, []);
	}
	const { start, end } = snapCrossBlockTableEndpoints(doc, ordered.start, ordered.end);
	const strip = stripSpanned(doc, start, end);
	if (strip) return sealed(start, end, [strip]);
	const units: DocPath[] = [];
	const startUnit = takenWhole(doc, start.path, end.path);
	if (startUnit) units.push(startUnit);
	const beforeTitle = end.offset === 0 && titleRowOwner(doc, end.path) !== null;
	const endUnit = beforeTitle ? null : takenWhole(doc, end.path, start.path);
	if (endUnit) units.push(endUnit);
	return sealed(start, end, units);
}

/** The outermost container a range's end at `path` takes whole, its other end at `other`: a carousel
 *  `other` is outside of, or a closed container whose title row `path` is. */
export function takenWhole(
	doc: DocumentView,
	path: readonly number[],
	other: readonly number[]
): DocPath | null {
	for (let depth = 1; depth < path.length; depth++) {
		const at = path.slice(0, depth);
		const node = blockNodeAt(doc, at);
		if (!node) return null;
		if (isCollapsedContainer(node)) {
			const onTitle = depth === path.length - 1 && isReservedChromeChild(node, path[depth]);
			return onTitle ? docPathFrom(at) : null;
		}
		if (laysSideways(node) && !pathHasPrefix(other, at)) return docPathFrom(at);
	}
	return null;
}

/** The outermost carousel both ends stand in, when the range runs from its first text to its last. */
function stripSpanned(
	doc: DocumentView,
	start: SelectionPoint,
	end: SelectionPoint
): DocPath | null {
	const first = blockNodeAt(doc, start.path);
	const last = blockNodeAt(doc, end.path);
	if (!first || !last || countsCells(first) || countsCells(last)) return null;
	if (start.offset > getContentRange(first).start) return null;
	if (end.offset < getContentRange(last).end) return null;
	for (let depth = 1; depth < start.path.length; depth++) {
		const path = start.path.slice(0, depth);
		if (!pathHasPrefix(end.path, path)) return null;
		const node = blockNodeAt(doc, path);
		if (!node || !laysSideways(node)) continue;
		const fromFirst = start.path.slice(depth).every((index) => index === 0);
		if (fromFirst && lastChildDescendant({ path, node }, end.path)) return docPathFrom(path);
	}
	return null;
}

/** The container each end of a live range takes whole, for a reader that wants no coverage. */
export function wholeEnds(
	doc: DocumentView,
	anchor: SelectionPoint,
	focus: SelectionPoint
): { anchor: DocPath | null; focus: DocPath | null } {
	const range = coverRange(doc, anchor, focus);
	return { anchor: range.unitHolding(anchor.path), focus: range.unitHolding(focus.path) };
}

/** Whether `point` reads in `doc`: a cell endpoint names a table. After a commit that moves the
 *  table, and before the selection moves with it, one names whatever stands at its old path. */
export function readsIn(doc: DocumentView, point: SelectionPoint): boolean {
	if (!point.cellCoordinate) return true;
	const node = nodeAt(doc, point.path);
	return !!node && isBlockNode(node) && countsCells(node);
}

/** What a covered range holds, read once by the delete, the copy, the format toggle and the
 *  overlay. Built by `rangeCoverage` only, so no consumer can be handed a hand-made answer. */
export class RangeCoverage {
	// Private, so the type is nominal as `CoveredRange` is; keyed so a lookup costs the path's depth.
	readonly #wholeByKey: ReadonlyMap<string, DocPath>;
	readonly range: CoveredRange;
	/** The start block's kept head, from its first byte or cell to the start; null where the
	 *  range holds the block whole. */
	readonly startEdge: SelectionPoint | null;
	/** The end block's kept tail, from the end to its last byte or cell; null likewise. */
	readonly endEdge: SelectionPoint | null;
	/** Every subtree the range removes whole, outermost only, in document order. */
	readonly wholeRoots: readonly DocPath[];
	/** For a pair inside one table, which of its cells the range holds; null otherwise. */
	readonly grid: GridCoverage | null;
	/** The cells a kept table edge hands to the range, as a half-open row-major run: from the
	 *  start's cell to the table's end, or from its first cell through the end's. */
	readonly startCells: CellRun | null;
	readonly endCells: CellRun | null;

	/** Built by `rangeCoverage` only, which holds the module-private key. */
	constructor(key: typeof SEAL, range: CoveredRange, fields: CoverageFields) {
		if (key !== SEAL) throw new Error('a RangeCoverage is built by rangeCoverage');
		this.range = range;
		this.startEdge = fields.startEdge;
		this.endEdge = fields.endEdge;
		this.wholeRoots = fields.wholeRoots;
		this.grid = fields.grid;
		this.startCells = fields.startCells;
		this.endCells = fields.endCells;
		this.#wholeByKey = byKey(fields.wholeRoots);
		Object.freeze(this);
	}

	/** The whole root holding `path`, or null. */
	rootHolding(path: readonly number[]): DocPath | null {
		return rootAmong(this.#wholeByKey, path);
	}
}

/** A text edge always keeps its head or tail, even an empty one; a block with no character
 *  position, a table from its first or to its last row, or a whole unit keeps none. */
export function rangeCoverage(doc: DocumentView, range: CoveredRange): RangeCoverage {
	const { start, end } = range;
	if (pathsEqual(start.path, end.path)) {
		return new RangeCoverage(SEAL, range, samePathCoverage(doc, start, end));
	}
	const held = walkBetween(doc, start.path, end.path).filter((p) =>
		isPathSubtreeBetween(p, start.path, end.path)
	);
	for (const unit of range.wholeUnits) held.push(unit);
	const startHeld = range.unitHolding(start.path) !== null || edgeHeld(doc, start, 'start');
	const endHeld = range.unitHolding(end.path) !== null || endConsumed(doc, range);
	if (startHeld) held.push(start.path);
	if (endHeld) held.push(end.path);
	return new RangeCoverage(SEAL, range, {
		startEdge: startHeld ? null : start,
		endEdge: endHeld ? null : end,
		wholeRoots: outermost(withWholeParents(doc, held, start.path)),
		grid: null,
		startCells: startHeld ? null : keptTableRun(doc, start, 'start'),
		endCells: endHeld ? null : keptTableRun(doc, end, 'end')
	});
}

/** Every block path strictly between `start` and `end`, at every nesting level, in document
 *  order; an ancestor of `end` counts, since it starts before `end` does. */
export function walkBetween(
	doc: DocumentView,
	start: readonly number[],
	end: readonly number[]
): number[][] {
	if (comparePaths(start, end) >= 0) return [];
	const result: number[][] = [];
	const visit = (node: NodeView | DocumentView, path: number[]): void => {
		if (isPathBetween(path, start, end)) result.push([...path]);
		const children = node.children ?? [];
		for (let i = 0; i < children.length; i++) {
			const childPath = [...path, i];
			// Skip subtrees entirely before start (an ancestor of start still holds it) or after end.
			if (!pathHasPrefix(start, childPath) && comparePaths(childPath, start) < 0) continue;
			if (comparePaths(childPath, end) >= 0) break;
			visit(children[i], childPath);
		}
	};
	visit(doc, []);
	return result;
}

/** Whether the range starts on a block with no text that it holds whole, outside a closed unit. */
export function startsOnAtom(coverage: RangeCoverage): boolean {
	return !coverage.startEdge && !coverage.range.unitHolding(coverage.range.start.path);
}

/** Each leaf the range covers, with the text offsets it covers, until `visit` answers true; Tab and
 *  a block type's command both read it. A pair inside one table covers cells, so it visits none. */
export function forEachCoveredLeaf(
	doc: DocumentView,
	coverage: RangeCoverage,
	visit: (path: number[], from: number, to: number) => boolean
): void {
	if (coverage.grid) return;
	const { start, end } = coverage.range;
	if (coverage.startEdge && visit(start.path, textOffset(start), Infinity)) return;
	for (const root of coverage.wholeRoots) {
		for (const leaf of leavesUnder(doc, root)) if (visit(leaf, 0, Infinity)) return;
	}
	// An end at its block's first byte holds none of that block.
	const endAt = textOffset(end);
	if (coverage.endEdge && endAt !== 0) visit(end.path, 0, endAt);
}

// ── Title-line containers ───────────────────────────────────────────────────

/** A container whose kind reserves its first child as a title row (a details block's summary). */
export interface ChromeContainer {
	path: number[];
	node: NodeView;
}

/** The deepest strict ancestor of `path` whose kind reserves a title row. */
function nearestChromeContainer(
	doc: DocumentView,
	path: readonly number[]
): ChromeContainer | null {
	let found: ChromeContainer | null = null;
	let children = doc.children;
	for (let i = 0; i < path.length - 1; i++) {
		const node = children[path[i]];
		if (!node) break;
		if (reservedChromeKindOf(node.kind) !== undefined) found = { path: path.slice(0, i + 1), node };
		children = node.children ?? [];
	}
	return found;
}

function isChromeChild(container: ChromeContainer, leafPath: readonly number[]): boolean {
	return (
		leafPath.length === container.path.length + 1 &&
		isReservedChromeChild(container.node, leafPath[container.path.length])
	);
}

/** The container whose title row the leaf at `path` is, or null for any other leaf. */
export function titleRowOwner(doc: DocumentView, path: readonly number[]): NodeView | null {
	const container = nearestChromeContainer(doc, path);
	return container && isChromeChild(container, path) ? container.node : null;
}

// ── Internal ────────────────────────────────────────────────────────────────

/** A cell endpoint names no text offset; its table is covered from or to its edge. */
const textOffset = (point: SelectionPoint): number =>
	point.cellCoordinate ? Infinity : charOffsetOf(point, 'forEachCoveredLeaf');

function leavesUnder(doc: DocumentView, root: readonly number[]): number[][] {
	const leaves: number[][] = [];
	const walk = (node: NodeView, path: number[]) => {
		if (!node.children?.length) return void leaves.push(path);
		node.children.forEach((child, i) => walk(child, [...path, i]));
	};
	const node = blockNodeAt(doc, root);
	if (node) walk(node, [...root]);
	return leaves;
}

function sealed(start: SelectionPoint, end: SelectionPoint, wholeUnits: DocPath[]): CoveredRange {
	return new CoveredRange(SEAL, start, end, wholeUnits);
}

interface CoverageFields {
	startEdge: SelectionPoint | null;
	endEdge: SelectionPoint | null;
	wholeRoots: readonly DocPath[];
	grid: GridCoverage | null;
	startCells: CellRun | null;
	endCells: CellRun | null;
}

function samePathCoverage(
	doc: DocumentView,
	start: SelectionPoint,
	end: SelectionPoint
): CoverageFields {
	const node = nodeAt(doc, start.path);
	const path = docPathFrom(start.path);
	if (node && isBlockNode(node) && countsCells(node) && start.cellCoordinate) {
		const grid = gridCoverage(node, path, start.offset, end.offset);
		return grid.kind === 'table' ? heldWhole(path, grid) : { ...kept(start, end), grid };
	}
	// A paragraph emptied stays as the blank line between its neighbours, and a grid's cell as an
	// empty cell; another kind emptied reads back as no block of that kind at all, so it goes.
	const grid = start.path.length > 2 ? nodeAt(doc, start.path.slice(0, -2)) : null;
	const heldAsUnit =
		node !== null &&
		isBlockNode(node) &&
		start.offset === 0 &&
		end.offset >= displayLength(node.raw) &&
		!isBlankParagraph({ kind: node.kind, raw: '' }) &&
		!(grid && isBlockNode(grid) && isGridKind(grid.kind));
	return heldAsUnit ? heldWhole(path, null) : kept(start, end);
}

function kept(start: SelectionPoint, end: SelectionPoint): CoverageFields {
	return {
		startEdge: start,
		endEdge: end,
		wholeRoots: [],
		grid: null,
		startCells: null,
		endCells: null
	};
}

function heldWhole(path: DocPath, grid: GridCoverage | null): CoverageFields {
	return {
		startEdge: null,
		endEdge: null,
		wholeRoots: [path],
		grid,
		startCells: null,
		endCells: null
	};
}

/** The cells a kept table edge's side of the range spans; null for an edge that isn't a table. */
function keptTableRun(
	doc: DocumentView,
	point: SelectionPoint,
	side: 'start' | 'end'
): CellRun | null {
	const node = nodeAt(doc, point.path);
	if (!node || !isBlockNode(node) || !countsCells(node)) return null;
	const cell = cellIndexOf(point, 'rangeCoverage:tableEdge');
	const run =
		side === 'start' ? { from: cell, to: tableCellCount(node) } : { from: 0, to: cell + 1 };
	// `coverRange` snaps a cross-block table endpoint to a row's bounds, so the delete removes whole
	// rows only (G1.106).
	const columns = metadataOf(node, 'table').columnCount;
	assertInvariant('kept-table-edge', () =>
		run.from % columns === 0 && run.to % columns === 0
			? null
			: {
					code: 'kept-table-edge',
					message: `a kept table edge [${run.from}, ${run.to}) splits a row`
				}
	);
	return run;
}

/** A whole table beats the row or column that spans it (a one-row or one-column table). */
function gridCoverage(table: NodeView, path: DocPath, a: number, b: number): GridCoverage {
	const columnCount = metadataOf(table, 'table').columnCount;
	const rowCount = table.children?.length ?? 0;
	const rect = cellRectBounds(a, b, columnCount);
	const fullWidth = rect.left === 0 && rect.cols === columnCount;
	const fullHeight = rect.top === 0 && rect.rows === rowCount;
	const kind: GridKind =
		fullWidth && fullHeight
			? 'table'
			: fullWidth && rect.rows === 1
				? 'row'
				: fullHeight && rect.cols === 1
					? 'column'
					: 'cells';
	return { kind, path, rect };
}

/** An edge holds its block whole when nothing of it lies outside the range. A character offset on
 *  a plugin grid's own path addresses no cell, so it reads as the grid's edge. */
function edgeHeld(doc: DocumentView, point: SelectionPoint, side: 'start' | 'end'): boolean {
	const node = nodeAt(doc, point.path);
	if (!node || !isBlockNode(node)) return false;
	if (countsCells(node)) {
		return point.offset === (side === 'start' ? 0 : tableCellCount(node) - 1);
	}
	if (isGridKind(node.kind)) return true;
	if (!isWholeBlockUnit(node)) return false;
	return side === 'start' ? point.offset === 0 : point.offset >= displayLength(node.raw);
}

/** The end holds its block whole as a start does, and also on the last byte of a title-line
 *  container's last block with the start outside it, since nothing merges across that edge. */
function endConsumed(doc: DocumentView, range: CoveredRange): boolean {
	const { start, end } = range;
	if (edgeHeld(doc, end, 'end')) return true;
	const container = nearestChromeContainer(doc, end.path);
	if (!container || pathHasPrefix(start.path, container.path)) return false;
	const node = lastChildDescendant(container, end.path);
	return node !== null && 'raw' in node && end.offset >= displayLength(node.raw);
}

/** The node at `path` when every step down from the container is a last child, else null. */
function lastChildDescendant(container: ChromeContainer, path: readonly number[]): NodeView | null {
	let node: NodeView = container.node;
	for (let i = container.path.length; i < path.length; i++) {
		const children = node.children ?? [];
		if (path[i] !== children.length - 1) return null;
		node = children[path[i]];
	}
	return node;
}

/** `held` plus every container all of whose children it holds, up to the document, each once,
 *  save those around `start`: a range keeps the containers it starts in. */
function withWholeParents(
	doc: DocumentView,
	held: readonly (readonly number[])[],
	start: readonly number[]
): number[][] {
	const all: number[][] = [];
	const keys = new Set<string>();
	const add = (path: readonly number[]): void => {
		const key = pathKey(path);
		if (keys.has(key)) return;
		keys.add(key);
		all.push(path.slice());
	};
	held.forEach(add);
	// Each container counts its held children as they arrive, so it is found whole in one pass.
	const heldChildren = new Map<string, { held: number; of: number }>();
	for (let i = 0; i < all.length; i++) {
		const parentPath = all[i].slice(0, -1);
		if (parentPath.length === 0) continue;
		const parentKey = pathKey(parentPath);
		let tally = heldChildren.get(parentKey);
		if (!tally) {
			tally = { held: 0, of: nodeAt(doc, parentPath)?.children?.length ?? 0 };
			heldChildren.set(parentKey, tally);
		}
		if (++tally.held === tally.of && !pathHasPrefix(start, parentPath)) add(parentPath);
	}
	return all;
}

/** The paths no other path holds, each once, in document order. */
function outermost(paths: readonly number[][]): DocPath[] {
	const roots: DocPath[] = [];
	// Document order puts every path a root holds right behind it, so only the last root can hold one.
	for (const path of paths.slice().sort(comparePaths)) {
		const last = roots.at(-1);
		if (!last || !pathHasPrefix(path, last)) roots.push(docPathFrom(path));
	}
	return roots;
}

function byKey(roots: readonly DocPath[]): ReadonlyMap<string, DocPath> {
	return new Map(roots.map((root) => [pathKey(root), root]));
}

/** The root in `roots` that is `path` or one of its ancestors; roots never nest, so at most one. */
function rootAmong(roots: ReadonlyMap<string, DocPath>, path: readonly number[]): DocPath | null {
	let key = '';
	for (let depth = 0; depth < path.length; depth++) {
		key = depth === 0 ? `${path[0]}` : `${key}.${path[depth]}`;
		const root = roots.get(key);
		if (root) return root;
	}
	return null;
}

function pathKey(path: readonly number[]): string {
	return path.join('.');
}
