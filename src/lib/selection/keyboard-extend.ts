/** Keyboard extension and collapse: every end a key moves is written here, and shown. */

import type { SelectionState } from './selection-state.svelte';
import type { SelectedWidgetRange, SelectionPoint } from './primitives';
import type { Document } from '../core/nodes';
import type { ArrivalReading } from '../core/inline/transparency';
import type { CaretLanding } from './caret-landing';
import type { FocusActions } from '../action-contracts';
import type { CaretMemory } from '../caret/caret-memory';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { checkEndCrossesFromEdge } from '../invariants/end-crosses-from-edge';
import {
	readNativeCaretInBlock,
	readDomPoint,
	applyCollapsedCaret,
	applySingleBlockRange,
	parkRangeCaret,
	type RangeCaretDeps
} from './native-bridge';
import { readNativeSelection } from '../browser/selection-read';
import { arrivalRawStart } from '../browser/offsets';
import type { CaretWriter } from '../browser/caret-writer';
import { pageTarget, type PageStepContext } from './page-step';
import {
	arrivalAt,
	atBlockEdge,
	clampToStops,
	documentEdge,
	firstOpaqueLeafAfter,
	lastOpaqueLeafBefore,
	lineEdgeStop,
	lineStop,
	passesOver,
	sidewaysStop,
	type EndStopContext
} from './range-end-stops';
import { offsetFromViewportPoint } from '../browser/point';
import { tableFocusExtension, type ArrowKey } from './table-rect-extend';
import { cellPoint } from './primitives';
import {
	firstPath,
	lastPath,
	firstCaretLeaf,
	lastCaretLeaf,
	nextCaretPath,
	previousCaretPath,
	findCellPathForElement
} from './path-lookup';
import { nodeAt } from '../tree-operations/node-primitives';
import { comparePaths, pathsEqual } from './path-math';
import { displayLength } from '../core/lines';

// ── Enter / Collapse ───────────────────────────────────────────────────────

/** Enters cross-block mode on a Shift+Arrow leaving a block, with the native caret as both
 *  anchor and focus; the caller extends the focus right after. */
function enterCrossBlockFromKeyboard(
	selection: SelectionState,
	writer: CaretWriter,
	currentBlockEl: HTMLElement,
	currentBlockPath: number[]
): boolean {
	const anchorPoint = readNativeCaretInBlock(currentBlockEl, currentBlockPath);
	if (!anchorPoint) return false;
	selection.enterCrossBlock(anchorPoint, {
		path: anchorPoint.path.slice(),
		offset: anchorPoint.offset
	});
	// A collapsed caret stays in the focus block, or Chromium sends clipboard events to <body>;
	// an endpoint with no text position gets none, and `editor-root/clipboard.ts` covers it.
	applyCollapsedCaret(writer, currentBlockEl, anchorPoint);
	return true;
}

/** Collapses a cross-block range to its start or end and puts the caret back there as a stored
 *  byte, brought into view, mounting a windowed-out target and never opening a closed body. */
export async function collapseCrossBlock(
	selection: SelectionState,
	writer: CaretWriter,
	to: 'start' | 'end',
	doc: Document,
	{
		restore,
		toStop
	}: {
		restore: CaretLanding['restore'];
		/** The end moved onto its block's nearest stop: an end on a code fence goes into the body. */
		toStop(point: SelectionPoint): Promise<SelectionPoint>;
	}
): Promise<void> {
	const target = to === 'start' ? selection.start : selection.end;
	if (!target) return;
	selection.collapse();
	writer.clear();

	// A cell target takes the text-leaf caret path: the cell's own `focus` skips the collapse
	// steps, and a byte typed there would join the construct the cell opens with.
	const landing = selection.cellLandingFor(target);
	const point: SelectionPoint =
		to === 'end' && !pathsEqual(landing.path, target.path)
			? { path: landing.path, offset: leafOffsetEnd(doc, landing.path) }
			: landing.cellCoordinate || target.cellCoordinate
				? landing
				: await toStop(landing);
	await restore({ anchor: point, focus: point }, { reveal: 'into-view' });
}

// ── Keyboard Extension ─────────────────────────────────────────────────────

/** What a keyboard extend reads and writes: the field names the keydown contexts already carry, so
 *  a context passes itself. */
export interface KeyboardExtendContext {
	selection: SelectionState;
	caretWriter: CaretWriter;
	getDoc(): Document;
	reading: ArrivalReading;
	/** Shows each end a key moves; a range folded back into one block goes down through `restore`. */
	caretLanding: Pick<CaretLanding, 'restore' | 'showSelectionEnd'>;
	caretMemory: Pick<CaretMemory, 'column' | 'captureColumn'>;
}

/** Every key that moves a cross-block focus moves it here, so the end it reaches is shown. A focus
 *  back on the anchor's block is a range inside it, restored with its direction. */
function moveFocusTo(ctx: KeyboardExtendContext, point: SelectionPoint): Promise<void> {
	const { selection } = ctx;
	const anchor = selection.anchor;
	selection.extendFocus(point);
	if (selection.ownsRange || !anchor) {
		void ctx.caretLanding.showSelectionEnd();
		return Promise.resolve();
	}
	return keepingColumn(ctx, () =>
		ctx.caretLanding.restore({ anchor, focus: point }, { reveal: 'into-view' })
	);
}

/** Runs `land`, a key's `restore`, which forgets the caret memory, keeping the column the next
 *  vertical key aims at. */
async function keepingColumn(ctx: KeyboardExtendContext, land: () => Promise<unknown>) {
	const column = ctx.caretMemory.column();
	await land();
	if (column !== null) ctx.caretMemory.captureColumn(column);
}

/** Enters cross-block mode from the native caret unless a range is already live. */
function enterFromCaret(ctx: KeyboardExtendContext, el: HTMLElement, path: number[]): boolean {
	if (ctx.selection.ownsRange) return true;
	return enterCrossBlockFromKeyboard(ctx.selection, ctx.caretWriter, el, path);
}

/** What a key over a range across blocks reads to find its end's next stop. */
export type RangeKeyContext = KeyboardExtendContext &
	EndStopContext & { caretLanding: Pick<CaretLanding, 'restore' | 'showSelectionEnd' | 'mount'> };

/** Shift+Arrow or a word key over a live range moves its focus one stop (`range-end-stops.ts`); a
 *  focus on a cell steps by row, or by cell inside a rectangle. */
export function extendRangeByArrow(
	ctx: RangeKeyContext,
	el: HTMLElement,
	key: ArrowKey,
	unit: 'character' | 'word'
): Promise<void> {
	return queueEndStep(ctx, async () => {
		const { selection } = ctx;
		const focus = selection.focus;
		if (!focus) return;
		const ext = tableFocusExtension(ctx.getDoc(), selection.anchor, focus, key);
		if (ext?.kind === 'cell') {
			await moveFocusTo(ctx, cellPoint(focus.path, ext.offset));
			return;
		}
		if (ext) {
			extendOutOfTable(ctx, el, ext.fromCellPath, ext.direction);
			return;
		}
		const from = selection.cellLandingFor(focus);
		if (key === 'ArrowUp' || key === 'ArrowDown') {
			const target = await lineOrEdge(ctx, from, key === 'ArrowUp' ? 'up' : 'down');
			if (target) await moveFocusTo(ctx, target);
			return;
		}
		const direction = key === 'ArrowRight' ? 'forward' : 'backward';
		const target = await sidewaysStop(ctx, from, unit, direction);
		if (!target) return;
		if (devChecksOn) {
			const atEdge = await atBlockEdge(ctx, from, direction);
			assertInvariant('end-crosses-from-edge', () => checkEndCrossesFromEdge(from, target, atEdge));
		}
		await moveFocusTo(ctx, target);
	});
}

/** Shift+ArrowLeft or Right, or a word key, with the moving end at its block's edge: a range to
 *  the neighbour's nearest stop, as inside one block. False at the document's edge. */
export function extendSidewaysFromCaret(
	ctx: RangeKeyContext,
	el: HTMLElement,
	path: number[],
	direction: 'backward' | 'forward'
): boolean {
	const doc = ctx.getDoc();
	const forward = direction === 'forward';
	const beside = forward ? nextCaretPath(doc, path) : previousCaretPath(doc, path);
	if (!beside || !enterFromCaret(ctx, el, path)) return false;
	void queueEndStep(ctx, async () => {
		await moveFocusTo(ctx, await arrivalAt(ctx, beside, forward ? 'backward' : 'forward'));
	});
	return true;
}

/** Shift+ArrowUp or Down with the moving end at raw `offset` on its block's first or last line: a
 *  range to the line above or below at the kept column, as inside one block. */
export function extendLineFromCaret(
	ctx: RangeKeyContext,
	el: HTMLElement,
	path: number[],
	offset: number,
	direction: 'up' | 'down'
): boolean {
	if (!enterFromCaret(ctx, el, path)) return false;
	void queueEndStep(ctx, async () => {
		const target = await lineOrEdge(ctx, { path, offset }, direction);
		if (target) await moveFocusTo(ctx, target);
	});
	return true;
}

/** Plain ArrowUp or Down over a range across blocks collapses it and moves a line from the moving
 *  end, as inside one block; past the document's first or last line, as a caret's key there. */
export function collapseByLine(
	ctx: RangeKeyContext & { rootFocus: Pick<FocusActions, 'moveFocus'> },
	direction: 'up' | 'down'
): Promise<void> {
	return queueEndStep(ctx, async () => {
		const focus = ctx.selection.focus;
		if (!focus) return;
		const up = direction === 'up';
		// A focus on a cell steps by row: inside the table the range collapses to its start or end,
		// as before; from its first or last row the key moves on as the caret's does from there.
		const row = tableFocusExtension(ctx.getDoc(), null, focus, up ? 'ArrowUp' : 'ArrowDown');
		if (row?.kind === 'cell') {
			return collapseCrossBlock(
				ctx.selection,
				ctx.caretWriter,
				up ? 'start' : 'end',
				ctx.getDoc(),
				{
					restore: ctx.caretLanding.restore,
					toStop: (point) => clampToStops(ctx, point.path, point.offset)
				}
			);
		}
		const from = row ? { path: row.fromCellPath, offset: 0 } : ctx.selection.cellLandingFor(focus);
		const line = await lineStop(ctx, from, direction);
		const lineEl = line && ctx.getBlockElByPath(line.path);
		const target =
			line && lineEl
				? { ...line, offset: Math.max(line.offset, arrivalRawStart(lineEl)) }
				: (line ?? from);
		ctx.selection.collapse();
		ctx.caretWriter.clear();
		await keepingColumn(ctx, () =>
			ctx.caretLanding.restore({ anchor: target, focus: target }, { reveal: 'into-view' })
		);
		if (line) return;
		await ctx.rootFocus.moveFocus(up ? -1 : ctx.getDoc().children.length, {
			stickyColumnFrom: up ? 'below' : 'above'
		});
	});
}

/** A line key past the document's first or last line takes the end to that line's edge. */
async function lineOrEdge(
	ctx: RangeKeyContext,
	from: SelectionPoint,
	direction: 'up' | 'down'
): Promise<SelectionPoint | null> {
	return (
		(await lineStop(ctx, from, direction)) ??
		documentEdge(ctx, direction === 'up' ? 'start' : 'end')
	);
}

// Each key, a page key too, reads the end the key before it wrote, so a held key never steps twice
// from one place.
const endSteps = new WeakMap<SelectionState, Promise<void>>();

function queueEndStep(ctx: KeyboardExtendContext, step: () => Promise<void>): Promise<void> {
	const queued = (endSteps.get(ctx.selection) ?? Promise.resolve()).then(step);
	// A step that failed still lets the next one run; its caller hears the failure.
	endSteps.set(
		ctx.selection,
		queued.catch(() => {})
	);
	return queued;
}

/** The first Shift+ArrowUp or Down at a cell's vertical edge: a range from that cell to the one a
 *  row away, or out of the table. False when the key reaches no cell and no block. */
export function extendFromCell(
	ctx: KeyboardExtendContext,
	el: HTMLElement,
	anchor: SelectionPoint,
	key: 'ArrowUp' | 'ArrowDown'
): boolean {
	const { selection } = ctx;
	const ext = tableFocusExtension(ctx.getDoc(), anchor, anchor, key);
	if (!ext) return false;
	// Recorded before the block-level extend answers, so a refusal (no block past the table) takes
	// it back: left behind, the next Backspace would delete a whole cell through it.
	selection.enterCrossBlock(anchor, anchor);
	if (ext.kind === 'cell') {
		void moveFocusTo(ctx, cellPoint(anchor.path, ext.offset));
		return true;
	}
	const extended = extendOutOfTable(ctx, el, ext.fromCellPath, ext.direction);
	if (!extended) selection.collapse();
	return extended;
}

/** Shift+Home or Shift+End over a range across blocks: the focus goes to the edge of its visual
 *  line. A focus with no text line (a cell, a rule) stays. */
export function extendToLineEdge(ctx: RangeKeyContext, side: 'start' | 'end'): Promise<void> {
	return queueEndStep(ctx, async () => {
		const focus = ctx.selection.focus;
		if (!focus || focus.cellCoordinate) return;
		const target = await lineEdgeStop(ctx, focus, side);
		if (target) await moveFocusTo(ctx, target);
	});
}

/** What a page step reads on top of every extend's context. */
export type PageExtendContext = KeyboardExtendContext &
	PageStepContext & { caretLanding: Pick<CaretLanding, 'showSelectionEnd' | 'restore'> };

/** Shift+PageUp or Shift+PageDown: the moving end goes a page up or down at its column, from a
 *  caret, a range inside the block `el` at `path`, or a range across blocks. */
export function extendByPage(
	ctx: PageExtendContext,
	el: HTMLElement,
	path: number[],
	direction: 'up' | 'down'
): Promise<void> {
	return queuePageStep(ctx, async (from) => {
		// Entered before the step's mounts, which can window out the block holding the anchor.
		if (!enterFromCaret(ctx, el, path)) return;
		await moveFocusTo(ctx, (await pageTarget(ctx, from, direction)) ?? from);
	});
}

/** PageUp or PageDown with no Shift: the caret goes a page up or down at its column, and a range
 *  collapses to where its moving end would step. */
export function moveByPage(
	ctx: PageExtendContext,
	el: HTMLElement,
	path: number[],
	direction: 'up' | 'down'
): Promise<void> {
	return queuePageStep(ctx, async (from) => {
		const target = pageArrival(ctx, (await pageTarget(ctx, from, direction)) ?? from);
		ctx.selection.collapse();
		ctx.caretWriter.clear();
		await keepingColumn(ctx, () =>
			ctx.caretLanding.restore({ anchor: target, focus: target }, { reveal: 'into-view' })
		);
	});
}

/** A page step's hit is an arrival, so on a `:::` row it rests no earlier than the title's start. */
function pageArrival(ctx: PageExtendContext, hit: SelectionPoint): SelectionPoint {
	const el = ctx.getBlockElByPath(hit.path);
	return el ? { ...hit, offset: Math.max(hit.offset, arrivalRawStart(el)) } : hit;
}

/** Runs `step` from the moving end once the step before it is done, the end shown first: a wheel
 *  may have taken it off screen, or out of the rendered window. */
function queuePageStep(
	ctx: PageExtendContext,
	step: (from: SelectionPoint) => Promise<void>
): Promise<void> {
	const run = async () => {
		await ctx.caretLanding.showSelectionEnd();
		const { selection } = ctx;
		const from = selection.ownsRange
			? selection.focus && selection.cellLandingFor(selection.focus)
			: nativeFocus(ctx);
		if (from) await step(from);
	};
	return queueEndStep(ctx, run);
}

/** The browser selection's moving end, in whichever block the step before left it. */
function nativeFocus(ctx: PageStepContext): SelectionPoint | null {
	const live = readNativeSelection();
	const root = ctx.getEditorRoot();
	return live && root && readDomPoint(root, live.focus.node, live.focus.offset);
}

/** Moves the browser selection's focus inside `el` to raw `raw`, for a key the editor takes over
 *  inside one block, and shows it. */
export function extendWithinBlock(
	ctx: Pick<KeyboardExtendContext, 'caretWriter' | 'caretLanding'>,
	el: HTMLElement,
	raw: number
): void {
	if (ctx.caretWriter.extendSelectionToRaw(el, raw)) void ctx.caretLanding.showSelectionEnd();
}

/** A row step out of a table: the focus goes to the start of the first line after it or the last
 *  line before it, past the leaves a vertical move passes over. */
function extendOutOfTable(
	ctx: KeyboardExtendContext,
	el: HTMLElement,
	cellPath: number[],
	direction: 'backward' | 'forward'
): boolean {
	const doc = ctx.getDoc();
	const leaf =
		direction === 'forward'
			? firstOpaqueLeafAfter(doc, ctx.reading, cellPath)
			: lastOpaqueLeafBefore(doc, ctx.reading, cellPath);
	if (!leaf || !enterFromCaret(ctx, el, cellPath)) return false;
	void moveFocusTo(ctx, { path: leaf, offset: 0 });
	return true;
}

/** Extends focus to the document edge; a transparent edge leaf is bypassed for the nearest
 *  text-bearing one, as the one-step extension does. */
export function extendFocusToDocEdge(
	ctx: KeyboardExtendContext,
	currentBlockEl: HTMLElement,
	currentBlockPath: number[],
	to: 'start' | 'end'
): boolean {
	const doc = ctx.getDoc();
	const reading = ctx.reading;
	const edge =
		to === 'start' ? firstCaretLeaf(doc, [0]) : lastCaretLeaf(doc, [doc.children.length - 1]);
	if (!edge) return false;

	const target = passesOver(doc, reading, edge)
		? to === 'start'
			? firstNonTransparentLeafFrom(doc, reading, edge)
			: lastNonTransparentLeafFrom(doc, reading, edge)
		: edge;
	if (!target) return false;
	if (!enterFromCaret(ctx, currentBlockEl, currentBlockPath)) return false;

	const offset = to === 'end' ? leafOffsetEnd(doc, target) : 0;
	void moveFocusTo(ctx, { path: target, offset });
	return true;
}

/** Selects the entire document as a cross-block range (the second Ctrl+A). */
export function selectWholeDocument(
	selection: SelectionState,
	doc: Document,
	park: RangeCaretDeps
): boolean {
	// Not the caret-reachable order: the range has to cover a closed container's hidden body, so
	// that a delete or a copy of the whole document takes it too.
	const first = firstPath(doc);
	const last = lastPath(doc);
	if (!first || !last) return false;
	const lastOffset = leafOffsetEnd(doc, last);
	selection.enterCrossBlock({ path: first, offset: 0 }, { path: last, offset: lastOffset });

	// A one-block document has no cross-block range to paint and `enterCrossBlock` refuses it,
	// so select natively; otherwise a second Ctrl+A would deselect.
	if (!selection.isCustomRendered) {
		selection.collapse();
		const blockEl = park.getBlockElByPath(first);
		if (blockEl) {
			blockEl.focus({ preventScroll: true });
			applySingleBlockRange(park.caretWriter, blockEl, 0, lastOffset);
		}
		return true;
	}

	// A table end names the table block, whose wrapper holds no caret, so the caret goes in the cell.
	parkRangeCaret(selection, (point) => selection.cellLandingFor(point), park);
	return true;
}

// ── Shift+Click ────────────────────────────────────────────────────────────

/** Shift+click: extends the range, or grows one from a widget selected whole or the browser's caret,
 *  else `standInCaret`. False in the browser caret's own block, where its Shift+click makes it. */
export function handleShiftClick(
	selection: SelectionState,
	writer: CaretWriter,
	clickedBlockEl: HTMLElement,
	clickedBlockPath: number[],
	clickedX: number,
	clickedY: number,
	previouslyFocusedBlockEl: HTMLElement | null,
	previouslyFocusedBlockPath: number[] | null,
	standInCaret: SelectionPoint | null
): boolean {
	// While a widget is selected whole there is no caret to grow from, so the widget is the
	// anchor, its span read before the click ends that selection.
	const widget = selection.widgetRange();
	selection.clearWidget();
	const clickOffset = offsetFromViewportPoint(clickedBlockEl, clickedX, clickedY);
	if (clickOffset === null) return false;
	const focusPoint: SelectionPoint = { path: clickedBlockPath.slice(), offset: clickOffset };

	if (selection.ownsRange) {
		const anchor = selection.anchor;
		selection.extendFocus(focusPoint);
		// Folded back into the anchor's block, the range is the browser's again (G1.170).
		if (!selection.ownsRange && anchor && pathsEqual(anchor.path, focusPoint.path))
			applySingleBlockRange(writer, clickedBlockEl, anchor.offset, focusPoint.offset);
		return true;
	}

	if (widget) {
		const anchor = widgetShiftAnchor(widget, focusPoint);
		if (comparePaths(anchor.path, focusPoint.path) === 0) {
			applySingleBlockRange(writer, clickedBlockEl, anchor.offset, focusPoint.offset);
			return true;
		}
		enterRangeAtPress(selection, writer, clickedBlockEl, anchor, focusPoint);
		return true;
	}

	const nativeAnchor = previouslyFocusedBlockEl
		? readCaretOfBlock(previouslyFocusedBlockEl, previouslyFocusedBlockPath)
		: null;
	const anchor = nativeAnchor ?? standInCaret;
	if (!anchor) return false;

	if (comparePaths(anchor.path, focusPoint.path) === 0) {
		if (nativeAnchor) return false;
		applySingleBlockRange(writer, clickedBlockEl, anchor.offset, focusPoint.offset);
		return true;
	}

	enterRangeAtPress(selection, writer, clickedBlockEl, anchor, focusPoint);
	return true;
}

/** A range across blocks from `anchor` to a press, with a collapsed caret at the press for paste
 *  dispatch (see `enterCrossBlockFromKeyboard`) and focus on the pressed block. */
function enterRangeAtPress(
	selection: SelectionState,
	writer: CaretWriter,
	pressedBlockEl: HTMLElement,
	anchor: SelectionPoint,
	press: SelectionPoint
): void {
	selection.enterCrossBlock(anchor, press);
	applyCollapsedCaret(writer, pressedBlockEl, press);
	// The handled press cancels the browser's focus move, and reading mode declines the caret
	// that would otherwise carry focus there.
	pressedBlockEl.focus({ preventScroll: true });
}

/** The edge of a selected widget a shift-click grows from: the one away from the click, so the
 *  range covers the widget and everything up to the click. */
function widgetShiftAnchor(widget: SelectedWidgetRange, press: SelectionPoint): SelectionPoint {
	const order = comparePaths(press.path, widget.path);
	const pressAfter = order > 0 || (order === 0 && press.offset > widget.start);
	return { path: widget.path.slice(), offset: pressAfter ? widget.start : widget.end };
}

// ── Internal ───────────────────────────────────────────────────────────────

/** The browser's caret in `blockEl`, on its cell's path: a cell caret read on the table's path
 *  would look like a cell index to the endpoint snap. */
function readCaretOfBlock(blockEl: HTMLElement, path: number[] | null): SelectionPoint | null {
	const anchorPath = findCellPathForElement(blockEl) ?? path;
	return anchorPath && readNativeCaretInBlock(blockEl, anchorPath);
}

/** Starts at the edge leaf itself and steps inward, unlike `nextCaretPath` and
 *  `previousCaretPath`, which step away from their start. */
function firstNonTransparentLeafFrom(
	doc: Document,
	reading: ArrivalReading,
	startPath: number[]
): number[] | null {
	if (!passesOver(doc, reading, startPath)) return startPath;
	return firstOpaqueLeafAfter(doc, reading, startPath);
}

function lastNonTransparentLeafFrom(
	doc: Document,
	reading: ArrivalReading,
	startPath: number[]
): number[] | null {
	if (!passesOver(doc, reading, startPath)) return startPath;
	return lastOpaqueLeafBefore(doc, reading, startPath);
}

function leafOffsetEnd(doc: Document, path: number[]): number {
	const node = nodeAt(doc, path);
	if (!node || !('raw' in node) || typeof node.raw !== 'string') return 0;
	// raw includes a trailing newline; the cursor works in display space.
	return displayLength(node.raw);
}
