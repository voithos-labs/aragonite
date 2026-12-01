/**
 * Dragging a selection and dropping it: the listeners, the drop caret, and the drop itself, one
 * commit of the range-edit core's answer (`dropThroughCore`). The browser's own drag is two
 * separate edits, which undo would take in two steps.
 */

import { emitClipboardError, type EditorEvents } from '../editor-events';
import { rawOffsetAt, rawRangeToDomRange } from '../browser/offsets';
import { blockContentElAt } from '../caret/block-el-lookup';
import { caretRectAt } from '../browser/visual-lines';
import { blockNodeAt } from '../tree-operations/node-primitives';
import { blockNearPoint } from './nearest-block';
import { findSurfacePathForElement } from './path-lookup';
import { readNativeSelection } from '../browser/selection-read';
import { charOffsetOf } from './primitives';
import { docPathFrom } from '../core/coordinate-spaces';
import { dropThroughCore, type BlockSpan, type PasteContext } from './cross-block/range-paste';

export interface SelectionDropDeps {
	editorRoot: HTMLElement;
	/** What the drop reads and commits through, as a paste does. */
	paste: PasteContext;
	/** The editor's event emitter: a drop that throws has nowhere else to report. */
	events: EditorEvents;
	/** Draws the caret saying where a release lands; null takes it away again. */
	setDropCaret(rect: DropCaretRect | null): void;
	isReadOnly(): boolean;
}

/** Where the drop caret stands, in viewport coordinates. */
export interface DropCaretRect {
	left: number;
	top: number;
	height: number;
}

/** A drag of the editor's selection in a shape the drop can't move (leaving its element, empty);
 *  the drop cancels it rather than handing it back to the browser. */
const DECLINED = 'declined';
type DragStash = (BlockSpan & { path: number[] }) | typeof DECLINED;

// ── Public entry ───────────────────────────────────────────────────────────

export function installSelectionDrop(deps: SelectionDropDeps): () => void {
	let source: DragStash | null = null;
	// Where the painted caret stands. A drag fires `dragover` over and over at one position,
	// and only a move to a different drop point has a new caret to draw.
	let caretAt: { path: number[]; offset: number } | null = null;

	function hideCaret(): void {
		if (!caretAt) return;
		caretAt = null;
		deps.setDropCaret(null);
	}

	/** The caret saying where a release would land: cancelling the browser's drop takes its own
	 *  caret away, so the editor's stands where the drop would land and declines where it does. */
	function drawCaretAt(clientX: number, clientY: number, copy: boolean): void {
		const from = source;
		if (!from || from === DECLINED || deps.isReadOnly()) return hideCaret();
		const target = dropTarget(deps, clientX, clientY);
		if (!target) return hideCaret();
		// The refusal `dropThroughCore` makes: a move has nowhere to put bytes inside its own range.
		const inside =
			pathsEqual(target.path, from.path) && insideRange(target.offset, from.start, from.end);
		if (inside && !copy) {
			return hideCaret();
		}
		if (caretAt && caretAt.offset === target.offset && pathsEqual(caretAt.path, target.path)) {
			return;
		}
		const rect = dropCaretRect(deps.editorRoot, target.path, target.offset);
		if (!rect) return hideCaret();
		caretAt = target;
		deps.setDropCaret(rect);
	}

	const onDragStart = (e: DragEvent) => {
		source = readSelectionSource(deps, e.target);
	};
	const onDragEnd = () => {
		source = null;
		hideCaret();
	};
	// The editor is the drop target for every drag recognised here, declined ones included: the
	// drop handler below must run to cancel the browser's pair of native edits.
	const onDragOver = (e: DragEvent) => {
		if (!source) return;
		e.preventDefault();
		drawCaretAt(e.clientX, e.clientY, isCopyDrag(e));
	};
	// `dragleave` also fires for every child the pointer crosses, so the caret goes only once
	// the point is outside the editor's own box.
	const onDragLeave = (e: DragEvent) => {
		if (source && !isInside(deps.editorRoot, e.clientX, e.clientY)) hideCaret();
	};
	const onDrop = (e: DragEvent) => {
		const from = source;
		source = null;
		hideCaret();
		if (!from) return;
		// Before every decline below, not after: the browser's two edits land separately and its
		// undo is not the editor's, so a declined shape changes nothing rather than half of it.
		e.preventDefault();
		if (from === DECLINED || deps.isReadOnly()) return;
		const target = dropTarget(deps, e.clientX, e.clientY);
		if (!target) return;
		// One entry for the drop, seeded at the range so undo selects it again; none where nothing lands.
		const seed = { path: docPathFrom(from.path), offset: from.start };
		const drop = () => dropThroughCore(deps.paste, from, target, isCopyDrag(e));
		void deps.paste.controller.undoStep(seed, drop).catch((error) => {
			// The host hears of a drop that threw on the channel paste errors use.
			emitClipboardError(deps.events, { error, path: from.path });
		});
	};
	deps.editorRoot.addEventListener('dragstart', onDragStart);
	deps.editorRoot.addEventListener('dragend', onDragEnd);
	deps.editorRoot.addEventListener('dragover', onDragOver);
	deps.editorRoot.addEventListener('dragleave', onDragLeave);
	deps.editorRoot.addEventListener('drop', onDrop);
	return () => {
		// A reinstall mid-drag hands the new listeners no caret to clear, so it goes here.
		hideCaret();
		deps.editorRoot.removeEventListener('dragstart', onDragStart);
		deps.editorRoot.removeEventListener('dragend', onDragEnd);
		deps.editorRoot.removeEventListener('dragover', onDragOver);
		deps.editorRoot.removeEventListener('dragleave', onDragLeave);
		deps.editorRoot.removeEventListener('drop', onDrop);
	};
}

/** Ctrl, or Alt (Option, macOS's copy key for a drag): the release copies instead of moving. */
function isCopyDrag(e: DragEvent): boolean {
	return e.ctrlKey || e.altKey;
}

// ── Reading the gesture ────────────────────────────────────────────────────

/** The native range the drag carries, in raw offsets: null leaves the drag to the browser, and
 *  {@link DECLINED} is the editor's selection in a shape the drop cancels. */
function readSelectionSource(
	deps: SelectionDropDeps,
	dragged: EventTarget | null
): DragStash | null {
	const live = readNativeSelection();
	if (!live || live.collapsed) return null;
	const { range } = live;
	// An element that is draggable on its own (a rendered link, an image) is not this gesture,
	// even with a range painted elsewhere: a selection drag starts on a node the range covers.
	if (!(dragged instanceof Node) || !range.intersectsNode(dragged)) return null;
	const surface = surfaceOf(range.startContainer);
	if (!surface || !deps.editorRoot.contains(surface)) return null;
	// From here the drag is the editor's selection, so every remaining shape is declined.
	if (!surface.contains(range.endContainer)) return DECLINED;
	const path = findSurfacePathForElement(surface);
	if (!path) return DECLINED;
	const start = rawOffsetAt(surface, range.startContainer, range.startOffset);
	const end = rawOffsetAt(surface, range.endContainer, range.endOffset);
	return start < end ? { path, start, end } : DECLINED;
}

/** The block and offset a drop point addresses, as a single-click caret would land. Null where
 *  the point names no character position (a whole-block unit, a table cell). */
function dropTarget(
	deps: SelectionDropDeps,
	clientX: number,
	clientY: number
): { path: number[]; offset: number } | null {
	const near = blockNearPoint(deps.editorRoot, clientX, clientY);
	const point = near?.endpointHere();
	if (!point || !('offset' in point) || point.cellCoordinate) return null;
	const { path, offset } = point;
	return blockNodeAt(deps.paste.getDoc(), path) ? { path, offset } : null;
}

/** Viewport rect of the caret at `offset` in the block at `path`. A block whose offset names no
 *  text position falls back to its own box, and an unmounted one to null. */
function dropCaretRect(root: HTMLElement, path: number[], offset: number): DropCaretRect | null {
	const el = blockContentElAt(root, path);
	if (!el) return null;
	const at = charOffsetOf({ path, offset }, 'selection-drop:caret');
	const range = rawRangeToDomRange(el, at, at);
	const rect = range && caretRectAt(el, range.startContainer, range.startOffset);
	if (rect && rect.height > 0) return { left: rect.left, top: rect.top, height: rect.height };
	const box = el.getBoundingClientRect();
	return box.height > 0 ? { left: box.left, top: box.top, height: box.height } : null;
}

function isInside(el: HTMLElement, clientX: number, clientY: number): boolean {
	const box = el.getBoundingClientRect();
	return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
}

// ── Small helpers ──────────────────────────────────────────────────────────

/** Strictly between `start` and `end`: a position the dragged range itself covers. */
function insideRange(offset: number, start: number, end: number): boolean {
	return offset > start && offset < end;
}

function pathsEqual(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

function surfaceOf(node: Node): HTMLElement | null {
	let el = node instanceof HTMLElement ? node : node.parentElement;
	while (el && el.contentEditable !== 'true') el = el.parentElement;
	return el;
}
