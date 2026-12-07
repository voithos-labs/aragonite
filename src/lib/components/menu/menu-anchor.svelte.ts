/**
 * Where an editor menu sits: on the point it opened at, following that point through a scroll or
 * a resize, and moved into the viewport once, when its size is first known. Moving it again would
 * float it over unrelated content, so a menu scrolled away leaves the viewport with what it opened on.
 */

export interface Point {
	x: number;
	y: number;
}

/** The open point as an offset into `el`'s box, so a scroll re-reads it where the element is now
 *  rather than where the viewport left it. */
export function anchorOn(el: Element, point: Point): () => Point {
	const rect = el.getBoundingClientRect();
	const dx = point.x - rect.left;
	const dy = point.y - rect.top;
	return () => {
		const now = el.getBoundingClientRect();
		return { x: now.left + dx, y: now.top + dy };
	};
}

/**
 * Clamp a fixed-position menu's top-left into the viewport, less `margin`, since menus open
 * at a raw pointer coordinate. One larger than the viewport is pinned to the top left.
 */
export function clampMenuToViewport(
	desired: Point,
	menu: { width: number; height: number },
	viewport: { width: number; height: number },
	margin = 8
): Point {
	const maxX = Math.max(margin, viewport.width - menu.width - margin);
	const maxY = Math.max(margin, viewport.height - menu.height - margin);
	return {
		x: Math.min(Math.max(margin, desired.x), maxX),
		y: Math.min(Math.max(margin, desired.y), maxY)
	};
}

/** A menu's place: its `left` and `top`, and the attachment its root element takes. */
export interface MenuPlace {
	readonly left: number;
	readonly top: number;
	attach(menu: HTMLElement): () => void;
}

/** The place of a menu opened at `x`, `y`; `anchor` answers where that point is now. */
export function followAnchor(x: number, y: number, anchor: () => Point | null): MenuPlace {
	let at = $state({ x, y });
	let shift = $state<Point | null>(null);
	return {
		get left() {
			return at.x + (shift?.x ?? 0);
		},
		get top() {
			return at.y + (shift?.y ?? 0);
		},
		attach(menu) {
			const rect = menu.getBoundingClientRect();
			const clamped = clampMenuToViewport(
				{ x, y },
				{ width: rect.width, height: rect.height },
				{ width: window.innerWidth, height: window.innerHeight }
			);
			shift = { x: clamped.x - x, y: clamped.y - y };
			const follow = () => {
				const next = anchor();
				if (next) at = next;
			};
			window.addEventListener('scroll', follow, { capture: true, passive: true });
			window.addEventListener('resize', follow, { passive: true });
			return () => {
				window.removeEventListener('scroll', follow, { capture: true });
				window.removeEventListener('resize', follow);
			};
		}
	};
}
