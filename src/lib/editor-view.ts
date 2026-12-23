/**
 * Where the document sits on screen, in document bytes: a block's box, a range's boxes, the
 * caret's box, the byte under a point, a scroll that brings a block into view, and an element
 * pinned over a block. What `editor.view` hands a plugin and a host. The geometry comes from the
 * same rect reads the editor's own menus measure with, so the two never disagree.
 *
 * An overlay lives in a layer inside the editor's scroll content, so it scrolls with the document
 * and wears its theme, and the editor treats what's in it as the host's, as it does the header. It
 * holds its block as a plugin holds one: once a write replaces the block, it comes off. While a
 * scroller inside the document (a carousel, a long code line) has its place out of view, it hides.
 */
import type { Block } from './schema/doc-view';
import type { EditorView, View } from './schema/view';
import type { EditorRects } from './editor-rects';
import type { DocumentRead } from './editor-actions/commit/document-read';
import type { CaretTarget } from './schema/block-kind-descriptor';

// ── Public API ───────────────────────────────────────────────────────────────

export function createEditorView(deps: {
	rects: Pick<EditorRects, 'blockRect' | 'rangeRects' | 'caretRect' | 'caretRectAt' | 'scrollTo'>;
	read: Pick<DocumentRead, 'blockAt' | 'byteOf' | 'leafAt' | 'leavesIn' | 'pathOf'>;
	root(): HTMLElement | null;
	/** The element overlays go in, which the editor reads as the host's. */
	layer(): HTMLElement | null;
	/** Where a click at a viewport point would land, placing nothing. */
	caretTargetAt(root: HTMLElement, x: number, y: number): CaretTarget | null;
	/** Whether a scroller inside the document has scrolled `box` out of view: a character's box in
	 *  the text at `path`, or, for `block`, a point of the block's own box. */
	scrolledOut(path: readonly number[], box: Extent, of: 'text' | 'block'): boolean;
	/** Runs a measure now and whenever the blocks may have moved (`overlays/layout-track.ts`). */
	track(measure: () => () => void): () => void;
}): EditorView {
	const { rects, read } = deps;
	const placed = new Map<() => void, Place>();
	let stopTracking: (() => void) | null = null;

	/** Reads where `el` goes against the layer's box; the returned call writes it there. */
	function place({ el, spot }: Place, off: () => void, origin: DOMRect): () => void {
		const box = spot();
		if (box === 'gone') return off;
		return () => {
			el.style.visibility = box ? '' : 'hidden';
			if (!box) return;
			el.style.left = `${box.left - origin.left}px`;
			el.style.top = `${box.top - origin.top}px`;
		};
	}

	/** Puts `el` in the layer at `spot`, and keeps it there until the returned call. */
	function attach(layer: HTMLElement, each: Place, gone?: () => void): () => void {
		function off(): void {
			if (!placed.delete(off)) return;
			if (placed.size === 0) {
				stopTracking?.();
				stopTracking = null;
			}
			each.el.remove();
			gone?.();
		}
		placed.set(off, each);
		each.el.style.position = 'absolute';
		layer.append(each.el);
		if (stopTracking) place(each, off, layer.getBoundingClientRect())();
		else
			stopTracking = deps.track(() => {
				const origin = layer.getBoundingClientRect();
				const writes = [...placed].map(([stop, one]) => place(one, stop, origin));
				return () => writes.forEach((write) => write());
			});
		return off;
	}

	function overlay(el: HTMLElement, at: Block | number, gone?: () => void): () => void {
		const block = typeof at === 'number' ? read.blockAt(at) : at;
		const offset = typeof at === 'number' ? (block?.offsetAt(at) ?? null) : null;
		const layer = deps.layer();
		if (!block || !layer || !read.pathOf(block)) {
			gone?.();
			return () => {};
		}

		const spot = (): DOMRect | null | 'gone' => {
			const path = read.pathOf(block);
			if (!path) return 'gone';
			// A byte with no character of its own (a list item's end) sits where the caret would.
			const char =
				offset === null
					? null
					: (rects.rangeRects([...path], offset, offset + 1)[0] ?? rects.caretRectAt(path, offset));
			if (char) return deps.scrolledOut(path, char, 'text') ? null : char;
			const box = rects.blockRect([...path]);
			// Just inside its corner: the next slide's own corner is the frame's far edge.
			const corner = box && { left: box.left + 2, top: box.top + 2, bottom: box.top + 2 };
			return corner && deps.scrolledOut(path, corner, 'block') ? null : box;
		};
		return attach(layer, { el, spot }, gone);
	}

	const view: View = {
		boxOf(block) {
			const path = read.pathOf(block);
			return path ? rects.blockRect([...path]) : null;
		},
		boxesOf({ from, to }) {
			return read
				.leavesIn(from, to)
				.flatMap(({ path, start, end }) => rects.rangeRects(path, start, end));
		},
		caretBox: () => rects.caretRect(),
		caretBoxAt(at) {
			const leaf = read.leafAt(at);
			return leaf && rects.caretRectAt(leaf.path, leaf.offset);
		},
		posAt({ x, y }) {
			const root = deps.root();
			const box = root?.getBoundingClientRect();
			if (!root || !box || x < box.left || x > box.right || y < box.top || y > box.bottom)
				return null;
			const target = deps.caretTargetAt(root, x, y);
			return target && read.byteOf(target.path, target.offset);
		},
		async reveal(target, options) {
			const block = typeof target === 'number' ? read.blockAt(target) : target;
			const path = block && read.pathOf(block);
			if (!path) return false;
			// A byte shows its character, sideways in a long line and down in a tall block, once its
			// block is placed; a byte past a line's last character shows as the caret there.
			const leaf = typeof target === 'number' ? read.leafAt(target) : null;
			const at = leaf && { path: leaf.path, start: leaf.offset, end: leaf.offset + 1 };
			return rects.scrollTo(path, { block: options?.align ?? 'nearest', at: at ?? undefined });
		},
		overlay
	};

	return {
		view,
		dispose() {
			for (const off of [...placed.keys()]) off();
		}
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** An element in the layer, and where it goes now: null while its place isn't in view, `'gone'`
 *  once it has none. */
interface Place {
	el: HTMLElement;
	spot(): DOMRect | null | 'gone';
}

/** The part of a box a scroller's frame is read against. */
type Extent = Pick<DOMRect, 'left' | 'top' | 'bottom'>;
