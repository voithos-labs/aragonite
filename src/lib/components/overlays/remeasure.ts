/**
 * When an overlay measures: after the flush that wired it, with every other block's reads, when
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
	/** What the overlay sits over, when that isn't `el`: an overlay drawn over the editor rather
	 *  than inside a block must name its picture or text, or a scroller around it goes unheard. */
	anchor?: () => Element | null | undefined;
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
		const anchor = opts.anchor ? opts.anchor() : el;
		if (anchor && target instanceof Node && (target.contains(anchor) || anchor.contains(target)))
			measure();
	};
	scope.addEventListener('scroll', onScroll, { capture: true, passive: true });
	disposers.push(() => scope.removeEventListener('scroll', onScroll, { capture: true }));

	// The block's own box changing under a live range (a paragraph set to a heading) moves the
	// text the rects were measured against. An overlay over the editor sizes itself, so isn't watched.
	if (!opts.anchor) disposers.push(observeResize(el, () => measure()));
	if (textMoves) disposers.push(textMoves.watch(el, measure));

	return () => disposers.forEach((dispose) => dispose());
}
