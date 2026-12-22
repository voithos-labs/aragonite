// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
	clippingAncestors,
	firstScrollableDescendant,
	userScrollportFor
} from '../../windowing/scroll-ancestors';

// The two ancestor searches differ on one real layout: a rounded card (`overflow: hidden`, auto
// height) inside a scroller must autoscroll the scroller while bounded by both boxes.
describe('host-boundary walks', () => {
	let root: HTMLDivElement;

	beforeEach(() => {
		root = document.createElement('div');
		document.body.appendChild(root);
	});

	afterEach(() => {
		root.remove();
	});

	function nest(styles: Array<Partial<CSSStyleDeclaration>>): HTMLElement {
		let leaf: HTMLElement = root;
		for (const style of styles) {
			const el = document.createElement('div');
			Object.assign(el.style, style);
			leaf.appendChild(el);
			leaf = el;
		}
		return leaf;
	}

	const card = { overflowX: 'hidden', overflowY: 'hidden' };

	it('answers the window when the page viewport is what scrolls and bounds', () => {
		const leaf = nest([{}, {}]);
		// The whole page, not null: an editor the page scrolls is a real autoscroll answer, and a
		// caller reads null as "nothing to scroll".
		expect(userScrollportFor(leaf)).toBe(window);
		expect(clippingAncestors(leaf)).toEqual([]);
	});

	it('autoscroll skips a hidden card and finds the real scroller behind it', () => {
		const leaf = nest([{ overflowY: 'auto' }, card, {}]);
		const cardEl = leaf.parentElement!;
		expect(userScrollportFor(leaf)).toBe(cardEl.parentElement);
	});

	it('visibility collects the card and the scroller, innermost first', () => {
		const leaf = nest([{ overflowY: 'auto' }, card, {}]);
		const cardEl = leaf.parentElement!;
		expect(clippingAncestors(leaf)).toEqual([cardEl, cardEl.parentElement]);
	});

	// A box that clips can never be an autoscroll answer, since nothing it hid can be scrolled
	// back, but it is the tightest bound on what can be seen.
	it('a clipping pane bounds visibility and is never an autoscroll target', () => {
		const leaf = nest([{ overflowX: 'clip', overflowY: 'clip' }, {}]);
		const pane = leaf.parentElement!;
		expect(clippingAncestors(leaf)).toEqual([pane]);
		expect(userScrollportFor(leaf)).toBe(window);
	});

	// `html` or `body` scrolling is the window viewport, which callers already intersect with;
	// neither box is that rect.
	it('neither walk returns body or the document element', () => {
		document.body.style.overflowY = 'auto';
		try {
			const leaf = nest([{}]);
			expect(userScrollportFor(leaf)).toBe(window);
			expect(clippingAncestors(leaf)).toEqual([]);
		} finally {
			document.body.style.overflowY = '';
		}
	});
});

describe('firstScrollableDescendant', () => {
	let root: HTMLDivElement;

	beforeEach(() => {
		root = document.createElement('div');
		document.body.appendChild(root);
	});

	afterEach(() => {
		root.remove();
	});

	it('returns null when no descendant is scrollable', () => {
		root.innerHTML = '<div><div></div></div>';
		expect(firstScrollableDescendant(root)).toBeNull();
	});

	it('returns the first scrollable descendant in document order', () => {
		// root > nonScrollable > scrollableDescendant > leaf
		const a = document.createElement('div');
		const b = document.createElement('div');
		b.style.overflowX = 'auto';
		const c = document.createElement('div');
		root.appendChild(a);
		a.appendChild(b);
		b.appendChild(c);
		expect(firstScrollableDescendant(root)).toBe(b);
	});

	it('does not consider self', () => {
		root.style.overflowX = 'auto';
		expect(firstScrollableDescendant(root)).toBeNull();
	});

	it('prefers shallower scrollable over deeper', () => {
		const shallow = document.createElement('div');
		shallow.style.overflowY = 'scroll';
		const deeperParent = document.createElement('div');
		const deeper = document.createElement('div');
		deeper.style.overflowX = 'auto';
		root.appendChild(shallow);
		root.appendChild(deeperParent);
		deeperParent.appendChild(deeper);
		expect(firstScrollableDescendant(root)).toBe(shallow);
	});
});
