// @vitest-environment jsdom
// The sideways half of revealing a position: each box around it that scrolls sideways moves the least
// distance that shows it. Miss-analysis: only the arrow keys' caret had it, so no test ran a find match
// or a landed caret against a box narrower than its line.
import { describe, it, expect, afterEach } from 'vitest';
import { showSideways } from '../../windowing/scroll-owner';

/** A box 100px wide at x 0, holding 1000px of content, scrolled to `start`. */
function box(start = 0, overflowX = 'auto'): HTMLElement {
	const el = document.createElement('div');
	el.style.overflowX = overflowX;
	let scrollLeft = start;
	Object.defineProperties(el, {
		scrollWidth: { get: () => 1000 },
		clientWidth: { get: () => 100 },
		clientLeft: { get: () => 0 },
		scrollLeft: { get: () => scrollLeft, set: (v: number) => (scrollLeft = v) }
	});
	el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
	document.body.append(el);
	return el;
}

/** The rect of content at `[left, right)` in the box's content, as it sits now. */
const at = (el: HTMLElement, left: number, right: number) => () =>
	new DOMRect(left - el.scrollLeft, 0, right - left, 20);

afterEach(() => document.body.replaceChildren());

describe('showSideways', () => {
	it('scrolls a rect past the right edge until its right edge shows', () => {
		const el = box();
		showSideways(el, at(el, 300, 340));
		expect(el.scrollLeft).toBe(240);
	});

	it('scrolls a rect past the left edge until its left edge shows', () => {
		const el = box(500);
		showSideways(el, at(el, 300, 340));
		expect(el.scrollLeft).toBe(300);
	});

	it('shows the left edge of a rect wider than the box', () => {
		const el = box();
		showSideways(el, at(el, 300, 600));
		expect(el.scrollLeft).toBe(300);
	});

	it('moves nothing for a rect that already shows, or a box that does not scroll sideways', () => {
		const shown = box(0);
		showSideways(shown, at(shown, 20, 60));
		expect(shown.scrollLeft).toBe(0);
		const clipped = box(0, 'hidden');
		showSideways(clipped, at(clipped, 300, 340));
		expect(clipped.scrollLeft).toBe(0);
	});

	it('gives a caret drawn at no width a pixel, so it shows inside the edge', () => {
		const el = box();
		showSideways(el, at(el, 300, 300));
		expect(el.scrollLeft).toBe(201);
	});
});
