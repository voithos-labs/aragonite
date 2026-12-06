/**
 * What sits under a viewport point: the element there, and the caret offset inside one element.
 * The browser finds the DOM position and `offsets.ts`'s walk does the arithmetic, so an atomic
 * widget and a leading marker prefix count here exactly as they do for a live caret read. A range
 * the editor paints can take the mouse for its drag (`selection/range-drag.ts`); every read here
 * looks through that paint to what it covers.
 */

import { rawOffsetAt } from './offsets';

/** Set on each rect of a range's paint that takes the mouse, a drag source of its own. */
export const RANGE_DRAG_ATTR = 'data-range-drag';

/** Set on an editor root while its paint lets the pointer through; the overlay's stylesheet reads
 *  it. */
export const POINTER_THROUGH_ATTR = 'data-pointer-through';

/** Set on the block host under a range's paint that the mouse rests on: it shows its drag handle
 *  as a hovered host does (`BlockHost.svelte`). */
export const PAINT_HOVER_ATTR = 'data-paint-hover';

// The editor roots whose paint takes the mouse, so a read with none on the page costs nothing more.
const dragRoots = new Set<Element>();

/** Counts `root`'s paint as taking the mouse; the returned call stops counting it. */
export function countDragPaint(root: Element): () => void {
	dragRoots.add(root);
	return () => void dragRoots.delete(root);
}

/** `read`, asked while every painting root lets the pointer through: a hit test honours
 *  `pointer-events`, so it would otherwise find the paint, not the text under it. */
function underPaint<T>(read: () => T): T {
	if (dragRoots.size === 0) return read();
	const shut = [...dragRoots].filter((root) => !root.hasAttribute(POINTER_THROUGH_ATTR));
	for (const root of shut) root.setAttribute(POINTER_THROUGH_ATTR, '');
	try {
		return read();
	} finally {
		for (const root of shut) root.removeAttribute(POINTER_THROUGH_ATTR);
	}
}

/** The topmost element at a viewport point; null where nothing is there, or where the document
 *  lays nothing out (jsdom has no `elementFromPoint`). */
export function elementAtPoint(doc: Document, clientX: number, clientY: number): Element | null {
	if (typeof doc.elementFromPoint !== 'function') return null;
	return underPaint(() => doc.elementFromPoint(clientX, clientY));
}

/** Every element at a viewport point, topmost first; empty where the document lays nothing out. */
export function elementsAtPoint(doc: Document, clientX: number, clientY: number): Element[] {
	if (typeof doc.elementsFromPoint !== 'function') return [];
	return underPaint(() => doc.elementsFromPoint(clientX, clientY));
}

/** The caret offset in `el` nearest a viewport point, clamped into `el`'s box first so a click on
 *  the frame still names one. Null where `el` holds no text. */
export function caretOffsetAtPoint(
	el: HTMLElement,
	clientX: number,
	clientY: number
): number | null {
	const probe = clampPointIntoBox(el.getBoundingClientRect(), clientX, clientY);
	return offsetFromViewportPoint(el, probe.x, probe.y);
}

/** A viewport point handed to a plugin's `caret`, which turns itself into an offset in an element
 *  of the plugin's own, moved first onto the box its text paints in (a centred formula's). */
export function viewportPointAt(clientX: number, clientY: number) {
	return {
		x: clientX,
		y: clientY,
		offsetIn(el: HTMLElement) {
			const ink = inkBox(el);
			const at = ink ? clampPointIntoBox(ink, clientX, clientY) : { x: clientX, y: clientY };
			return caretOffsetAtPoint(el, at.x, at.y);
		}
	};
}

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

// The elements holding `el`'s text, their boxes joined; null where none of them is laid out.
function inkBox(el: HTMLElement): Box | null {
	const ink = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
	const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const box = node.parentElement?.getBoundingClientRect();
		if (!box || box.width === 0 || box.height === 0) continue;
		ink.left = Math.min(ink.left, box.left);
		ink.top = Math.min(ink.top, box.top);
		ink.right = Math.max(ink.right, box.right);
		ink.bottom = Math.max(ink.bottom, box.bottom);
	}
	return ink.left === Infinity ? null : ink;
}

/**
 * The exact counterpart: null for a point outside `el`, which a hit test must decline rather
 * than round into the nearest offset. A point inside `el` is first moved level with its lines.
 */
export function offsetFromViewportPoint(
	blockEl: HTMLElement,
	clientX: number,
	clientY: number
): number | null {
	// The browser answers a point beside an element with an offset inside it, so ask only inside.
	if (!isInside(blockEl.getBoundingClientRect(), clientX, clientY)) return null;
	const at = caretPositionInElement(blockEl, clientX, clientY);
	if (!at || !blockEl.contains(at.node)) return null;
	return rawOffsetAt(blockEl, at.node, at.offset);
}

/** Set on an editor root while a point the editor computed is read; `editor.css` lets the pointer
 *  through the toolbar and the handles floating over the text then. */
export const CHROME_THROUGH_ATTR = 'data-chrome-through';

/** `offsetFromViewportPoint` for a point the editor computed, not one a pointer pressed: the text
 *  under the selection toolbar is still the text there. */
export function offsetUnderChrome(
	blockEl: HTMLElement,
	clientX: number,
	clientY: number
): number | null {
	const root = blockEl.closest('.editor');
	root?.setAttribute(CHROME_THROUGH_ATTR, '');
	try {
		return offsetFromViewportPoint(blockEl, clientX, clientY);
	} finally {
		root?.removeAttribute(CHROME_THROUGH_ATTR);
	}
}

/** The DOM position a press at this point lands on, asked level with `el`'s lines when the point
 *  is inside it; the position may lie outside `el`. */
export function caretPositionInElement(
	el: HTMLElement,
	clientX: number,
	clientY: number
): { node: Node; offset: number } | null {
	return browserCaretAtPoint(el.ownerDocument, clientX, levelWithLines(el, clientX, clientY));
}

/** Whether a point inside `el`'s box lies above its first line or below its last, in the padding
 *  where Mac and Linux would place a press at that line's start or end. */
export function isInPaddingRow(el: HTMLElement, clientX: number, clientY: number): boolean {
	const box = el.getBoundingClientRect();
	if (!isInside(box, clientX, clientY)) return false;
	const band = linesBandOf(el, box);
	return band !== null && (clientY < band.top || clientY > band.bottom);
}

/** The browser's own hit test: `caretRangeFromPoint` on Chromium and WebKit,
 *  `caretPositionFromPoint` as the Firefox fallback. */
function browserCaretAtPoint(
	doc: Document,
	clientX: number,
	clientY: number
): { node: Node; offset: number } | null {
	return underPaint(() => caretAt(doc, clientX, clientY));
}

function caretAt(
	doc: Document,
	clientX: number,
	clientY: number
): { node: Node; offset: number } | null {
	const rangeFromPoint = (
		doc as Document & {
			caretRangeFromPoint?: (x: number, y: number) => Range | null;
		}
	).caretRangeFromPoint?.(clientX, clientY);
	if (rangeFromPoint) {
		return { node: rangeFromPoint.startContainer, offset: rangeFromPoint.startOffset };
	}
	const posFromPoint = (
		doc as Document & {
			caretPositionFromPoint?: (
				x: number,
				y: number
			) => { offsetNode: Node; offset: number } | null;
		}
	).caretPositionFromPoint?.(clientX, clientY);
	return posFromPoint ? { node: posFromPoint.offsetNode, offset: posFromPoint.offset } : null;
}

/** A point one pixel inside `rect`, so the topmost element there is the box's own content. */
export function clampPointIntoBox(rect: Box, x: number, y: number): { x: number; y: number } {
	return {
		x: clamp(x, rect.left + 1, rect.right - 1),
		y: clamp(y, rect.top + 1, rect.bottom - 1)
	};
}

// Mac and Linux answer a point above the first line's letters or below the last's with that line's
// start or end, even inside its leading, so the point is asked no further out than a line's middle.
function levelWithLines(el: HTMLElement, x: number, y: number): number {
	const box = el.getBoundingClientRect();
	if (!isInside(box, x, y)) return y;
	const band = linesBandOf(el, box);
	if (!band) return y;
	const inset = Math.max(1, Math.min(band.lineHeight / 2, (band.bottom - band.top) / 2));
	return clamp(y, band.top + inset, band.bottom - inset);
}

function isInside(box: DOMRect, x: number, y: number): boolean {
	return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/** The rows between `el`'s padding, and its line height (0 for `normal`); null with no row a pixel
 *  inside. Only rows: a hanging list marker sits in the left padding, where the column holds. */
function linesBandOf(
	el: HTMLElement,
	box: DOMRect
): { top: number; bottom: number; lineHeight: number } | null {
	const style = getComputedStyle(el);
	const px = (value: string) => parseFloat(value) || 0;
	// The client box leaves out the border and a classic scrollbar; an inline element has none.
	const inline = el.clientWidth === 0 && el.clientHeight === 0;
	const top = box.top + (inline ? px(style.borderTopWidth) : el.clientTop);
	const bottom = inline ? box.bottom - px(style.borderBottomWidth) : top + el.clientHeight;
	const band = {
		top: top + px(style.paddingTop),
		bottom: bottom - px(style.paddingBottom),
		lineHeight: px(style.lineHeight)
	};
	return band.bottom - band.top < 2 ? null : band;
}

function clamp(value: number, low: number, high: number): number {
	return Math.min(Math.max(value, low), high);
}
