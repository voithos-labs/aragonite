/**
 * A range the editor paints across blocks, or over blocks it holds whole, is the browser's own drag
 * source: its paint takes the mouse and is `draggable`, so a press and drag starts a native drag
 * that leaves the editor like any selection's (`selection-drop.ts` lands it). The paint takes the
 * press, so the editor answers the rest of one: a click with no movement puts the caret where a
 * click there puts it. The paint lets the pointer through while a press that started elsewhere is
 * held (a drag-select crosses it), while Shift is down (a Shift+click extends the range), and while
 * the mouse rests over something under it that answers a press itself (a control, a widget, a
 * drawn block's button), so those presses stay what they were. Point reads look through it always (`browser/point.ts`).
 */

import {
	elementAtPoint,
	PAINT_HOVER_ATTR,
	POINTER_THROUGH_ATTR,
	RANGE_DRAG_ATTR
} from '../browser/point';
import { pathsEqual } from './path-math';
import { isTouchPointer, pressIsControls } from './pointer-gesture';
import type { RangeCoverage } from './range-coverage';

/** Whether a range drags as one: across blocks or over a block held whole, never a rectangle of
 *  cells, whose press starts the grid's own drag. */
export function dragsAsRange(coverage: RangeCoverage): boolean {
	if (coverage.grid) return false;
	const { start, end } = coverage.range;
	return !pathsEqual(start.path, end.path) || coverage.wholeRoots.length > 0;
}

/** Whether `target` is a rect of a paint a drag can carry. */
export function isRangeDragRect(target: EventTarget | null): target is HTMLElement {
	return target instanceof HTMLElement && target.hasAttribute(RANGE_DRAG_ATTR);
}

/** The range a drag starting on `target` carries: `coverage` where `target` is a rect of its paint
 *  and the range drags as one, else null. */
export function paintedRangeAt(
	target: EventTarget | null,
	coverage: RangeCoverage | null
): RangeCoverage | null {
	return isRangeDragRect(target) && coverage && dragsAsRange(coverage) ? coverage : null;
}

/** What under the paint answers a press itself: the editor's controls, a widget, a block's button. */
const ANSWERS_ITS_PRESS = '[role="button"], [data-inline-widget]';

function answersItsPress(under: Element | null): boolean {
	return pressIsControls(under) || !!under?.closest(ANSWERS_ITS_PRESS);
}

export interface RangeDragDeps {
	editorRoot: HTMLElement;
	/** Places the caret where a click at a viewport point would, read now and placed on the call. */
	planCaretAt(x: number, y: number): (() => void) | null;
}

export function installRangeDrag(deps: RangeDragDeps): () => void {
	const root = deps.editorRoot;
	const page = root.ownerDocument;
	const view = page.defaultView ?? window;
	let pressed = false;
	let shift = false;
	let overControl = false;
	// A press that became a drag places no caret: Firefox clicks at a cancelled drag's release.
	let dragged = false;
	const sync = () => {
		const through = pressed || shift || overControl;
		if (root.hasAttribute(POINTER_THROUGH_ATTR) !== through)
			root.toggleAttribute(POINTER_THROUGH_ATTR, through);
	};

	// The mouse events count too: WebKit sends no `pointerdown` for the first press after a drag.
	const onPress = (e: MouseEvent) => {
		dragged = false;
		if (isRangeDragRect(e.target)) return;
		pressed = true;
		sync();
	};
	// A finger on a screen whose mouse hovers still presses the text: its press goes on to the block
	// under the paint, whose finger path (a tap, a long press) runs as it does with no paint.
	const onPointerDown = (e: PointerEvent) => {
		if (!isRangeDragRect(e.target)) return onPress(e);
		if (!isTouchPointer(e)) return;
		const under = elementAtPoint(page, e.clientX, e.clientY);
		if (!under || isRangeDragRect(under)) return;
		e.stopPropagation();
		under.dispatchEvent(new PointerEvent('pointerdown', e));
	};
	// The block under the paint the mouse rests on, which shows its drag handle as a hovered one.
	let hovered: Element | null = null;
	const hover = (host: Element | null) => {
		if (host === hovered) return;
		hovered?.removeAttribute(PAINT_HOVER_ATTR);
		host?.setAttribute(PAINT_HOVER_ATTR, '');
		hovered = host;
	};
	const onPointerMove = (e: PointerEvent) => {
		shift = e.shiftKey;
		if (e.buttons === 0) {
			const under = isRangeDragRect(e.target) ? elementAtPoint(page, e.clientX, e.clientY) : null;
			// Read with no paint too, so a range painted under a resting mouse keeps a control's press.
			overControl = answersItsPress(under ?? (e.target as Element | null));
			hover(under?.closest('.handle-host') ?? null);
		}
		sync();
	};
	const onShift = (e: KeyboardEvent) => {
		if (e.key !== 'Shift') return;
		shift = e.type === 'keydown';
		sync();
	};
	const onClick = (e: MouseEvent) => {
		if (!isRangeDragRect(e.target) || dragged) return;
		deps.planCaretAt(e.clientX, e.clientY)?.();
	};
	const release = () => {
		pressed = false;
		sync();
	};
	const reset = () => {
		pressed = shift = overControl = false;
		hover(null);
		sync();
	};
	// The browser draws a drag of the paint as the pressed rect, a tint with no text, so it draws a
	// copy of the block under the press instead, the range's tint on it, cut to the window.
	let image: Element | null = null;
	const dropImage = () => {
		image?.remove();
		image = null;
	};
	const onDragStart = (e: DragEvent) => {
		if (!isRangeDragRect(e.target)) return;
		dragged = true;
		const block = e.target.closest('[data-block-path]');
		if (!block || !e.dataTransfer) return;
		const box = block.getBoundingClientRect();
		const top = Math.max(box.top, 0);
		const height = Math.max(Math.min(box.bottom, view.innerHeight) - top, 1);
		const copy = block.cloneNode(true) as HTMLElement;
		// The copy is no block: the editor's own lookups by path must never find it.
		for (const el of [copy, ...copy.querySelectorAll('[data-block-path]')])
			el.removeAttribute('data-block-path');
		copy.style.marginTop = `${box.top - top}px`;
		dropImage();
		const frame = page.createElement('div');
		frame.inert = true;
		frame.style.cssText = `position:fixed;top:0;left:${-box.width - 99}px;width:${box.width}px;height:${height}px;overflow:hidden`;
		frame.append(copy);
		root.append((image = frame));
		e.target.addEventListener('dragend', dropImage, { once: true });
		const at = (v: number, size: number) => Math.min(Math.max(v, 0), size);
		e.dataTransfer.setDragImage(
			frame,
			at(e.clientX - box.left, box.width),
			at(e.clientY - top, height)
		);
	};

	const listeners: [EventTarget, string, (e: never) => void, boolean][] = [
		[root, 'pointerdown', onPointerDown, true],
		[root, 'mousedown', onPress, true],
		[root, 'pointermove', onPointerMove, false],
		[root, 'click', onClick, true],
		[root, 'dragstart', onDragStart, false],
		[page, 'keydown', onShift, true],
		[page, 'keyup', onShift, true],
		[page, 'pointerup', release, true],
		[page, 'pointercancel', release, true],
		[page, 'mouseup', release, true],
		// A press that became a drag ends with the drag, whatever pointer events follow it.
		[page, 'dragend', release, true],
		[root, 'pointerleave', () => hover(null), false],
		[view, 'blur', reset, false]
	];
	for (const [target, type, listener, capture] of listeners)
		target.addEventListener(type, listener as EventListener, capture);
	return () => {
		dropImage();
		root.removeAttribute(POINTER_THROUGH_ATTR);
		hover(null);
		for (const [target, type, listener, capture] of listeners)
			target.removeEventListener(type, listener as EventListener, capture);
	};
}
