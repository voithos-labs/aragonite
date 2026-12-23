/**
 * The scroll container windowing measures, as one shape whatever owns the scroll: the editor root
 * under `scrollMode="self"`, the ancestor `userScrollportFor` resolves (or the page viewport) under
 * `"host"`. Everything outside `windowing/scroll-owner.ts` holds the read-only `ScrollportReader`.
 * See `docs/design/virtual-rendering.md`.
 */
import type { UserScrollport } from './scroll-ancestors';

export interface ScrollportReader {
	/** Client-coordinate top of the visible box; 0 when the page viewport is the scroll container.
	 *  Paired with a block's own client rect, it maps that block into the container's content space. */
	viewportTop(): number;
	viewportHeight(): number;
	/** Width available to content, for the height estimator's line-wrap estimates. */
	contentWidth(): number;
	scrollTop(): number;
	/** Fires on user and programmatic scrolls alike; returns the unsubscribe. */
	subscribe(onScroll: () => void): () => void;
}

/** The writable scroll container, which only the scroll owner holds. */
export interface Scrollport extends ScrollportReader {
	setScrollTop(value: number): void;
	/** The scroll position that shows the content's end, as laid out now. */
	endTop(): number;
	/** Move by `delta`. The only relative write: see {@link withRelativeScroll}. */
	scrollBy(delta: number): void;
}

export function createScrollport(target: UserScrollport): Scrollport {
	return withRelativeScroll(
		target === window ? pageScrollport() : elementScrollport(target as HTMLElement)
	);
}

/** Adds the relative write every scroll correction goes through. The container snaps a fractional
 *  write to a device pixel, so the refused fraction is kept, or a run of corrections would drift. */
export function withRelativeScroll(base: Omit<Scrollport, 'scrollBy'>): Scrollport {
	let carried = 0;
	let written: number | null = null;
	return {
		...base,
		setScrollTop(value) {
			base.setScrollTop(value);
			carried = 0;
			written = null;
		},
		scrollBy(delta) {
			const from = base.scrollTop();
			// Anything that moved the scroll container since our own write (the user, a
			// scroll-into-view) leaves the kept fraction describing a position nobody holds any more.
			const target = from + (written === from ? carried : 0) + delta;
			base.setScrollTop(target);
			written = base.scrollTop();
			const refused = target - written;
			// Only the snap's own fraction is kept; a clamp at either end is a real refusal.
			carried = Math.abs(refused) < 1 ? refused : 0;
		}
	};
}

// ── Internal ───────────────────────────────────────────────────────────────

function elementScrollport(el: HTMLElement): Omit<Scrollport, 'scrollBy'> {
	return {
		viewportTop: () => el.getBoundingClientRect().top,
		viewportHeight: () => el.clientHeight,
		contentWidth: () => el.clientWidth,
		scrollTop: () => el.scrollTop,
		setScrollTop: (value) => {
			el.scrollTop = value;
		},
		endTop: () => el.scrollHeight - el.clientHeight,
		subscribe(onScroll) {
			el.addEventListener('scroll', onScroll, { passive: true });
			return () => el.removeEventListener('scroll', onScroll);
		}
	};
}

/** The page's own viewport, measured through the visible viewport but written through
 *  `document.scrollingElement`, the only thing that moves (as `selection/autoscroll.ts` does). */
function pageScrollport(): Omit<Scrollport, 'scrollBy'> {
	const scroller = () => document.scrollingElement;
	return {
		viewportTop: () => 0,
		viewportHeight: () => document.documentElement.clientHeight,
		contentWidth: () => document.documentElement.clientWidth,
		scrollTop: () => scroller()?.scrollTop ?? 0,
		setScrollTop: (value) => {
			const el = scroller();
			if (el) el.scrollTop = value;
		},
		endTop: () => (scroller()?.scrollHeight ?? 0) - document.documentElement.clientHeight,
		subscribe(onScroll) {
			window.addEventListener('scroll', onScroll, { passive: true });
			return () => window.removeEventListener('scroll', onScroll);
		}
	};
}
