/**
 * A range the editor paints across blocks, or over blocks it holds whole, is the browser's own drag
 * source: its paint takes the pointer and is `draggable`, so a press and drag starts a native drag
 * that leaves the editor like any selection's (`selection-drop.ts` lands it). The paint takes the
 * press, so the editor answers the rest of a press itself: a click with no movement puts the caret
 * at its point, Shift+press reaches the text underneath, and a press that starts anywhere else lets
 * the pointer through the paint until its release, so a drag-select reads the text it crosses.
 */

import { elementAtPoint } from '../browser/point';
import { pathsEqual } from './path-math';
import { isTouchPointer, pressIsControls } from './pointer-gesture';
import type { RangeCoverage } from './range-coverage';

/** Set on each rect of a paint a drag can carry; the stylesheet gives those rects the pointer. */
export const RANGE_DRAG_ATTR = 'data-range-drag';

/** Set on the editor root while the paint lets the pointer through: a press that started elsewhere
 *  is held, a drag of the range is in flight, or a point under the paint is being read. */
export const POINTER_THROUGH_ATTR = 'data-pointer-through';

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

export interface RangeDragDeps {
	editorRoot: HTMLElement;
	/** Places the caret where a click at a viewport point would, read now and placed on the call. */
	planCaretAt(x: number, y: number): (() => void) | null;
}

export function installRangeDrag(deps: RangeDragDeps): () => void {
	const root = deps.editorRoot;
	const page = root.ownerDocument;
	// Each a reason the paint lets the pointer through: a press that started elsewhere is held, a
	// drag of the range is in flight, or the mouse rests over a control under the paint.
	let pressed = false;
	let dragged: Element | null = null;
	let overControl = false;
	const sync = () => {
		const through = pressed || !!dragged || overControl;
		if (root.hasAttribute(POINTER_THROUGH_ATTR) !== through)
			root.toggleAttribute(POINTER_THROUGH_ATTR, through);
	};
	// A drop that takes the dragged paint away leaves no node to send `dragend` from, so the next
	// pointer event finds the drag over.
	const settle = () => {
		if (dragged && !dragged.isConnected) dragged = null;
	};

	/** The element under the paint at a point. */
	function beneath(x: number, y: number): Element | null {
		root.toggleAttribute(POINTER_THROUGH_ATTR, true);
		const under = elementAtPoint(page, x, y);
		sync();
		return under;
	}

	// The mouse events count too: WebKit sends no `pointerdown` for the first press after a drag.
	const onPress = (e: MouseEvent) => {
		settle();
		if (isRangeDragRect(e.target)) return sync();
		pressed = true;
		sync();
	};
	const onPointerDown = (e: PointerEvent) => {
		if (!isRangeDragRect(e.target)) return onPress(e);
		// A finger, and Shift extending the range, belong to the text under the paint.
		if (!isTouchPointer(e) && !e.shiftKey) return;
		const under = beneath(e.clientX, e.clientY);
		if (!under || isRangeDragRect(under)) return;
		e.stopPropagation();
		pressed = true;
		sync();
		under.dispatchEvent(new PointerEvent('pointerdown', e));
	};
	// A control under the paint keeps its press, decided while the mouse rests, before any press.
	const onPointerMove = (e: PointerEvent) => {
		if (e.buttons !== 0) return;
		settle();
		const over = isRangeDragRect(e.target)
			? pressIsControls(beneath(e.clientX, e.clientY))
			: overControl && pressIsControls(e.target);
		overControl = over;
		sync();
	};
	const onClick = (e: MouseEvent) => {
		if (!isRangeDragRect(e.target) || e.detail > 1 || e.shiftKey) return;
		root.toggleAttribute(POINTER_THROUGH_ATTR, true);
		const place = deps.planCaretAt(e.clientX, e.clientY);
		sync();
		place?.();
	};
	const release = () => {
		pressed = false;
		sync();
	};
	// Not at `dragstart`: WebKit ends a drag whose source stops taking the pointer as it starts.
	const onDrag = (e: DragEvent) => {
		if (dragged || !isRangeDragRect(e.target)) return;
		dragged = e.target;
		sync();
	};
	const onDragEnd = () => {
		dragged = null;
		sync();
	};

	root.addEventListener('pointerdown', onPointerDown, true);
	root.addEventListener('mousedown', onPress, true);
	root.addEventListener('pointermove', onPointerMove);
	root.addEventListener('click', onClick, true);
	root.addEventListener('drag', onDrag, true);
	page.addEventListener('pointerup', release, true);
	page.addEventListener('pointercancel', release, true);
	page.addEventListener('mouseup', release, true);
	page.addEventListener('dragend', onDragEnd, true);
	return () => {
		root.removeAttribute(POINTER_THROUGH_ATTR);
		root.removeEventListener('pointerdown', onPointerDown, true);
		root.removeEventListener('mousedown', onPress, true);
		root.removeEventListener('pointermove', onPointerMove);
		root.removeEventListener('click', onClick, true);
		root.removeEventListener('drag', onDrag, true);
		page.removeEventListener('pointerup', release, true);
		page.removeEventListener('pointercancel', release, true);
		page.removeEventListener('mouseup', release, true);
		page.removeEventListener('dragend', onDragEnd, true);
	};
}
