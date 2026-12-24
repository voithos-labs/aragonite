/**
 * Bridges the browser's selection and `SelectionPoint`: the caret read as a raw-offset point, and
 * an `EditorSelection` restored through the caret writer. Callers provide the elements and paths;
 * nothing here walks the tree, and every offset conversion goes through `browser/offsets.ts`.
 */

import { cellPoint, type SelectionPoint, type EditorSelection } from './primitives';
import type { RestoreRoute, SelectionState } from './selection-state.svelte';
import type { BlockComponent } from '../block-component';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkPlacementEndsWidget } from '../invariants/placement-ends-widget';
import { rawOffsetAt } from '../browser/offsets';
import type { CaretWriter } from '../browser/caret-writer';
import { readNativeSelection } from '../browser/selection-read';
import { blockContentElAt, type BlockElLookup } from '../caret/block-el-lookup';
import { BLOCK_TEXT_SELECTOR } from '../caret/block-content-selector';
import { findBlockPathForElement, findCellPathForElement } from './path-lookup';

// ── Read native → SelectionPoint ────────────────────────────────────────────

/** Reads the caret inside `blockEl` as a raw-offset point; null when the caret is elsewhere. */
export function readNativeCaretInBlock(
	blockEl: HTMLElement,
	path: number[]
): SelectionPoint | null {
	if (document.activeElement !== blockEl) return null;
	const live = readNativeSelection();
	if (!live) return null;
	// In a backward selection the anchor sits at the range's end, so the range start would be the
	// moving focus; the real anchor is used whenever it lies inside the block.
	const useAnchor = !live.collapsed && blockEl.contains(live.anchor.node);
	const node = useAnchor ? live.anchor.node : live.range.startContainer;
	const nodeOffset = useAnchor ? live.anchor.offset : live.range.startOffset;
	return { path: path.slice(), offset: rawOffsetAt(blockEl, node, nodeOffset) };
}

/** Any live DOM position under `root` as a raw-offset point (a table cell's included); null
 *  outside every block's content. */
export function readDomPoint(root: HTMLElement, node: Node, offset: number): SelectionPoint | null {
	const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);
	const path = findCellPathForElement(el) ?? findBlockPathForElement(el);
	const contentEl = path ? blockContentElAt(root, path) : null;
	if (!path || !contentEl?.contains(node)) return null;
	return { path, offset: rawOffsetAt(contentEl, node, offset) };
}

// ── Apply SelectionPoint → native ───────────────────────────────────────────

/** Places a collapsed native caret at a `SelectionPoint`, clamped as `parkCaret` clamps: never
 *  behind a hidden marker run. */
export function applyCollapsedCaret(
	writer: CaretWriter,
	blockEl: HTMLElement,
	point: SelectionPoint
): void {
	writer.placeCaretAtRaw(blockEl, point.offset, { clamp: 'reachable' });
}

// A restore's caret; the restore's reveal policy decides the scroll.
function restoreCollapsedCaret(
	target: RestoreTarget,
	point: SelectionPoint,
	place: (blockEl: HTMLElement) => void
): boolean {
	const blockEl = target.getBlockElByPath(point.path);
	if (!blockEl) return false;
	place(blockEl);
	blockEl.focus({ preventScroll: true });
	return true;
}

/** Selects an editable element's whole content, past its marker prefix: the first Ctrl+A
 *  range and the triple-click one. */
export function applySurfaceContentRange(writer: CaretWriter, el: HTMLElement): void {
	writer.selectSurfaceContent(el);
}

/** Selects raw `[anchorOffset, focusOffset]` in one block, backward when the focus comes first. */
export function applySingleBlockRange(
	writer: CaretWriter,
	blockEl: HTMLElement,
	anchorOffset: number,
	focusOffset: number
): void {
	writer.selectRawRange(blockEl, anchorOffset, focusOffset);
}

/** The editor's one hidden input, outside every block, which takes focus and typed text for a
 *  held range neither of whose ends holds text. */
export interface HeldRangeInput {
	/** The mounted input, or null before the root mounts. */
	el(): HTMLElement | null;
	/** Moves focus into the input, over the range's end block; null while it isn't mounted. */
	park(): HTMLElement | null;
}

/** What parks the page's caret for a range the editor holds. */
export interface RangeCaretDeps {
	getBlockElByPath: BlockElLookup;
	caretWriter: CaretWriter;
	heldRangeInput: HeldRangeInput;
}

/** Parks the page's caret for a held range in its focus end if that holds text, else its anchor end,
 *  else in the hidden input: a phone's keyboard closes on a caret outside every editable. */
export function parkRangeCaret(
	selection: Pick<SelectionState, 'anchor' | 'focus'>,
	caretAt: (point: SelectionPoint) => SelectionPoint,
	deps: RangeCaretDeps
): boolean {
	for (const end of [selection.focus, selection.anchor]) {
		const point = end && caretAt(end);
		const el = point && deps.getBlockElByPath(point.path);
		if (!point || !el?.matches(BLOCK_TEXT_SELECTOR)) continue;
		applyCollapsedCaret(deps.caretWriter, el, point);
		el.focus({ preventScroll: true });
		return true;
	}
	deps.caretWriter.clear();
	return deps.heldRangeInput.park() !== null;
}

/** Keeps focus in the editor when its holder goes (a block windowed out, the hidden input left
 *  with no range), or it falls to <body>; the non-editable root syncs no native range. */
export function parkFocusOnEditorRoot(
	holder: HTMLElement | null,
	editorRoot: HTMLElement | null
): void {
	if (!holder || !editorRoot?.isConnected) return;
	// `preventScroll`: the focus call's own scroll would fight the scroll-into-view that mounts
	// the block.
	if (document.activeElement === holder) editorRoot.focus({ preventScroll: true });
}

// ── Selection read/restore ───────────────────────────────────────────────────

/** The editor's live selection, for every caller outside a gesture. A selected widget reads as its
 *  caret, ahead of the caret the browser briefly puts at its paragraph's start. */
export function readCurrentSelection(
	selectionState: SelectionState,
	blockRefs: (BlockComponent | undefined)[]
): EditorSelection | null {
	const widget = selectionState.widgetCaret();
	if (widget) return collapsedSelectionAt(widget.path, widget.offset);
	if (selectionState.ownsRange && selectionState.anchor && selectionState.focus) {
		return {
			anchor: copySelectionPoint(selectionState.anchor),
			focus: copySelectionPoint(selectionState.focus)
		};
	}
	for (let i = 0; i < blockRefs.length; i++) {
		const ref = blockRefs[i];
		if (!ref) continue;
		const pos = ref.getCursorPosition?.();
		if (pos) {
			const path = [i, ...pos.path];
			return nativeRangeInFocusedBlock(path) ?? collapsedSelectionAt(path, pos.offset);
		}
		const offset = ref.getCursorOffset();
		if (offset !== null && offset !== undefined) {
			return nativeRangeInFocusedBlock([i]) ?? collapsedSelectionAt([i], offset);
		}
	}
	return null;
}

function collapsedSelectionAt(path: number[], offset: number): EditorSelection {
	return { anchor: { path: path.slice(), offset }, focus: { path: path.slice(), offset } };
}

/** The focused block's native selection as distinct raw offsets, so a within-block range is not
 *  reported collapsed to the caret. Null when collapsed or outside the active block. */
function nativeRangeInFocusedBlock(path: number[]): EditorSelection | null {
	// An undo snapshot taken with no DOM keeps the caret offset alone.
	if (typeof document === 'undefined' || typeof window === 'undefined') return null;
	const active = document.activeElement;
	if (!(active instanceof HTMLElement)) return null;
	const live = readNativeSelection();
	if (!live || live.collapsed) return null;
	const { anchor, focus } = live;
	if (!active.contains(anchor.node) || !active.contains(focus.node)) return null;
	return {
		anchor: { path: path.slice(), offset: rawOffsetAt(active, anchor.node, anchor.offset) },
		focus: { path: path.slice(), offset: rawOffsetAt(active, focus.node, focus.offset) }
	};
}

// A restored table endpoint must keep `cellCoordinate`, or it skips the whole-row snap and the
// collapse into the cell; the two branches keep the union variant intact through undo.
export function copySelectionPoint(point: SelectionPoint): SelectionPoint {
	if (point.cellCoordinate) {
		return cellPoint(point.path, point.offset);
	}
	return { path: point.path.slice(), offset: point.offset };
}

/** What a restore writes into, beside the selection state. */
export interface RestoreTarget {
	selectionState: SelectionState;
	getBlockElByPath: (path: number[]) => HTMLElement | null;
	/** Where the caret goes for an endpoint: the leaf a caret can sit in, never a hidden one. */
	caretAt: (point: SelectionPoint) => SelectionPoint;
	heldRangeInput: HeldRangeInput;
	caretWriter: CaretWriter;
	/** Puts a caret down through its block's own landing, which opens the source of a widget the
	 *  offset falls inside; false where the block has none, leaving it to the caret write. */
	landCaret: (point: SelectionPoint) => boolean;
}

/** Restores an `EditorSelection` to the DOM in one `SelectionState` batch, so the single
 *  notification carries the final selection. False when the target is not mounted. */
export function applySelectionToDom(selection: EditorSelection, target: RestoreTarget): boolean {
	let placed = false;
	target.selectionState.batch(() => {
		placed = placeRestoredSelection(selection, target);
		assertInvariant('placement-ends-widget', () =>
			checkPlacementEndsWidget(target.selectionState.widget)
		);
		// Announced explicitly: a restore onto an already clear state changes no field of the
		// selection state and still moves the caret that subscribers read back.
		target.selectionState.announceSelection();
	});
	return placed;
}

function placeRestoredSelection(selection: EditorSelection, target: RestoreTarget): boolean {
	const { selectionState, getBlockElByPath, caretWriter: writer } = target;
	// Classify before touching state, so a single-block restore never passes through a transient
	// cross-block state (`enterCrossBlock` then `clear`).
	const route = selectionState.restoreRoute(selection.anchor, selection.focus);

	if (route === 'collapsed') {
		selectionState.clear();
		const caret = target.caretAt(selection.anchor);
		return restoreCollapsedCaret(target, caret, (blockEl) => {
			if (!target.landCaret(caret)) applyCollapsedCaret(writer, blockEl, caret);
		});
	}

	if (route === 'whole-block') {
		holdRestoredRange(selectionState, selection, route);
		return parkRangeCaret(selectionState, target.caretAt, target);
	}

	// No cell translation here: a same-path pair inside a table routes to the overlay, so every
	// pair reaching this branch is a character range on a text leaf.
	if (route === 'single-block') {
		selectionState.clear();
		const blockEl = getBlockElByPath(selection.anchor.path);
		if (!blockEl) return false;
		applySingleBlockRange(writer, blockEl, selection.anchor.offset, selection.focus.offset);
		blockEl.focus({ preventScroll: true });
		return true;
	}

	// The overlay paints the range; the parked caret gives paste and key events a target, since
	// Chromium otherwise routes paste to <body>, and opens no source around it.
	holdRestoredRange(selectionState, selection, route);
	return parkRangeCaret(selectionState, target.caretAt, target);
}

/** Holds a restored range in the selection state, writing nothing of the browser's. */
export function holdRestoredRange(
	selectionState: SelectionState,
	{ anchor, focus }: EditorSelection,
	route: RestoreRoute
): void {
	if (route !== 'whole-block') return selectionState.enterCrossBlock(anchor, focus);
	const whole = { path: anchor.path.slice(), wholeBlock: true as const };
	selectionState.enterCrossBlock(whole, whole);
}
