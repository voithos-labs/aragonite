/**
 * Viewport-space geometry over the rendered document, the public face of the measurement calls
 * block components expose. Offsets mean what `measurePartialRects` means for that block (raw
 * offsets on prose, cell coordinates in a grid). jsdom reports boxes of about zero size, so e2e covers
 * the geometry and a unit test covers the answers that are not geometry.
 */
import { CURSOR_START, type BlockComponent } from './block-component';
import type { PlaceBlock, PositionRead, ScrollOwner } from './windowing/scroll-owner';
import type { NativeSelectionRead } from './browser/selection-read';

export interface EditorRects {
	/** The block's outermost box, or null when it isn't mounted. */
	blockRect(path: number[]): DOMRect | null;
	/** Rects covering `[start, end)` of the block's measurable content: one per visual line of prose,
	 *  one per grid cell. `end` accepts `SELECTION_END`; empty when the block isn't mounted. */
	rangeRects(path: number[], start: number, end: number): DOMRect[];
	/**
	 * The browser's caret when it sits in one block, or null. Null under a range across blocks or
	 * a widget selected whole too: the caret the browser keeps there is hidden, and nobody's.
	 */
	caretRect(): DOMRect | null;
	/** Scroll a block that is not rendered yet into the mounted range and await its mount.
	 *  Resolves true once the block's element is present. */
	reveal(path: number[]): Promise<boolean>;
	/** Mount `path` and scroll to it (`'nearest'` by default), then to `at` inside it; `hold`, default
	 *  true, keeps it where it landed against later layout shifts. True once in view and settled. */
	scrollTo(
		path: readonly number[],
		opts?: { block?: PlaceBlock; hold?: boolean; at?: TextSpan }
	): Promise<boolean>;
	/** Mount `path` (opening a closed `<details>`), scroll and land the caret at `offset`, by default
	 *  where an arrival at its start rests; reading mode moves focus there. True once in view. */
	navigateTo(path: readonly number[], offset?: number): Promise<boolean>;
}

/** Raw offsets `[start, end)` in the text block at `path`, the scrolled block itself when absent. */
export interface TextSpan {
	path?: readonly number[];
	start: number;
	end: number;
}

export function createEditorRects(deps: {
	/** The element the block measures as, chrome included. */
	getBlockBoxByPath: (path: number[]) => HTMLElement | null;
	/** The block's own text element, where its raw offsets live. */
	getBlockElByPath: (path: number[]) => HTMLElement | null;
	/** The caret's box at raw `offset` of `el`, injected as `caretRectAt` is. */
	caretRectAtRaw: (el: HTMLElement, offset: number) => DOMRect | null;
	getBlockComponent: (path: number[]) => BlockComponent | null;
	/** Mounts `path`, opening a collapsed body on the way: every caller here is a navigation. */
	revealPath: (path: number[]) => Promise<unknown>;
	getEditorRoot: () => HTMLElement | null;
	scroll: Pick<ScrollOwner, 'place'>;
	ownsRange: () => boolean;
	/** Whether a widget is selected whole. */
	holdsWidget: () => boolean;
	/** True for nodes in the host's `header` snippet: inside the root, but not this
	 *  editor's content. */
	isHostChrome: (node: Node | null) => boolean;
	/** Put a caret at a raw offset in `path` through the caret landing, as a navigation. Injected
	 *  because this file owns geometry, not the selection model. */
	landCaretAt: (path: number[], offset: number) => Promise<boolean>;
	/** The editor's one measure of a collapsed caret, injected as `landCaretAt` is. */
	caretRectAt: (root: ParentNode, node: Node, offset: number) => DOMRect | null;
	/** The editor's reader of the browser's selection, injected as `landCaretAt` is. */
	readSelection: () => NativeSelectionRead | null;
}): EditorRects {
	const rangeRects = (path: number[], start: number, end: number): DOMRect[] =>
		deps.getBlockComponent(path)?.measurePartialRects?.(start, end) ?? [];
	return {
		blockRect(path) {
			return deps.getBlockBoxByPath(path)?.getBoundingClientRect() ?? null;
		},
		rangeRects,
		caretRect() {
			// Read `SelectionState`, not the `data-painted-range` attribute: a deferred `$effect`
			// writes the attribute, so it lags the synchronous `selectionChange` emit.
			if (deps.ownsRange() || deps.holdsWidget()) return null;
			const root = deps.getEditorRoot();
			if (!root) return null;
			const range = deps.readSelection()?.range;
			if (!range) return null;
			if (!root.contains(range.commonAncestorContainer)) return null;
			// A caret in the host's header snippet is inside the root but is not a document
			// caret; reporting it would float caret-following controls over the host's field.
			if (deps.isHostChrome(range.commonAncestorContainer)) return null;
			if (!range.collapsed) return range.getBoundingClientRect();
			const block = range.startContainer.parentElement?.closest<HTMLElement>('[data-block-path]');
			return (
				deps.caretRectAt(block ?? root, range.startContainer, range.startOffset) ??
				range.getBoundingClientRect()
			);
		},
		async reveal(path) {
			await deps.revealPath(path);
			return deps.getBlockBoxByPath(path) != null;
		},
		async scrollTo(path, opts) {
			const p = [...path];
			const block = opts?.block ?? 'nearest';
			const at = opts?.at;
			const show: PositionRead | 'block' = !at
				? 'block'
				: () => {
						const leaf = [...(at.path ?? p)];
						const el = deps.getBlockElByPath(leaf);
						const range = at.end > at.start ? rangeRects(leaf, at.start, at.end)[0] : null;
						const rect = el && (range ?? deps.caretRectAtRaw(el, at.start));
						return el && rect ? { el, rect } : null;
					};
			// Placed before the first await so the hold survives the gesture that started this
			// scroll (a match click's pointerdown releases, then this places again).
			const placement = deps.scroll.place(p, { block, hold: opts?.hold !== false, show });
			await deps.revealPath(p);
			return placement.scroll();
		},
		navigateTo(path, offset = CURSOR_START) {
			return deps.landCaretAt([...path], offset);
		}
	};
}
