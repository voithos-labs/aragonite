/**
 * Dragging a selection and dropping it: the listeners, the drop caret, and the drop itself, one
 * commit of the range-edit core's answer (`dropThroughCore`). The browser's own drag is two
 * separate edits, which undo would take in two steps. A drag of text from outside the editor
 * lands as a paste of its data where a click at the drop point puts the caret.
 */

import { rendered } from '../rendered';
import { emitClipboardError, type EditorEvents } from '../editor-events';
import {
	dropCarries,
	editorDragInFlight,
	noteEditorDrag,
	readDropEvent,
	writeTransfer,
	type ClipboardRead,
	type ClipboardWrite,
	type EditorDrag
} from '../browser/clipboard';
import { blockRangeClipboard, rangeClipboard } from './range-clipboard';
import type { RangeCoverage } from './range-coverage';
import type { DropPoint } from './dead-space-caret';
import { rawOffsetAt } from '../browser/offsets';
import { normalizeLineEndings } from '../core/lines';
import { blockContentElAt, drawnWithoutText } from '../caret/block-el-lookup';
import { caretRectAtRaw } from '../browser/visual-lines';
import { blockNodeAt } from '../tree-operations/node-primitives';
import { blockNearPoint } from './nearest-block';
import { findSurfacePathForElement } from './path-lookup';
import { readNativeSelection } from '../browser/selection-read';
import { charOffsetOf } from './primitives';
import { pathsEqual } from './path-math';
import { childGapAtPoint } from './block-hit-test';
import { slotOfGap } from './range-bytes';
import {
	draggedRange,
	heldSpan,
	dragSeed,
	dropsInside,
	dropThroughCore,
	dragRemoval,
	type BlockSpan,
	type DraggedRange,
	type PasteContext
} from './cross-block/range-paste';

export interface SelectionDropDeps {
	editorRoot: HTMLElement;
	/** What the drop reads and commits through, as a paste does. */
	paste: PasteContext;
	/** The editor's event emitter: a drop that throws has nowhere else to report. */
	events: EditorEvents;
	/** Draws the caret saying where a release lands; null takes it away again. */
	setDropCaret(rect: DropCaretRect | null): void;
	isReadOnly(): boolean;
	/** The range a drag that starts on `target` carries when `target` is the editor's paint of a
	 *  range it holds (`range-drag.ts`); null for any other drag. */
	paintedRangeAt(target: EventTarget | null): RangeCoverage | null;
	/** Where a drop at a viewport point lands, read once for its drop caret and its landing. */
	dropPointAt(x: number, y: number): DropPoint | null;
	/** The paste entry, which lands a drop from outside once its caret is placed, and pictures
	 *  dropped on a box that takes children at their slot. */
	pasteEntry: {
		takesDropAt(target: EventTarget | null, root: HTMLElement): boolean;
		canImportImages(): boolean;
		dropAt(clip: ClipboardRead): Promise<boolean>;
		importImages(files: readonly File[], path: readonly number[] | null, slot: number): unknown;
	};
	/** Tells the box at `at.path` the slot a drag over it would land at; null tells it none does. */
	setDragSlot(at: ChildSlot | null): void;
}

/** A child slot of the box at `path`, as `Block.children` counts them. */
export interface ChildSlot {
	path: readonly number[];
	slot: number;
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
type DragStash = DraggedRange | typeof DECLINED;

/** A drag's end lets go of the range it held, so writes stop being recorded for it. */
const release = (stash: DragStash | null) => void (stash !== DECLINED && stash?.release());

/** What each drag wrote, for a drop in another editor: WebKit hands a drop none of the page's own
 *  types. */
const dragCopies = new WeakMap<EditorDrag, ClipboardWrite>();

// ── Public entry ───────────────────────────────────────────────────────────

export function installSelectionDrop(deps: SelectionDropDeps): () => void {
	let source: DragStash | null = null;
	let slotShown: ChildSlot | null = null;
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
	function drawCaretAt(from: DragStash, clientX: number, clientY: number, copy: boolean): void {
		if (from === DECLINED || deps.isReadOnly()) return hideCaret();
		const target = dropTarget(deps, clientX, clientY);
		if (!target) return hideCaret();
		if (!copy && dropsInside(deps.paste, from, target)) return hideCaret();
		showCaretAt(target);
	}

	function showCaretAt(target: { path: number[]; offset: number }): void {
		if (caretAt && caretAt.offset === target.offset && pathsEqual(caretAt.path, target.path)) {
			return;
		}
		const rect = dropCaretRect(deps.editorRoot, target.path, target.offset);
		if (!rect) return hideCaret();
		caretAt = target;
		deps.setDropCaret(rect);
	}

	/** Where pictures dragged from outside at `e` land as children of a box whose type takes them,
	 *  with the host importing images; any file at all where the engine lists no items yet. */
	function slotOutside(e: DragEvent): ChildSlot | null {
		const transfer = e.dataTransfer;
		if (!transfer?.types.includes('Files') || editorDragInFlight() || deps.isReadOnly())
			return null;
		const items = [...transfer.items];
		if (items.length && !items.some((item) => item.type.startsWith('image/'))) return null;
		if (!deps.pasteEntry.canImportImages()) return null;
		const doc = deps.paste.getDoc();
		const gap = childGapAtPoint(deps.editorRoot, doc, e.clientX, e.clientY);
		return gap && { path: gap.parentPath, slot: slotOfGap(doc, gap) };
	}

	// Written only when the slot moves: a drag fires `dragover` many times a second.
	function showSlot(at: ChildSlot | null): void {
		if (at?.slot === slotShown?.slot && pathsEqual(at?.path ?? [], slotShown?.path ?? [])) return;
		slotShown = at;
		deps.setDragSlot(at);
	}

	/** Whether `e` is a drag from outside the editor whose drop lands here as a paste. */
	function takesOutside(e: DragEvent): boolean {
		// A drag that started in this editor and is not its selection (a plugin's own handle) stays
		// the browser's; another editor's lands here as a paste.
		if (editorDragInFlight()?.root === deps.editorRoot || deps.isReadOnly()) return false;
		const carries = dropCarries(e.dataTransfer, deps.pasteEntry.canImportImages());
		return carries && deps.pasteEntry.takesDropAt(e.target, deps.editorRoot);
	}

	/** Whether a click at the point puts the caret on a block drawn in place of its text (a `toc`),
	 *  where no drop caret stands: the browser keeps that drop, and lands nothing there. */
	function onDrawnBlock(at: DropPoint | null): boolean {
		return !!at && drawnWithoutText(deps.editorRoot, at.target.path);
	}

	/** The drop caret for a drag from outside, at the caret a click there places; a point that
	 *  places none takes no drop, and no native one either. */
	function overFromOutside(e: DragEvent): void {
		const at = deps.dropPointAt(e.clientX, e.clientY);
		if (onDrawnBlock(at)) return hideCaret();
		e.preventDefault();
		if (at) return showCaretAt({ path: [...at.target.path], offset: at.target.offset });
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
		hideCaret();
	}

	/** A drop from outside: the caret placed as a click at the point places it, then the paste. The
	 *  point is read before anything moves focus, which can redraw the lines above it. */
	function dropFromOutside(e: DragEvent): void {
		if (e.defaultPrevented) return;
		const slot = slotOutside(e);
		if (slot) {
			e.preventDefault();
			deps.pasteEntry.importImages([...e.dataTransfer!.files], slot.path, slot.slot);
			return;
		}
		if (!takesOutside(e)) return;
		const at = deps.dropPointAt(e.clientX, e.clientY);
		if (onDrawnBlock(at)) return;
		e.preventDefault();
		const read = readDropEvent(e);
		const from = editorDragInFlight();
		const dragged = from && dragCopies.get(from);
		const same = dragged && normalizeLineEndings(dragged.text) === read.text;
		const clip = same ? { ...read, own: dragged.own } : read;
		if (!at) return;
		// Another editor's selection moves unless a copy key is held: that editor takes it out, and
		// the drag in flight ends here, so its own end leaves the range held for the removal.
		const moved = isCopyDrag(e) ? undefined : editorDragInFlight()?.remove;
		if (moved) noteEditorDrag(null);
		at.place();
		// A block that shows its source on arrival takes focus in the render after the caret lands.
		void rendered()
			.then(() => deps.pasteEntry.dropAt(clip))
			.then((landed) => landed && moved?.())
			.catch((error) => emitClipboardError(deps.events, { error }));
	}

	const onDragStart = (e: DragEvent) => {
		const { paste } = deps;
		const painted = deps.paintedRangeAt(e.target);
		const span = painted ? null : readSelectionSource(deps, e.target);
		const taken = span === DECLINED ? null : span;
		// A start the page cancelled has no end, so its range is let go of at the next.
		release(source);
		const carried = painted ? draggedRange(paste, painted) : taken && heldSpan(paste, taken);
		source = painted || span ? (carried ?? DECLINED) : null;
		const write = painted
			? rangeClipboard(paste.bytes, painted, paste.reading)
			: taken && blockRangeClipboard(paste.bytes, taken.path, taken, paste.reading);
		// The copy's text and own entry, so another editor lands the dragged Markdown as written.
		if (write && e.dataTransfer) writeTransfer(e.dataTransfer, write);
		// A drop outside the editors copies, since no engine tells the source a move from a cancel.
		if (painted && e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
		// Reading mode writes nothing, so another editor's drop of its range is a copy.
		const dragged = source === DECLINED || deps.isReadOnly() ? null : source;
		const remove = dragged ? remover(dragged) : undefined;
		const drag: EditorDrag = { root: deps.editorRoot, remove };
		if (write) dragCopies.set(drag, write);
		noteEditorDrag(drag, e);
		// A `dragend` comes to the node the drag started on, even one unmounted mid-drag, which the
		// page's own listener below never hears.
		e.target?.addEventListener('dragend', onDragEnd, { once: true });
	};

	/** `dragged`'s removal once a drop into another editor moved it, one entry on this editor's
	 *  own undo stack; it lets go of the range once run. */
	function remover(dragged: DraggedRange): () => Promise<void> {
		const remove = dragRemoval(deps.paste, dragged);
		return async () => {
			const seed = dragSeed(dragged);
			try {
				if (seed) await deps.paste.controller.undoStep(seed, remove);
			} finally {
				dragged.release();
			}
		};
	}
	// Every editor hears a drag's end, and only the dragging one ends its record. A record another
	// editor's drop ended already has a removal pending, which lets go of the range itself.
	const onDragEnd = () => {
		if (editorDragInFlight()) release(source);
		source = null;
		hideCaret();
		showSlot(null);
		if (editorDragInFlight()?.root === deps.editorRoot) noteEditorDrag(null);
	};
	/** This editor's selection drag in flight: a stash whose start the page cancelled is none. */
	const ownDrag = (): DragStash | null =>
		editorDragInFlight()?.root === deps.editorRoot ? source : null;
	// The editor is the drop target for every drag recognised here, declined ones included: the
	// drop handler below must run to cancel the browser's pair of native edits.
	const onDragOver = (e: DragEvent) => {
		const from = ownDrag();
		const slot = from ? null : slotOutside(e);
		showSlot(slot);
		// The box draws its own cue, so the editor's drop caret stands nowhere over it.
		if (slot) return (e.preventDefault(), hideCaret());
		if (!from) return takesOutside(e) ? overFromOutside(e) : undefined;
		e.preventDefault();
		drawCaretAt(from, e.clientX, e.clientY, isCopyDrag(e));
	};
	// `dragleave` also fires for every child the pointer crosses, so the caret goes only once
	// the point is outside the editor's own box.
	const onDragLeave = (e: DragEvent) => {
		// A leave into no element is a drag cancelled or gone from the window, wherever its point.
		if (!e.relatedTarget) showSlot(null);
		if (isInside(deps.editorRoot, e.clientX, e.clientY)) return;
		hideCaret();
		showSlot(null);
	};
	const onDrop = (e: DragEvent) => {
		const from = ownDrag();
		if (from !== source) release(source);
		source = null;
		hideCaret();
		showSlot(null);
		if (!from) return dropFromOutside(e);
		// Before every decline below, not after: the browser's two edits land separately and its
		// undo is not the editor's, so a declined shape changes nothing rather than half of it.
		e.preventDefault();
		if (from === DECLINED) return;
		const target = deps.isReadOnly() ? null : dropTarget(deps, e.clientX, e.clientY);
		const seed = target && dragSeed(from);
		if (!target || !seed) return from.release();
		// One entry for the drop and a write its landing sets off (an emptied heading's `# ` dropped).
		const drop = () => dropThroughCore(deps.paste, from, target, isCopyDrag(e));
		void deps.paste.controller
			.undoStep(seed, drop)
			.catch((error) => {
				// The host hears of a drop that threw on the channel paste errors use.
				emitClipboardError(deps.events, { error, path: [...seed.path] });
			})
			.finally(() => from.release());
	};
	// Every drag's end on the page takes the drop caret down: a drag cancelled over the editor sends
	// it no `dragleave`, and a native drop sends its node's `dragend` elsewhere (Chromium).
	const page = deps.editorRoot.ownerDocument;
	page.addEventListener('dragend', onDragEnd, true);
	deps.editorRoot.addEventListener('dragstart', onDragStart);
	// WebKit drops only on an element whose `dragenter` was cancelled too.
	deps.editorRoot.addEventListener('dragenter', onDragOver);
	deps.editorRoot.addEventListener('dragover', onDragOver);
	deps.editorRoot.addEventListener('dragleave', onDragLeave);
	deps.editorRoot.addEventListener('drop', onDrop);
	return () => {
		// A reinstall mid-drag hands the new listeners no caret to clear, so it goes here.
		hideCaret();
		showSlot(null);
		// A drag in flight from here lets go of its range at its end, which still comes.
		if (editorDragInFlight()?.root !== deps.editorRoot) release(source);
		page.removeEventListener('dragend', onDragEnd, true);
		deps.editorRoot.removeEventListener('dragstart', onDragStart);
		deps.editorRoot.removeEventListener('dragenter', onDragOver);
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
): BlockSpan | typeof DECLINED | null {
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
	const rect = caretRectAtRaw(el, at);
	if (rect && rect.height > 0) return { left: rect.left, top: rect.top, height: rect.height };
	const box = el.getBoundingClientRect();
	return box.height > 0 ? { left: box.left, top: box.top, height: box.height } : null;
}

function isInside(el: HTMLElement, clientX: number, clientY: number): boolean {
	const box = el.getBoundingClientRect();
	return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
}

// ── Small helpers ──────────────────────────────────────────────────────────

function surfaceOf(node: Node): HTMLElement | null {
	let el = node instanceof HTMLElement ? node : node.parentElement;
	while (el && el.contentEditable !== 'true') el = el.parentElement;
	return el;
}
