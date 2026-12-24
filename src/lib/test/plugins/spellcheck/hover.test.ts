import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createSpellHover,
	HOVER_GRACE_MS,
	HOVER_OPEN_MS,
	type SpellHoverTiming,
	type SpellMenuHandle
} from '#packages/spellcheck/src/hover.js';
import type { Misspelling } from '#packages/spellcheck/src/words.js';
import type { MarkAt } from '#lib/plugin.js';

const word: Misspelling = { from: 4, to: 8, word: 'tset' };
const other: Misspelling = { from: 12, to: 19, word: 'speling' };
const at = (x: number): MarkAt => ({
	range: { from: 4, to: 8 },
	anchor: { left: x, top: 10, right: x + 30, bottom: 30 } as DOMRect,
	rects: []
});

function harness(
	state: { menus?: boolean; range?: boolean; onMenu?: boolean } = {},
	timing?: SpellHoverTiming
) {
	const opened: { word: string; x: number }[] = [];
	const closed: string[] = [];
	const taken: string[] = [];
	let live: SpellMenuHandle | null = null;
	const open = vi.fn((m: Misspelling, where: MarkAt): SpellMenuHandle => {
		opened.push({ word: m.word, x: where.anchor.left });
		let isOpen = true;
		const handle = {
			isOpen: () => isOpen,
			close: () => {
				if (isOpen) closed.push(m.word);
				isOpen = false;
			},
			takeKeys: () => void taken.push(m.word)
		};
		live = handle;
		return handle;
	});
	const hoverer = createSpellHover(
		{
			open,
			menusOpen: () => (state.menus ?? false) || !!live?.isOpen(),
			rangeSelected: () => state.range ?? false,
			pointerOnMenu: () => state.onMenu ?? false
		},
		timing
	);
	// The pointer settles on the word: hover, then the rest the menu waits for.
	const rest = (m: Misspelling, x: number) => {
		hoverer.hover(m, at(x));
		vi.advanceTimersByTime(HOVER_OPEN_MS);
	};
	return { hoverer, opened, closed, taken, rest, isOpen: () => !!live?.isOpen() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createSpellHover', () => {
	it('opens the menu once the pointer has rested on the word, not before', () => {
		const h = harness();
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
		expect(h.opened).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(h.opened).toEqual([{ word: 'tset', x: 40 }]);
	});

	it('a pointer that passes over the word opens nothing', () => {
		const h = harness();
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(HOVER_OPEN_MS / 2);
		h.hoverer.left();
		vi.advanceTimersByTime(HOVER_OPEN_MS);
		expect(h.opened).toEqual([]);
	});

	it('moving on to another word restarts the rest, then moves the menu there', () => {
		const h = harness();
		h.rest(word, 40);
		h.hoverer.left();
		h.hoverer.hover(other, at(120));
		vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
		expect(h.opened).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(h.closed).toEqual(['tset']);
		expect(h.opened.at(-1)).toEqual({ word: 'speling', x: 120 });
	});

	it('keeps the menu through the grace after the hover ends, then closes it', () => {
		const h = harness();
		h.rest(word, 40);
		h.hoverer.left();
		vi.advanceTimersByTime(HOVER_GRACE_MS - 1);
		expect(h.isOpen()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(h.isOpen()).toBe(false);
	});

	it('leaves the menu open when the pointer reached it, and closes it once the pointer leaves', () => {
		const state = { onMenu: false };
		const h = harness(state);
		h.rest(word, 40);
		state.onMenu = true;
		h.hoverer.left();
		vi.advanceTimersByTime(HOVER_GRACE_MS);
		expect(h.isOpen()).toBe(true);
		state.onMenu = false;
		h.hoverer.menuLeft();
		vi.advanceTimersByTime(HOVER_GRACE_MS);
		expect(h.isOpen()).toBe(false);
	});

	it('a hover back onto the word within the grace cancels the close and keeps the same menu', () => {
		const h = harness();
		h.rest(word, 40);
		h.hoverer.left();
		vi.advanceTimersByTime(HOVER_GRACE_MS / 2);
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(HOVER_OPEN_MS);
		expect(h.isOpen()).toBe(true);
		expect(h.opened).toHaveLength(1);
	});

	it('opens nothing over another menu or a selected range, but the keyboard route opens at once', () => {
		const busy = harness({ menus: true });
		busy.rest(word, 40);
		expect(busy.opened).toEqual([]);
		const selecting = harness({ range: true });
		selecting.rest(word, 40);
		expect(selecting.opened).toEqual([]);
		selecting.hoverer.activate(word, at(40));
		expect(selecting.opened).toEqual([{ word: 'tset', x: 40 }]);
	});

	// Missed: every row held the other menu open or shut for the whole rest; none closed it mid-rest.
	it('another menu opening ends the rest, so its closing before the rest is up opens nothing', () => {
		const state = { menus: false };
		const h = harness(state);
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(HOVER_OPEN_MS / 4);
		state.menus = true;
		h.hoverer.menuOpened();
		vi.advanceTimersByTime(HOVER_OPEN_MS / 4);
		state.menus = false;
		vi.advanceTimersByTime(HOVER_OPEN_MS);
		expect(h.opened).toEqual([]);
		h.rest(word, 40);
		expect(h.opened).toEqual([{ word: 'tset', x: 40 }]);
	});

	it('the keyboard route on the word whose menu shows keeps that menu', () => {
		const h = harness();
		h.rest(word, 40);
		h.hoverer.activate(word, at(40));
		expect(h.opened).toHaveLength(1);
		expect(h.closed).toEqual([]);
	});

	it('the keyboard route on the word whose menu a hover showed hands that menu the keys', () => {
		const h = harness();
		h.rest(word, 40);
		expect(h.taken).toEqual([]);
		h.hoverer.activate(word, at(40));
		expect(h.taken).toEqual(['tset']);
	});

	it('rests 400 ms before opening and gives the pointer 300 ms to reach the menu', () => {
		const h = harness();
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(399);
		expect(h.opened).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(h.opened).toHaveLength(1);
		h.hoverer.left();
		vi.advanceTimersByTime(299);
		expect(h.isOpen()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(h.isOpen()).toBe(false);
	});

	it('a given rest and grace replace the two defaults', () => {
		const h = harness({}, { openDelay: 100, closeDelay: 50 });
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(99);
		expect(h.opened).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(h.opened).toHaveLength(1);
		h.hoverer.left();
		vi.advanceTimersByTime(49);
		expect(h.isOpen()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(h.isOpen()).toBe(false);
	});

	it('a rest of zero opens as soon as the pointer settles', () => {
		const h = harness({}, { openDelay: 0 });
		h.hoverer.hover(word, at(40));
		vi.advanceTimersByTime(0);
		expect(h.opened).toHaveLength(1);
	});

	it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
		'a rest of %s is no delay at all, so the default stands',
		(openDelay) => {
			const h = harness({}, { openDelay });
			h.hoverer.hover(word, at(40));
			vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
			expect(h.opened).toEqual([]);
			vi.advanceTimersByTime(1);
			expect(h.opened).toHaveLength(1);
		}
	);

	it('dispose closes what is open and drops a pending open and close', () => {
		const h = harness();
		h.rest(word, 40);
		h.hoverer.left();
		h.hoverer.hover(other, at(120));
		h.hoverer.dispose();
		expect(h.isOpen()).toBe(false);
		vi.advanceTimersByTime(HOVER_OPEN_MS + HOVER_GRACE_MS);
		expect(h.closed).toEqual(['tset']);
		expect(h.opened).toHaveLength(1);
	});
});
