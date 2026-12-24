/**
 * Holds a windowed list's box at its table height while a window change renders (VR-16). The new
 * blocks mount one at a time, and a layout read between two of them would otherwise see a list
 * short by the rest and clamp the scroll to it. Call during init of the component that renders
 * the list's spacers.
 */
import { aroundRender } from '../around-render.svelte';
import type { WindowResult } from './block-window.svelte';
import type { ScrollOwner } from './scroll-owner';

/** `afterMeasures` is the editor's scroll owner's, absent only in a bare mount. */
export function useWindowFloor(
	getBox: () => HTMLElement | null | undefined,
	getWindow: () => WindowResult | undefined,
	afterMeasures: ScrollOwner['afterMeasures'] | undefined
): void {
	let held: { box: HTMLElement; px: number; nearEnd: boolean } | null = null;
	aroundRender(
		getWindow,
		(win) => {
			const box = getBox();
			if (!box || !win?.active || win.floorPx <= 0) return;
			// A hold still waiting on its correction never shrinks: the page end would clamp the scroll.
			const px = held?.box === box ? Math.max(held.px, win.floorPx) : win.floorPx;
			box.style.minHeight = `${px}px`;
			// The list's end within one window of what's mounted, where a correction can reach it.
			const nearEnd = win.bottomSpacerPx <= win.floorPx - win.topSpacerPx - win.bottomSpacerPx;
			held = { box, px, nearEnd };
		},
		() => {
			const hold = held;
			if (!hold) return;
			const release = () => {
				if (held !== hold) return;
				hold.box.style.minHeight = '';
				held = null;
			};
			// Near the list's end a page shorter than the tables clamps the scroll, so the hold waits for
			// the mounted heights and their correction, still before the browser's size reports.
			if (afterMeasures && hold.nearEnd) afterMeasures(release);
			else release();
		}
	);
}
