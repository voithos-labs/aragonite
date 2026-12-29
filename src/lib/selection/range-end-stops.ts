/**
 * Where a key over a range across blocks moves its end: the stop the same key takes over a range
 * inside one block, from the same place. A character or a word asks the block's own stops, a line
 * keeps the column the vertical keys keep. A block's edge is one stop, so the end crosses to the
 * neighbour block only from there; a block with no stops of its own (a rule) is one stop whole.
 */

import type { BlockComponent, RangeEndUnit } from '../block-component';
import type { BlockElLookup } from '../caret/block-el-lookup';
import type { CaretMemory } from '../caret/caret-memory';
import { columnLanding, editorXOf, viewportXOf } from '../caret/sticky-measure';
import type { EditorX } from '../core/coordinate-spaces';
import { caretLineBox, lineBoxNearest, type LineBox, type LineRead } from '../browser/visual-lines';
import { offsetUnderChrome } from '../browser/point';
import { arrivalRawStart } from '../browser/offsets';
import type { Document } from '../core/nodes';
import { isVerticallyTransparentNode, type ArrivalReading } from '../core/inline/transparency';
import { blockNodeAt, displayEndAt, nodeAt } from '../tree-operations/node-primitives';
import { laysSideways } from '../schema/block-kind-descriptor';
import { isWholeBlockUnit } from '../schema/whole-block-unit';
import type { CaretLanding } from './caret-landing';
import { firstCaretLeaf, lastCaretLeaf, nextCaretPath, previousCaretPath } from './path-lookup';
import type { SelectionPoint } from './primitives';
import { takenWhole } from './range-coverage';

export interface EndStopContext {
	getDoc(): Document;
	reading: ArrivalReading;
	getBlockElByPath: BlockElLookup;
	caretLanding: Pick<CaretLanding, 'mount'>;
	caretMemory: Pick<CaretMemory, 'column' | 'captureColumn'>;
	caretWriter: LineRead;
}

type Direction = 'backward' | 'forward';

// ── Public API ─────────────────────────────────────────────────────────────

/** The stop a character or word key takes from `from`, in its block or past its edge; null at the
 *  document's edge the key faces. */
export async function sidewaysStop(
	ctx: EndStopContext,
	from: SelectionPoint,
	unit: 'character' | 'word',
	direction: Direction
): Promise<SelectionPoint | null> {
	const doc = ctx.getDoc();
	const own = await stopIn(ctx, from.path, from.offset, unit, direction);
	if (own !== null) return { path: from.path, offset: own };
	const forward = direction === 'forward';
	const next = forward ? nextCaretPath(doc, from.path) : previousCaretPath(doc, from.path);
	return next && arrivalAt(ctx, next, forward ? 'backward' : 'forward');
}

/** The stop a line key takes from `from`: the line above or below at the kept column, in its block
 *  or the neighbour's; null at the document's first or last line. */
export async function lineStop(
	ctx: EndStopContext,
	from: SelectionPoint,
	direction: 'up' | 'down'
): Promise<SelectionPoint | null> {
	const component = await ctx.caretLanding.mount(from.path);
	const el = ctx.getBlockElByPath(from.path);
	// A block taken whole (a rule) has no caret, so no column of its own, as a caret on it has none.
	const box = el && component?.stopFrom ? caretLineBox(el, from.offset, ctx.caretWriter) : null;
	const column = ctx.caretMemory.column() ?? (el && box ? editorXOf(el, box.left) : null);
	if (column !== null) ctx.caretMemory.captureColumn(column);
	const down = direction === 'down';

	const here = el && lineBoxNearest(el, middle(box ?? el.getBoundingClientRect()));
	// Half a line past the caret's line, so the leading between two lines reads the next one.
	const half = here ? (here.bottom - here.top) / 2 : 0;
	const there = el && here && lineBoxNearest(el, down ? here.bottom + half : here.top - half);
	if (el && here && there && (down ? there.top >= here.bottom - 1 : there.bottom <= here.top + 1)) {
		const offset = column === null ? null : offsetAtColumn(el, there, column);
		// A code fence's line holds no stop, so the end leaves the block from the body's edge line.
		if (offset !== null && (await clampToStops(ctx, from.path, offset)).offset === offset)
			return { path: from.path, offset };
	}

	const doc = ctx.getDoc();
	const next = down
		? firstOpaqueLeafAfter(doc, ctx.reading, from.path)
		: lastOpaqueLeafBefore(doc, ctx.reading, from.path);
	if (!next) return null;
	const arrival = await ctx.caretLanding.mount(next);
	const nextEl = ctx.getBlockElByPath(next);
	const edge = (side: Direction) => edgeOf(arrival, doc, next, side);
	const node = blockNodeAt(doc, next);
	// A block with no text (a rule, a diagram) is one line whose one stop is its start: reached from
	// above it is left standing, from below it is taken whole.
	if (node && isWholeBlockUnit(node)) return { path: next, offset: edge('backward') };
	if (!nextEl || column === null)
		return { path: next, offset: edge(down ? 'backward' : 'forward') };
	// The landing a caret's own vertical key takes into the block.
	const start = Math.max(edge('backward'), arrivalRawStart(nextEl));
	const offset = columnLanding(nextEl, column, down ? 'above' : 'below', start, edge('forward'));
	return { path: next, offset };
}

/** The edge of the end's visual line Shift+Home or Shift+End takes it to; null on a block with no
 *  line (a rule), where the end stays. */
export async function lineEdgeStop(
	ctx: EndStopContext,
	from: SelectionPoint,
	side: 'start' | 'end'
): Promise<SelectionPoint | null> {
	const offset = await stopIn(
		ctx,
		from.path,
		from.offset,
		'line-edge',
		side === 'end' ? 'forward' : 'backward'
	);
	return offset === null ? null : { path: from.path, offset };
}

/** The document's first or last stop, where a line key past its edge goes. */
export async function documentEdge(
	ctx: EndStopContext,
	side: 'start' | 'end'
): Promise<SelectionPoint | null> {
	const doc = ctx.getDoc();
	const last = doc.children.length - 1;
	const edge = side === 'start' ? firstCaretLeaf(doc, [0]) : lastCaretLeaf(doc, [last]);
	return edge && arrivalAt(ctx, edge, side === 'start' ? 'backward' : 'forward');
}

/** The edge stop of the leaf at `path` on the `side` an end arrives at. */
export async function arrivalAt(
	ctx: EndStopContext,
	path: number[],
	side: Direction
): Promise<SelectionPoint> {
	const component = await ctx.caretLanding.mount(path);
	return { path, offset: edgeOf(component, ctx.getDoc(), path, side) };
}

/** Whether a character key from `point` faces its block's edge, where the end may cross. */
export async function atBlockEdge(
	ctx: EndStopContext,
	point: SelectionPoint,
	direction: Direction
): Promise<boolean> {
	return (await stopIn(ctx, point.path, point.offset, 'character', direction)) === null;
}

/** Where a key steps the end `from` on: a carousel the range takes whole is passed from its edge. */
export function pastTaken(
	doc: Document,
	from: SelectionPoint,
	anchor: SelectionPoint | null,
	direction: Direction
): SelectionPoint {
	const whole = anchor && takenWhole(doc, from.path, anchor.path);
	if (!whole || !laysSideways(blockNodeAt(doc, whole)!)) return from;
	const forward = direction === 'forward';
	const leaf = forward ? lastCaretLeaf(doc, whole) : firstCaretLeaf(doc, whole);
	return leaf ? { path: leaf, offset: forward ? displayEndAt(doc, leaf) : 0 } : from;
}

/** `point`, moved onto the nearest stop where it sits outside its block's stops (a code fence). */
export async function clampToStops(
	ctx: EndStopContext,
	path: number[],
	offset: number
): Promise<SelectionPoint> {
	const start = await stopIn(ctx, path, 0, 'edge', 'backward');
	const end = await stopIn(ctx, path, 0, 'edge', 'forward');
	if (start === null || end === null) return { path, offset };
	return { path, offset: Math.min(end, Math.max(start, offset)) };
}

// ── Internals ──────────────────────────────────────────────────────────────

/** Where an end arriving at `side` of the mounted block at `path` lands. */
function edgeOf(
	component: Pick<BlockComponent, 'stopFrom'> | null,
	doc: Document,
	path: number[],
	side: Direction
): number {
	const own = component?.stopFrom?.(0, 'edge', side) ?? null;
	return own ?? (side === 'backward' ? 0 : displayEndAt(doc, path));
}

/** The block's own answer, or for one with no stops of its own its two edges. */
async function stopIn(
	ctx: EndStopContext,
	path: number[],
	offset: number,
	unit: RangeEndUnit,
	direction: Direction
): Promise<number | null> {
	const component = await ctx.caretLanding.mount(path);
	if (component?.stopFrom) return component.stopFrom(offset, unit, direction);
	const end = displayEndAt(ctx.getDoc(), path);
	if (unit === 'edge') return direction === 'forward' ? end : 0;
	if (unit === 'line-edge') return null;
	if (direction === 'forward') return offset < end ? end : null;
	return offset > 0 ? 0 : null;
}

/** The offset on `line` of `el` at the kept column; a column past either end of the line takes
 *  that end, as a caret's own vertical key does. */
function offsetAtColumn(el: HTMLElement, line: LineBox, column: EditorX): number | null {
	const x = Math.min(line.right - 0.5, Math.max(line.left + 0.5, viewportXOf(el, column)));
	return offsetUnderChrome(el, x, middle(line));
}

function middle(line: { top: number; bottom: number }): number {
	return (line.top + line.bottom) / 2;
}

export function passesOver(doc: Document, reading: ArrivalReading, path: number[]): boolean {
	const node = nodeAt(doc, path);
	return node !== null && 'raw' in node && isVerticallyTransparentNode(node, reading);
}

/** The next leaf a vertical move stops on, past the ones it passes over (an image-only line). */
export function firstOpaqueLeafAfter(doc: Document, reading: ArrivalReading, from: number[]) {
	let leaf = nextCaretPath(doc, from);
	while (leaf && passesOver(doc, reading, leaf)) leaf = nextCaretPath(doc, leaf);
	return leaf;
}

/** The previous leaf a vertical move stops on. */
export function lastOpaqueLeafBefore(doc: Document, reading: ArrivalReading, from: number[]) {
	let leaf = previousCaretPath(doc, from);
	while (leaf && passesOver(doc, reading, leaf)) leaf = previousCaretPath(doc, leaf);
	return leaf;
}
