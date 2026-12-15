// @vitest-environment jsdom
// Geometry is real only in a browser (e2e covers the pixels), but the order `scrollTo` does
// things in is plain wiring: place before the mount, mount before the scroll. What the placement
// then does is the scroll owner's, in `scroll-owner-placement.test.ts`. The answers that are not
// geometry (a path nothing mounts, a caret that is not one) are plain wiring too.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { createEditorRects } from '../editor-rects';
import type { PlaceOptions } from '../windowing/scroll-owner';
import { headless } from '#lib/testing.js';
import { caretBoxOf } from '../browser/visual-lines';
import { readNativeSelection } from '../browser/selection-read';

headless();

function makeRects(over: Partial<Parameters<typeof createEditorRects>[0]> = {}) {
	const order: string[] = [];
	const place = vi.fn((_path: readonly number[], _opts: PlaceOptions) => {
		order.push('place');
		return {
			scroll: async () => {
				order.push('scroll');
				return true;
			}
		};
	});
	const rects = createEditorRects({
		getBlockBoxByPath: () => null,
		getBlockElByPath: () => null,
		caretRectAtRaw: () => null,
		getBlockComponent: () => null,
		revealPath: async () => {
			order.push('reveal');
		},
		getEditorRoot: () => null,
		scroll: { place },
		ownsRange: () => false,
		holdsWidget: () => false,
		caretInDocument: () => true,
		caretBoxOf,
		readSelection: readNativeSelection,
		...over
	});
	return { rects, order, place };
}

describe('EditorRects.scrollTo', () => {
	it('places before revealing, then scrolls', async () => {
		const { rects, order } = makeRects();
		await rects.scrollTo([4]);
		// The placement must happen synchronously before the first await: the gesture that starts
		// the scroll (a Previous-match click) releases the held block on pointerdown.
		expect(order).toEqual(['place', 'reveal', 'scroll']);
	});

	it('defaults to a held nearest placement at the full path', async () => {
		const { rects, place } = makeRects();
		expect(await rects.scrollTo([4, 2])).toBe(true);
		expect(place).toHaveBeenCalledWith([4, 2], { block: 'nearest', hold: true, show: 'block' });
	});

	it('passes a centred, unheld request through as asked', async () => {
		const { rects, place } = makeRects();
		await rects.scrollTo([4], { block: 'center', hold: false });
		expect(place).toHaveBeenCalledWith([4], { block: 'center', hold: false, show: 'block' });
	});
});

describe('EditorRects.reveal and scrollTo on a path nothing mounts', () => {
	it('reveal resolves false when no element stands at the path after the mount', async () => {
		const { rects } = makeRects({ getBlockBoxByPath: () => null });
		expect(await rects.reveal([99])).toBe(false);
	});

	it('reveal resolves true once the mount leaves an element at the path', async () => {
		const el = document.createElement('div');
		const { rects } = makeRects({ getBlockBoxByPath: () => el });
		expect(await rects.reveal([2])).toBe(true);
	});

	it('scrollTo resolves with what the placement reports, false when it never came into view', async () => {
		const place = vi.fn(() => ({ scroll: async () => false }));
		const { rects } = makeRects({ scroll: { place } });
		expect(await rects.scrollTo([99])).toBe(false);
	});
});

// The caret lives in the browser's own selection; these put a real range in a jsdom root.
describe('EditorRects.caretRect', () => {
	const mounted: HTMLElement[] = [];

	function rootWithCaret(): { root: HTMLElement; text: Text } {
		const root = document.createElement('div');
		const text = document.createTextNode('caret here');
		root.append(text);
		document.body.append(root);
		mounted.push(root);
		const range = document.createRange();
		range.setStart(text, 2);
		range.collapse(true);
		const selection = window.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		return { root, text };
	}

	afterEach(() => {
		window.getSelection()?.removeAllRanges();
		mounted.splice(0).forEach((el) => el.remove());
	});

	it('reports the caret that sits in the editor, measured at its own position', () => {
		const { root, text } = rootWithCaret();
		const box = new DOMRect(1, 2, 0, 3);
		const asked: unknown[] = [];
		const caretBoxOf = (...at: unknown[]) => (asked.push(at), box);
		const { rects } = makeRects({ getEditorRoot: () => root, caretBoxOf });
		expect([rects.caretRect(), asked]).toEqual([box, [[root, text, 2]]]);
	});

	// Miss-analysis: the browser held a real caret in every caret-rect check but one, so the
	// held-aside range of a cross-block selection was never asked for as a caret below e2e.
	it('is null while a cross-block selection is active, however the browser selection reads', () => {
		const { root } = rootWithCaret();
		const { rects } = makeRects({ getEditorRoot: () => root, ownsRange: () => true });
		expect(rects.caretRect()).toBeNull();
	});

	// Miss-analysis: a selected widget held no browser caret until it kept one for input, and no
	// row asked the public rect for a caret nobody sees.
	it('is null while a widget is selected whole, whose caret is hidden under it', () => {
		const { root } = rootWithCaret();
		const { rects } = makeRects({ getEditorRoot: () => root, holdsWidget: () => true });
		expect(rects.caretRect()).toBeNull();
	});

	it('is null when nothing is selected', () => {
		const root = document.createElement('div');
		document.body.append(root);
		mounted.push(root);
		window.getSelection()?.removeAllRanges();
		const { rects } = makeRects({ getEditorRoot: () => root });
		expect(rects.caretRect()).toBeNull();
	});

	it('is null when the caret sits outside the editor root', () => {
		const { text } = rootWithCaret();
		const other = document.createElement('div');
		document.body.append(other);
		mounted.push(other);
		const { rects } = makeRects({ getEditorRoot: () => other });
		expect(text.isConnected).toBe(true);
		expect(rects.caretRect()).toBeNull();
	});

	// Miss-analysis: the only field row was the host's header, so the editor's own fields (the find
	// bar, a link card) answered the field's box through a caret check written for one of them.
	it('is null while the editor holds no selection, whatever field holds the browser’s', () => {
		const { root } = rootWithCaret();
		const { rects } = makeRects({ getEditorRoot: () => root, caretInDocument: () => false });
		expect(rects.caretRect()).toBeNull();
	});

	it('is null before the editor root is bound', () => {
		rootWithCaret();
		const { rects } = makeRects({ getEditorRoot: () => null });
		expect(rects.caretRect()).toBeNull();
	});
});
