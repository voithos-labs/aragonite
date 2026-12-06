/**
 * The editor's one writer of the native selection (`docs/design/selection.md`). Every write and
 * clear goes through `createCaretWriter`, which checks each endpoint, writes a caret only where
 * something shows it, remembers the caret it wrote, and asks the drawn caret to repaint.
 */

import {
	type DomPosition,
	arrivalRawStart,
	caretPointAtRaw,
	clampToReachableRaw,
	containerDomTextLength,
	markerPrefixLength,
	endOfContents,
	walkOffsetOfRaw,
	nearSideOfRunEndingAt,
	rawOfWalkOffset,
	rawOffsetAt
} from './offsets';
import { assertInvariant, devWarn } from '@voithos-labs/aragonite/dev-checks';
import { checkCaretBeforeBreak } from '../invariants/caret-before-break';
import { checkCaretOutsideLineEndingPair } from '../invariants/line-ending-pairs';
import { checkLineReadRestored } from '../invariants/line-read-restores';
import { checkCaretPaints } from '../invariants/caret-paints';
import { caretSpotOf, visibleTextAtSameOffset } from './caret-spot';
import { checkWidgetLaysOutInline } from '../invariants/widget-lays-out-inline';
import { splitsLineEndingPair } from '../core/line-ending-pairs';
import {
	hiddenSuffixLength,
	markerPrefixOf,
	markerHidingMode,
	mayBeOffCanonical,
	widgetTouching
} from './painted';
import { checkMotionDecided } from '../invariants/motion-decided';
import { hidesDelimitersAtCaret } from '../presentation-mode';

/** How a caret write treats its offset: `reachable` moves it onto a position the mode lets a caret
 *  sit at (never behind a hidden marker run); `exact` writes it as given. */
export type CaretClamp = 'reachable' | 'exact';

/**
 * The editor's one writer of the native selection, built once per editor. Every write and clear
 * calls `onWrite` after it lands, which asks the drawn caret to repaint; a refused write calls
 * nothing. Methods return false when refused, as a caret nothing would show is (G1.159), leaving
 * the selection where it was.
 */
export interface CaretWriter {
	/** A collapsed caret at raw `raw` in `el`, past a marker prefix (Chromium bounces one before
	 *  it); reading mode (`declinesCaret`) drops the selection instead. */
	placeCaretAtRaw(el: HTMLElement, raw: number, placement: CaretPlacement): boolean;
	/** A caret at the reachable offset nearest raw `raw` that nothing shows, which a selected
	 *  widget keeps for input to arrive at: it stands among hidden markers too. */
	placeUnshownCaret(el: HTMLElement, raw: number): boolean;
	/** Raw `[anchor, focus]` in `el`, backward when the focus comes first; an endpoint at raw 0
	 *  behind a marker prefix lands after the span, as a caret does. */
	selectRawRange(el: HTMLElement, anchor: number, focus: number): boolean;
	/** Moves the live selection's focus to raw `raw` in `el`, keeping its anchor (one inside a CRLF
	 *  pair moves before it). */
	extendSelectionToRaw(el: HTMLElement, raw: number): boolean;
	/** `el`'s content past its marker prefix and short of a hidden structural suffix (the first
	 *  Ctrl+A, a triple click). With no content, from raw 0's caret to a placeholder `<br>`. */
	selectSurfaceContent(el: HTMLElement): boolean;
	/** The nodes `range` already spans, as a node-level writer holds them (a widget whole). */
	selectDomRange(range: Range): boolean;
	/** Moves a collapsed caret the browser left where the editor never puts one (inside a widget, on
	 *  a hidden run's far side, inside a CRLF pair, arrived before a `:::` title) to where it would. */
	canonicalizeCaret(el: HTMLElement): boolean;
	/** A Shift key's step (a character or a word) is about to move the selection in `el`, by the
	 *  editor or by the browser; the next look at the selection reads where it took the start. */
	noteStep(el: HTMLElement): void;
	/** Whether raw `start`, a selection's start before a `:::` row's title in `el`, got there by a
	 *  caret standing there or by steps, not by an arrival: ArrowLeft over it rests there only then. */
	stepsLeftStartAt(el: HTMLElement, start: number): boolean;
	/** Writes this writer's own caret in `el` again, where it stands, after something beside it
	 *  shows or hides: WebKit keeps a caret resolved against the layout it was placed in. */
	rewriteCaret(el: HTMLElement): boolean;
	/** Moves the caret to its visual line's left or right edge, what macOS's Cmd+Arrow does, for
	 *  an edge site that places the caret where the browser won't. */
	moveCaretToLineEdge(side: 'start' | 'end'): boolean;
	/** Moves the selection's focus to its visual line's edge, keeping the anchor: Cmd+Shift+Arrow. */
	extendToLineEdge(side: 'start' | 'end'): boolean;
	/** Whether the selection's focus ends its visual line as the browser shows it, which a soft
	 *  wrap's one DOM position can't say. A read: nothing is written. Null with no caret. */
	focusEndsLine(): boolean | null;
	/** Drops the native selection: a gap caret or a whole-block range holds none. */
	clear(): void;
	/** Whether the live selection is the collapsed caret this writer last wrote, unmoved. */
	holdsWrittenCaret(): boolean;
	/** A caret key the editor decided wrote its selection; a different one at the next
	 *  `selectionchange` or keydown means the browser's move ran too (G1.163). */
	noteDecidedMotion(): void;
	/** Checks and ends the decided key's record; the `selectionchange` and the next keydown call it. */
	checkDecidedMotion(): void;
	/** Ends the record unchecked, for a press, which moves the caret itself. */
	forgetDecidedMotion(): void;
}

export interface CaretPlacement {
	clamp: CaretClamp;
	/** Writes a spot that ends one line and opens the next (text before a widget opening a wrapped
	 *  line) on the later line. */
	line?: 'later';
}

/** `declinesCaret` answers true where no caret may stand (reading mode), noting the point if it
 *  wants it. */
export function createCaretWriter(
	onWrite: () => void,
	declinesCaret: (el: HTMLElement, raw: number) => boolean
): CaretWriter {
	// The editor's own caret stands wherever it put it; only a caret the browser moved is moved.
	let written: DomPosition | null = null;
	// Whether `written` is a caret nothing shows, which no marker showing or hiding writes again.
	let unshown = false;
	// The selection a decided caret key wrote, as the browser holds it, until it is checked.
	let decided: { anchor: DomPosition; focus: DomPosition } | null = null;
	// The `:::` row the last caret stood on at or before its title's start, and where that caret or
	// steps from it left the selection's start; a path, since a renamed row is drawn in a new element.
	let rowEntered: { path: string; start: number } | null = null;
	// The selection's start on a row before a Shift key's step, until a look at the selection reads it.
	let stepFrom: { path: string | null; start: number } | null = null;

	// Every pass, since a row drawn again under the same path is a new element; a repeat is a no-op.
	function enterRow(el: HTMLElement | null, start: number): void {
		el?.addEventListener('focusout', leaveRow, { once: true });
		const path = el && blockPathOf(el);
		rowEntered = path === null ? null : { path, start };
	}

	function recordOn(el: HTMLElement): { start: number } | null {
		return rowEntered?.path === blockPathOf(el) ? rowEntered : null;
	}

	// A step that moved the selection's start keeps the row's record from a start it held, or from the
	// title; any other move of that start leaves the record behind, so it reads as an arrival.
	function settleStep(el: HTMLElement): void {
		const step = stepFrom;
		stepFrom = null;
		const to = step?.path === blockPathOf(el) ? selectionStartIn(el) : null;
		if (!step || to === null || to === step.start) return;
		const floor = arrivalRawStart(el);
		const held = step.start >= floor || recordOn(el)?.start === step.start;
		enterRow(to <= floor && held ? el : null, to);
	}

	// Focus coming back by Tab or a script is an arrival again, wherever the caret stood. The window
	// losing focus leaves the row focused, and its caret comes back where it was.
	function leaveRow(e: Event): void {
		const row = e.currentTarget as HTMLElement;
		if (row !== row.ownerDocument.activeElement) rowEntered = null;
		else row.addEventListener('focusout', leaveRow, { once: true });
	}

	// A caret the browser left before a row's title arrived there unless the last caret stood on that
	// row at or before the title's start (`docs/design/caret-placement.md` § 3); it goes to the start.
	function movesArrivalOffRowName(el: HTMLElement, caret: DomPosition, own: boolean): boolean {
		const floor = arrivalRawStart(el);
		if (floor === 0) {
			rowEntered = null;
			return false;
		}
		const raw = rawOffsetAt(el, caret.node, caret.offset);
		const arrived = raw < floor && !own && !recordOn(el);
		enterRow(arrived || raw <= floor ? el : null, arrived ? floor : raw);
		if (!arrived) return false;
		const point = caretPointAtRaw(el, floor);
		return writeSelection(point, point, el);
	}

	// A caret goes only where something shows it (`docs/design/caret-placement.md` § 3).
	function writeSelection(
		anchor: DomPosition,
		focus: DomPosition,
		el: HTMLElement | null
	): boolean {
		if (el && anchor.node === focus.node && anchor.offset === focus.offset) {
			const spot = caretSpotOf(el, focus);
			assertInvariant('widget-lays-out-inline', () => checkWidgetLaysOutInline(el, focus));
			// Focus decides which markers hide (an empty block's chrome); before it, G1.33 judges at focusin.
			if (spot === 'none' && el.contains(document.activeElement)) {
				const text = visibleTextAtSameOffset(el, focus);
				if (!text) {
					assertInvariant('caret-paints', () => checkCaretPaints(el, focus));
					return false;
				}
				anchor = focus = text;
			}
		}
		assertInvariant(
			'caret-before-break',
			() => checkCaretBeforeBreak(anchor) ?? checkCaretBeforeBreak(focus)
		);
		assertInvariant(
			'caret-in-line-ending-pair',
			() => checkCaretOutsideLineEndingPair(anchor) ?? checkCaretOutsideLineEndingPair(focus)
		);
		const sel = window.getSelection();
		if (!sel) return false;
		try {
			sel.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
		} catch (error) {
			// A point past its node's end, or a node out of the document: the caret stays where it was.
			devWarn('caret-write', 'the browser refused a caret write', { anchor, focus, error });
			return false;
		}
		written =
			sel.isCollapsed && sel.focusNode ? { node: sel.focusNode, offset: sel.focusOffset } : null;
		unshown = false;
		// A later write of the editor's own supersedes a decided key's record.
		decided = null;
		onWrite();
		return true;
	}

	// The browser finds the line's edge and keeps which side of a soft wrap it shows the caret on,
	// which writing its landing again would drop, so the landing is only checked and recorded.
	function modifyToLineEdge(alter: 'move' | 'extend', side: 'start' | 'end'): boolean {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return false;
		sel.modify(alter, side === 'start' ? 'left' : 'right', 'lineboundary');
		const { anchorNode, focusNode } = sel;
		if (!anchorNode || !focusNode) return false;
		const anchor = { node: anchorNode, offset: sel.anchorOffset };
		const focus = { node: focusNode, offset: sel.focusOffset };
		// A landing the editor never writes (inside a CRLF pair, past a hidden run) moves to its spot.
		const el = editableHolding(focusNode);
		const spot = el && canonicalCaretPoint(el, focus.node, focus.offset);
		if (spot) return writeSelection(sel.isCollapsed ? spot : anchor, spot, el);
		written = sel.isCollapsed ? focus : null;
		unshown = false;
		decided = null;
		onWrite();
		return true;
	}

	// To the line's end and back: a caret the move left alone already ended its line. A range isn't
	// asked: an extend there and back moves the column WebKit's next Shift+arrow keeps.
	function focusEndsLine(): boolean | null {
		const sel = window.getSelection();
		const node = sel?.focusNode;
		if (!sel || !node || !sel.isCollapsed) return null;
		const offset = sel.focusOffset;
		sel.modify('move', 'forward', 'lineboundary');
		if (sel.focusNode === node && sel.focusOffset === offset) return true;
		sel.modify('move', 'backward', 'lineboundary');
		const back = { node: sel.focusNode, offset: sel.focusOffset };
		assertInvariant('line-read-restores-focus', () =>
			checkLineReadRestored({ node, offset }, back)
		);
		if (back.node !== node || back.offset !== offset) sel.collapse(node, offset);
		return false;
	}

	function selectRawRange(el: HTMLElement, anchor: number, focus: number): boolean {
		return writeSelection(caretPointAtRaw(el, anchor), caretPointAtRaw(el, focus), el);
	}

	function clear(): void {
		const sel = window.getSelection();
		if (!sel) return;
		sel.removeAllRanges();
		written = null;
		unshown = false;
		decided = null;
		onWrite();
	}

	return {
		placeCaretAtRaw(el, raw, { clamp, line }) {
			if (declinesCaret(el, raw)) {
				clear();
				return false;
			}
			const at = clamp === 'reachable' ? clampToReachableRaw(el, Math.max(0, raw)) : raw;
			const text = caretPointAtRaw(el, at);
			const point = (line === 'later' && beforeWidgetOf(el, text)) || text;
			return writeSelection(point, point, el);
		},
		placeUnshownCaret(el, raw) {
			if (declinesCaret(el, raw)) {
				clear();
				return false;
			}
			const point = caretPointAtRaw(el, clampToReachableRaw(el, Math.max(0, raw)));
			// No editable is named, so the write skips the rule that something shows the caret.
			unshown = writeSelection(point, point, null);
			return unshown;
		},
		selectRawRange,
		extendSelectionToRaw(el, raw) {
			const sel = window.getSelection();
			if (!sel || sel.rangeCount === 0 || sel.anchorNode === null) return false;
			const anchor = { node: sel.anchorNode, offset: sel.anchorOffset };
			// An anchor the browser parked inside a CRLF pair reads as before it, and is kept there.
			if (anchor.node instanceof Text && splitsLineEndingPair(anchor.node.data, anchor.offset)) {
				anchor.offset--;
			}
			return writeSelection(anchor, caretPointAtRaw(el, raw), el);
		},
		selectSurfaceContent(el) {
			const suffix = hiddenSuffixLength(el);
			const contentLength = containerDomTextLength(el) - markerPrefixLength(el) - suffix;
			if ((markerPrefixOf(el) || suffix > 0) && contentLength > 0) {
				return selectRawRange(el, 0, contentLength);
			}
			return writeSelection(caretPointAtRaw(el, 0), endOfContents(el), el);
		},
		selectDomRange(range) {
			return writeSelection(
				{ node: range.startContainer, offset: range.startOffset },
				{ node: range.endContainer, offset: range.endOffset },
				editableHolding(range.endContainer)
			);
		},
		canonicalizeCaret(el) {
			settleStep(el);
			const caret = liveCaretIn(el);
			if (!caret) return false;
			const own = written?.node === caret.node && written.offset === caret.offset;
			if (movesArrivalOffRowName(el, caret, own)) return true;
			if (own) return false;
			written = null;
			const target = canonicalCaretPoint(el, caret.node, caret.offset);
			return target !== null && writeSelection(target, target, el);
		},
		noteStep(el) {
			const start = arrivalRawStart(el) > 0 ? selectionStartIn(el) : null;
			stepFrom = start === null ? null : { path: blockPathOf(el), start };
		},
		stepsLeftStartAt(el, start) {
			settleStep(el);
			return recordOn(el)?.start === start;
		},
		rewriteCaret(el) {
			const caret = liveCaretIn(el);
			// Only the editor's own caret: one the browser left is `canonicalizeCaret`'s to judge.
			if (!caret || written?.node !== caret.node || written.offset !== caret.offset) return false;
			return !unshown && writeSelection(caret, caret, el);
		},
		moveCaretToLineEdge(side) {
			return modifyToLineEdge('move', side);
		},
		extendToLineEdge(side) {
			return modifyToLineEdge('extend', side);
		},
		focusEndsLine,
		clear,
		holdsWrittenCaret() {
			const sel = window.getSelection();
			if (!sel?.isCollapsed || !written) return false;
			return written.node === sel.focusNode && written.offset === sel.focusOffset;
		},
		noteDecidedMotion() {
			const sel = window.getSelection();
			decided =
				sel?.anchorNode && sel.focusNode
					? {
							anchor: { node: sel.anchorNode, offset: sel.anchorOffset },
							focus: { node: sel.focusNode, offset: sel.focusOffset }
						}
					: null;
		},
		forgetDecidedMotion() {
			decided = null;
		},
		checkDecidedMotion() {
			if (!decided) return;
			const wrote = decided;
			decided = null;
			assertInvariant('caret-motion-decided', () =>
				checkMotionDecided(wrote, window.getSelection())
			);
		}
	};
}

/** The element position before the widget a text position ends at, the same raw offset on the
 *  widget's line; null where no widget follows. */
function beforeWidgetOf(el: HTMLElement, at: DomPosition): DomPosition | null {
	if (!(at.node instanceof Text) || at.offset !== at.node.length) return null;
	const widget = widgetTouching(el, at.node, at.offset);
	const parent = widget?.parentNode;
	if (!widget || !parent) return null;
	return { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, widget) };
}

/** The `data-block-path` of the block `el` draws, or null outside one. */
function blockPathOf(el: HTMLElement): string | null {
	return el.closest('[data-block-path]')?.getAttribute('data-block-path') ?? null;
}

/** The focused element holding `node`, for a write that names no element: a caret's editable. */
function editableHolding(node: Node): HTMLElement | null {
	const active = document.activeElement;
	return active instanceof HTMLElement && active.contains(node) ? active : null;
}

/** The raw offset where the browser's selection starts, when both its ends sit inside `el`. */
function selectionStartIn(el: HTMLElement): number | null {
	const sel = window.getSelection();
	const { anchorNode, focusNode } = sel ?? {};
	if (!sel || !anchorNode || !focusNode || !el.contains(anchorNode) || !el.contains(focusNode)) {
		return null;
	}
	const anchor = rawOffsetAt(el, anchorNode, sel.anchorOffset);
	return Math.min(anchor, rawOffsetAt(el, focusNode, sel.focusOffset));
}

/** The browser's collapsed caret, when it sits inside `el`. */
function liveCaretIn(el: HTMLElement): DomPosition | null {
	const sel = window.getSelection();
	const node = sel?.isCollapsed ? sel.focusNode : null;
	return node && el.contains(node) ? { node, offset: sel!.focusOffset } : null;
}

/** The raw offset a browser-left caret at `raw` belongs at: in a mode that never shows a hidden run,
 *  its far side becomes its near side, the same pixel, when content precedes the run on its line. */
function canonicalCaretRaw(el: HTMLElement, raw: number): number {
	const mode = markerHidingMode(el);
	if (mode === null || !hidesDelimitersAtCaret(mode)) return raw;
	const walk = walkOffsetOfRaw(el, raw);
	const near = nearSideOfRunEndingAt(el, walk, mode);
	return near === walk ? raw : rawOfWalkOffset(el, near);
}

/** Where the editor would put a collapsed caret the browser left at `(node, offset)`, or null when
 *  it already sits there. */
function canonicalCaretPoint(el: HTMLElement, node: Node, offset: number): DomPosition | null {
	if (!mayBeOffCanonical(el, node, offset)) return null;
	const target = caretPointAtRaw(el, canonicalCaretRaw(el, rawOffsetAt(el, node, offset)));
	return target.node === node && target.offset === offset ? null : target;
}
