// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { clampMenuToViewport, followAnchor } from '#lib/components/menu/menu-anchor.svelte.js';

const VIEWPORT = { width: 1000, height: 800 };
const MENU = { width: 180, height: 220 };

describe('clampMenuToViewport', () => {
	it('leaves a menu that fits at its desired coordinate untouched', () => {
		expect(clampMenuToViewport({ x: 300, y: 200 }, MENU, VIEWPORT)).toEqual({ x: 300, y: 200 });
	});

	it('pulls a right-edge overflow back so the menu stays fully on-screen', () => {
		// x=950 would run the 180px menu 130px off a 1000px-wide viewport.
		const { x } = clampMenuToViewport({ x: 950, y: 200 }, MENU, VIEWPORT);
		expect(x).toBe(1000 - 180 - 8);
	});

	it('pulls a bottom-edge overflow back', () => {
		const { y } = clampMenuToViewport({ x: 300, y: 780 }, MENU, VIEWPORT);
		expect(y).toBe(800 - 220 - 8);
	});

	it('clamps a negative/near-zero coordinate to the margin', () => {
		expect(clampMenuToViewport({ x: -50, y: 2 }, MENU, VIEWPORT)).toEqual({ x: 8, y: 8 });
	});

	it('pins a menu larger than the viewport to the top-left margin', () => {
		expect(clampMenuToViewport({ x: 500, y: 500 }, { width: 1200, height: 900 }, VIEWPORT)).toEqual(
			{ x: 8, y: 8 }
		);
	});
});

describe('followAnchor', () => {
	const detach: (() => void)[] = [];
	afterEach(() => detach.splice(0).forEach((stop) => stop()));

	function menuOfSize(width: number, height: number): HTMLElement {
		const el = document.createElement('div');
		el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
		return el;
	}

	function opened(at: { x: number; y: number }, anchor: () => { x: number; y: number } | null) {
		Object.defineProperty(window, 'innerWidth', { value: VIEWPORT.width, configurable: true });
		Object.defineProperty(window, 'innerHeight', { value: VIEWPORT.height, configurable: true });
		const place = followAnchor(at.x, at.y, anchor);
		detach.push(place.attach(menuOfSize(MENU.width, MENU.height)));
		return place;
	}

	it('moves a menu opened at the bottom-right corner into the viewport once it is sized', () => {
		const place = opened({ x: 950, y: 780 }, () => null);
		expect({ left: place.left, top: place.top }).toEqual({ left: 812, top: 572 });
	});

	it('follows its anchor through a scroll and a resize, keeping the first shift', () => {
		let point = { x: 950, y: 780 };
		const place = opened(point, () => point);
		point = { x: 950, y: 700 };
		window.dispatchEvent(new Event('scroll'));
		expect(place.top).toBe(572 - 80);
		point = { x: 900, y: 700 };
		window.dispatchEvent(new Event('resize'));
		expect(place.left).toBe(812 - 50);
	});

	it('stops following once detached', () => {
		let point = { x: 300, y: 200 };
		const place = opened(point, () => point);
		detach.pop()?.();
		point = { x: 300, y: 100 };
		window.dispatchEvent(new Event('scroll'));
		expect(place.top).toBe(200);
	});
});
