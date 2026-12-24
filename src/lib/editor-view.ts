/**
 * Where the document sits on screen, in document bytes: a block's box, a range's boxes, the
 * caret's box, the byte under a point, a scroll that brings a block into view, and elements kept
 * over a block, at a byte, or wherever a host's own measure puts them: what `editor.view` hands a
 * plugin and a host. The geometry comes from the same rect reads the editor's own menus measure
 * with, so the two never disagree.
 *
 * An overlay and a pin live in a layer inside the editor's scroll content, so they scroll with the
 * document and wear its theme, and the editor treats what's in it as the host's, as it does the
 * header. An overlay holds its block as a plugin holds one, and comes off once a write replaces it;
 * a pin holds a byte, and stays through every write but a new document. While a scroller inside
 * the document (a carousel, a long code line) has their place out of view, they hide.
 */
import type { Block } from './schema/doc-view';
import type { EditorView, Pin, View } from './schema/view';
import type { EditorRects } from './editor-rects';
import type { DocumentRead } from './editor-actions/commit/document-read';
import type { FollowedByte, FollowedBytes } from './editor-actions/commit/followed-bytes';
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
	/** Whether the block at `path` is one unit with no caret in it (a divider). */
	standsWhole(path: readonly number[]): boolean;
	/** Runs a measure now and whenever the blocks may have moved (`overlays/layout-track.ts`). */
	track: View['track'];
	/** The same for a host's measure, whose write may resize the editor. */
	trackHost: View['track'];
	/** Asks for one more run of every measure, after the next render. */
	moved(): void;
	bytes: FollowedBytes;
	/** Hears what a host's own callback threw, so the rest still run. */
	report(cause: unknown): void;
}): EditorView {
	const { rects, read } = deps;
	const placed = new Set<Placed>();
	const hostTracks = new Set<() => void>();
	let stopTracking: (() => void) | null = null;
	let unmounted = false;

	function safely<T>(run: () => T): T | undefined {
		try {
			return run();
		} catch (cause) {
			deps.report(cause);
			return undefined;
		}
	}

	// ── What goes in the layer ─────────────────────────────────────────────────

	/** Reads where `each` goes against the layer's box; the returned call writes it there. */
	function place(each: Placed, origin: DOMRect): () => void {
		const box = each.spot();
		if (box === 'gone') return each.off;
		return () => {
			const { style } = each.el;
			style.visibility = box ? '' : 'hidden';
			if (!box) return;
			style.left = `${box.left - origin.left}px`;
			style.top = `${box.top - origin.top}px`;
			if (each.byte) style.setProperty('--editor-pin-height', `${box.height}px`);
		};
	}

	/** Puts `el` in the layer at `spot`, and keeps it there until it's detached. */
	function attach(
		el: HTMLElement,
		spot: Placed['spot'],
		gone?: () => void,
		byte?: FollowedByte
	): Placed {
		const each: Placed = {
			el,
			spot,
			byte,
			detach() {
				if (!placed.delete(each)) return false;
				byte?.release();
				if (placed.size === 0) {
					stopTracking?.();
					stopTracking = null;
				}
				el.remove();
				return true;
			},
			tell: () => void (gone && safely(gone)),
			off: () => void (each.detach() && each.tell())
		};
		placed.add(each);
		el.style.position = 'absolute';
		deps.layer()?.append(el);
		return each;
	}

	const placeAll = () => {
		const layer = deps.layer();
		if (!layer) return;
		const origin = layer.getBoundingClientRect();
		const writes = [...placed].map((each) => place(each, origin));
		return () => writes.forEach((write) => write());
	};

	/** A place the caret's or a character's box gives in the text at `path`, else the block's own
	 *  corner; null while it isn't in view. */
	function spotOf(path: readonly number[], text: DOMRect | null): DOMRect | null {
		if (text) return deps.scrolledOut(path, text, 'text') ? null : text;
		const box = rects.blockRect([...path]);
		// Just inside its corner: the next slide's own corner is the frame's far edge.
		const corner = box && { left: box.left + 2, top: box.top + 2, bottom: box.top + 2 };
		return corner && deps.scrolledOut(path, corner, 'block') ? null : box;
	}

	function overlay(el: HTMLElement, at: Block | number, gone?: () => void): () => void {
		const block = typeof at === 'number' ? read.blockAt(at) : at;
		const offset = typeof at === 'number' ? (block?.offsetAt(at) ?? null) : null;
		if (!block || unmounted || !read.pathOf(block)) {
			if (gone) safely(gone);
			return () => {};
		}
		const spot = () => {
			const path = read.pathOf(block);
			if (!path) return 'gone';
			if (offset === null) return spotOf(path, null);
			// A byte with no character of its own (a list item's end) sits where the caret would.
			const [char] = rects.rangeRects([...path], offset, offset + 1);
			return spotOf(path, char ?? rects.caretRectAt(path, offset));
		};
		const each = attach(el, spot, gone);
		const layer = deps.layer();
		if (!stopTracking) stopTracking = deps.track(placeAll);
		else if (layer) place(each, layer.getBoundingClientRect())();
		return each.off;
	}

	function pin(el: HTMLElement, at: number, gone?: () => void): Pin {
		if (unmounted) {
			if (gone) safely(gone);
			return { move() {}, off() {} };
		}
		const byte = deps.bytes.hold(at);
		const spot = () => {
			const leaf = read.leafAt(byte.at);
			if (!leaf) return null;
			const { path, offset } = leaf;
			return spotOf(path, deps.standsWhole(path) ? null : rects.caretRectAt(path, offset));
		};
		const each = attach(el, spot, gone, byte);
		el.style.visibility = 'hidden';
		// Placed by the next pass, so two hundred at once lay the page out once.
		if (stopTracking) deps.moved();
		else stopTracking = deps.track(placeAll);
		return {
			move(to) {
				if (!placed.has(each)) return;
				byte.at = to;
				deps.moved();
			},
			off: each.off
		};
	}

	function track(measure: () => (() => void) | void): () => void {
		if (unmounted) return () => {};
		const stop = deps.trackHost(() => {
			const write = safely(measure);
			return write && (() => safely(write));
		});
		hostTracks.add(stop);
		return () => {
			hostTracks.delete(stop);
			stop();
		};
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
		overlay,
		pin,
		track
	};

	return {
		view,
		begin() {
			for (const { el } of placed) deps.layer()?.append(el);
		},
		takePins() {
			const taken = [...placed].filter((each) => each.byte && each.detach());
			return () => taken.forEach((each) => each.tell());
		},
		dispose() {
			unmounted = true;
			for (const each of [...placed]) each.off();
			for (const stop of [...hostTracks]) stop();
			hostTracks.clear();
		}
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** An element in the layer. */
interface Placed {
	el: HTMLElement;
	/** The byte a pin holds; an overlay has none. */
	byte?: FollowedByte;
	/** Where it goes now: null while its place isn't in view, `'gone'` once it has none. */
	spot(): DOMRect | null | 'gone';
	/** Takes it out, saying whether it was there. */
	detach(): boolean;
	/** Tells its host it came off. */
	tell(): void;
	off(): void;
}

/** The part of a box a scroller's frame is read against. */
type Extent = Pick<DOMRect, 'left' | 'top' | 'bottom'>;
