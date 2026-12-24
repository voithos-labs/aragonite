/**
 * When an overlay inside a block measures (one drawn from outside the blocks tracks the layout
 * instead, `layout-track.ts`): after the flush that wired it, with every other block's reads, when
 * anything scrolls that can move what it sits over, when the block's box resizes, when text inside
 * it moves without a resize (`text-moves.ts`), and when a windowed table's mounted rows change,
 * since a raw scroll fires before those rows mount.
 */

import type { BlockComponent } from '../../block-component';
import { observeResize } from '../../windowing/observe-resize';
import { measureAfterRender } from '../../windowing/scroll-owner';
import type { TextMoves } from './text-moves';

export function wireOverlayRemeasure(opts: {
	el: HTMLElement;
	editorRoot: HTMLElement | null;
	blockRef: BlockComponent | undefined;
	measure: () => void;
	/** The editor's `ScrollOwner.measureSoon`. This one and `textMoves` are absent only for an
	 *  overlay mounted without the editor, which has no services to read. */
	measureSoon?: (run: () => void) => void;
	textMoves?: TextMoves;
}): () => void {
	const { el, editorRoot, blockRef, measure, textMoves } = opts;

	// A plain synchronous read, so the enclosing $effect depends on the table's row-window $derived.
	blockRef?.mountedRowWindow?.();

	// Queued, not now: a read between two mounting blocks' writes forces a layout per block.
	let live = true;
	(opts.measureSoon ?? measureAfterRender)(() => live && measure());

	const disposers: Array<() => void> = [() => (live = false)];

	// Scroll doesn't bubble, so the capture phase is what hears every scroller inside the root.
	const scope = editorRoot ?? el;
	const onScroll = ({ target }: Event) => {
		if (target instanceof Node && (target.contains(el) || el.contains(target))) measure();
	};
	scope.addEventListener('scroll', onScroll, { capture: true, passive: true });
	disposers.push(() => scope.removeEventListener('scroll', onScroll, { capture: true }));

	// The block's own box changing under a live range (a paragraph set to a heading) moves the
	// text the rects were measured against.
	disposers.push(observeResize(el, () => measure()));
	if (textMoves) disposers.push(textMoves.watch(el, measure));

	return () => disposers.forEach((dispose) => dispose());
}
