// @vitest-environment jsdom
// Miss-analysis: who owns the scroll position was four predicates in four files, each tested on
// its own, so no test asked every writer the same three questions and a new writer answered none.
//
// Every scroll write, driven through the route that makes it, under each owner of the position.
// The expected values are what each route did before it went through the owner.
import { fixtureReading } from '../harness/fixture-grammar';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { rendered } from '#lib/rendered.js';
import { installHeaderSlotCompensation } from '../../components/editor-root/geometry';
import { parse } from '../../core/parser';
import { createCaretMemory } from '../../caret/caret-memory';
import { docPathFrom } from '../../core/coordinate-spaces';
import { createEditorRects } from '../../editor-rects';
import type { EditorDoc, EditorServices } from '../../editor-keys';
import type { ScrollOwner } from '../../windowing/scroll-owner';
import { refSlotsOver } from '../../block-lists/child-refs';
import { createCaretLanding } from '../../selection/caret-landing';
import { createSelectionState } from '../../selection/selection-state.svelte';
import { stubBlockComponent } from '../../testing/headless-actions';
import {
	heightsOracle,
	liveChildren,
	makePara,
	mountListWindowing,
	type MountedListWindowing
} from '../harness/list-windowing.svelte';
import { stubScrollOwner, stubScrollport } from '../harness/stub-scrollport';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { caretBoxOf } from '../../browser/visual-lines';
import { readNativeSelection } from '../../browser/selection-read';
import { unmountedRangeInput } from '#lib/test/harness/held-range-input.js';

const COLUMNS = ['host anchoring holds', 'a held placement is live', 'free'] as const;
type Column = (typeof COLUMNS)[number];

// Offsets b0@0 b1@10 b2@30 b3@60 b4@100 b5@150; b3 sits at the top of the viewport.
const HEIGHTS: Record<string, number> = { b0: 10, b1: 20, b2: 30, b3: 40, b4: 50, b5: 60 };
const OFFSETS = [0, 10, 30, 60, 100, 150];
const START = 60;
// A block the table has no measurement for takes the estimate.
const ESTIMATE = 10;
const GROWTH = 30;
// The held column holds b5, off the top of the viewport, so a re-place is told apart from a delta.
const HELD = 5;
const HELD_TOP = 150;
// Where a view swap's short layout left the scroll container.
const CLAMPED = 25;
// Between blocks, so no held block sits on the viewport's top.
const OFF_TARGET = 77;

interface Fixture extends MountedListWindowing {
	live: { children: ReturnType<typeof makePara>[]; ids: string[] };
	/** What each `scrollIntoView` was asked, by path. */
	scrolled: string[];
	blockEl: (path: number[]) => HTMLElement;
	growHeaderBy(px: number): void;
}

function fixture(
	column: Column,
	opts: {
		scrollTop?: number;
		focused?: string[];
		domTop?: (index: number) => number;
		maxScrollTop?: number;
	} = {}
): Fixture {
	const live = liveChildren(
		[0, 1, 2, 3, 4, 5].map((i) => makePara(`p${i}\n`)),
		['b0', 'b1', 'b2', 'b3', 'b4', 'b5']
	);
	const scrolled: string[] = [];
	const box: { port?: MountedListWindowing['port']; header: number } = { header: 0 };
	const blockEl = (path: number[]) => {
		const el = document.createElement('div');
		// Where the block sits on screen now, so a placement records a real landing.
		const top = () =>
			(opts.domTop?.(path[0]) ?? OFFSETS[path[0]] ?? 0) - (box.port?.scrollTop() ?? 0);
		el.getBoundingClientRect = () => ({ top: top(), bottom: top() + 10 }) as DOMRect;
		el.scrollIntoView = (o) => scrolled.push(`${JSON.stringify(path)} ${JSON.stringify(o)}`);
		return el;
	};
	const scope = mountListWindowing({
		oracle: heightsOracle(HEIGHTS, ESTIMATE),
		children: live.children,
		ids: live.ids,
		listHeight: 210,
		maxScrollTop: opts.maxScrollTop,
		getFocusIds: () => opts.focused ?? null,
		// A header above the list pushes the list down as it grows.
		chromeAbove: () => box.header,
		ownerDeps: {
			editorCorrects: () => column !== 'host anchoring holds',
			getBlockBoxByPath: blockEl
		}
	});
	box.port = scope.port;
	scope.port.setScrollTop(opts.scrollTop ?? START);
	if (column === 'a held placement is live') {
		scope.owner.place([HELD], { block: 'nearest', hold: true, show: 'block' });
	}
	const growHeaderBy = (px: number) => (box.header += px);
	return { ...scope, live, scrolled, blockEl, growHeaderBy };
}

/** Block `index` measures 30px taller than the table had it. */
function measureTaller(f: Fixture, index: number): void {
	const id = `b${index}`;
	f.windowing.registerChild(id, {
		index,
		readHeight: () => HEIGHTS[id] + GROWTH
	});
	f.windowing.measureChildNow(id);
}

/** b2 grows, above the block at the viewport's top. */
const measureB2Taller = (f: Fixture) => measureTaller(f, 2);

/** The held block at the viewport's top grows, so holding it writes nothing, while a placed target
 *  below it moves by the growth. */
const measureTopBlockTaller = (f: Fixture) => measureTaller(f, 3);

// ── Routes that only a browser drives ────────────────────────────────────────

class FakeResizeObserver {
	static last: FakeResizeObserver | null = null;
	constructor(private callback: ResizeObserverCallback) {
		FakeResizeObserver.last = this;
	}
	observe(): void {}
	disconnect(): void {}
	report(): void {
		this.callback([], this as unknown as ResizeObserver);
	}
}

beforeEach(() => {
	(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
});

afterEach(() => {
	delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

function growHeader(f: Fixture): void {
	const el = document.createElement('div');
	let height = 40;
	el.getBoundingClientRect = () => ({ height }) as DOMRect;
	const uninstall = installHeaderSlotCompensation({
		el,
		port: f.owner.port,
		compensate: f.rootScroll.compensate
	});
	// The observer reports after layout, when the list below has already moved down.
	f.growHeaderBy(GROWTH);
	height += GROWTH;
	FakeResizeObserver.last!.report();
	uninstall();
}

function scrollToB4(f: Fixture): Promise<boolean> {
	const rects = createEditorRects({
		getBlockBoxByPath: () => null,
		getBlockElByPath: () => null,
		caretRectAtRaw: () => null,
		getBlockComponent: () => null,
		revealPath: async () => {},
		getEditorRoot: () => null,
		scroll: f.owner,
		ownsRange: () => false,
		holdsWidget: () => false,
		caretInDocument: () => true,
		caretBoxOf,
		readSelection: readNativeSelection
	});
	return rects.scrollTo([4]);
}

/** An edit's caret landing on b4, over mounted headless blocks. */
async function landOnB4(f: Fixture): Promise<void> {
	const doc = parse(f.live.children.map((c) => c.raw).join('\n'));
	const refs = f.live.children.map(() => stubBlockComponent());
	const landing = createCaretLanding({
		caretWriter: testCaretWriter,
		getDoc: () => doc,
		root: {
			count: () => refs.length,
			refs: refSlotsOver(refs),
			windowing: { revealChild: async () => {}, isInWindow: () => true }
		},
		selectionState: createSelectionState({ getDoc: () => doc }),
		caretMemory: createCaretMemory(),
		// Below the viewport to the landing's own check, so it places; the owner measures the real spot.
		getBlockElByPath: (path) => {
			const el = f.blockEl(path);
			el.getBoundingClientRect = () => ({ top: 600, bottom: 610 }) as DOMRect;
			return el;
		},
		getBlockBoxByPath: (path) => f.blockEl(path),
		getEditorRoot: () => null,
		focusInText: () => true,
		heldRangeInput: unmountedRangeInput,
		scroll: f.owner,
		reading: fixtureReading()
	});
	const pos = { path: docPathFrom([4]), offset: 0 };
	await landing.land(pos);
}

/** The block the owner keeps still on the next change, read by growing the block at the
 *  viewport's top: a placement still aimed at b5, with no landing recorded, sends it to b5's top. */
async function stillHoldsB5(f: Fixture): Promise<void> {
	measureTopBlockTaller(f);
	await rendered();
	expect(f.port.scrollTop()).toBe(HELD_TOP + GROWTH);
}

/** The older hold on b5 is gone: a growth above the viewport only shifts the page by itself,
 *  where a live hold would send it to b5's top. */
async function holdsNothing(f: Fixture): Promise<void> {
	const before = f.port.scrollTop();
	measureB2Taller(f);
	await rendered();
	expect(f.port.scrollTop()).toBe(before + GROWTH);
}

/** Moved by `px` with no block scrolled into view: a least-distance scroll, not a placement. */
function shownBy(px: number): (f: Fixture) => void {
	return (f) => {
		expect(f.scrolled).toEqual([]);
		expect(f.port.scrollTop()).toBe(START + px);
	};
}

// ── The table ────────────────────────────────────────────────────────────────

interface Row {
	name: string;
	/** Where the scroll starts, when not at b3's top. */
	scrollTop?: number;
	focused?: string[];
	run(f: Fixture): Promise<unknown> | void;
	/** Read after the render that closes the round the run opened. */
	expect: Record<Column, (f: Fixture) => Promise<void> | void>;
}

const scrollTopIs = (top: number) => (f: Fixture) => expect(f.port.scrollTop()).toBe(top);

const ROWS: Record<keyof ScrollWrites, Row[]> = {
	beginRound: [
		{
			name: 'a root list measuring a block above the viewport',
			run: measureB2Taller,
			expect: {
				'host anchoring holds': scrollTopIs(START),
				'a held placement is live': scrollTopIs(HELD_TOP + GROWTH),
				free: scrollTopIs(START + GROWTH)
			}
		},
		// Miss-analysis: this row pinned the hold by index as the contract, so no row asked a write
		// above a held placement to keep the same block, and a host's write jumped the view a block.
		{
			name: 'a root list rebuild adding a block above the viewport',
			run: (f) => {
				f.live.children.splice(2, 0, makePara('new\n'));
				f.live.ids.splice(2, 0, 'bx');
				flushSync();
			},
			expect: {
				'host anchoring holds': scrollTopIs(START),
				// The placement follows b5 by id, pushed down by the new block; [5] now names b4.
				'a held placement is live': scrollTopIs(HELD_TOP + ESTIMATE),
				free: scrollTopIs(START + ESTIMATE)
			}
		},
		{
			name: 'a root list rebuild adding a block above the viewport and removing the placed one',
			run: (f) => {
				f.live.children.splice(HELD, 1);
				f.live.ids.splice(HELD, 1);
				f.live.children.splice(2, 0, makePara('new\n'));
				f.live.ids.splice(2, 0, 'bx');
				flushSync();
			},
			expect: {
				'host anchoring holds': scrollTopIs(START),
				// With its block gone the placement lets go, and the block at the top holds.
				'a held placement is live': scrollTopIs(START + ESTIMATE),
				free: scrollTopIs(START + ESTIMATE)
			}
		}
	],
	measureMounts: [
		{
			name: 'the batched measure of a block above the viewport, mounted',
			run: async (f) => {
				f.windowing.registerChild('b2', { index: 2, readHeight: () => HEIGHTS.b2 + GROWTH });
				await rendered();
			},
			expect: {
				'host anchoring holds': scrollTopIs(START),
				'a held placement is live': scrollTopIs(HELD_TOP + GROWTH),
				free: scrollTopIs(START + GROWTH)
			}
		}
	],
	// The root list's handle, which the header slot above every list corrects through.
	resolveTargetsWith: [
		{
			name: 'the header slot growing, the held block off its target',
			scrollTop: OFF_TARGET,
			run: growHeader,
			expect: {
				'host anchoring holds': scrollTopIs(OFF_TARGET),
				// The list moved down with the header, and b5 goes back to its top.
				'a held placement is live': scrollTopIs(HELD_TOP + GROWTH),
				free: scrollTopIs(OFF_TARGET + GROWTH)
			}
		},
		{
			name: 'the header slot growing, the held block already on its target',
			scrollTop: HELD_TOP + GROWTH,
			run: growHeader,
			expect: {
				'host anchoring holds': scrollTopIs(HELD_TOP + GROWTH),
				'a held placement is live': scrollTopIs(HELD_TOP + GROWTH),
				free: scrollTopIs(HELD_TOP + 2 * GROWTH)
			}
		},
		{
			// The header sits above every list, so a list's focused block doesn't decide its hold.
			name: 'the header slot growing at the page’s top, a block focused',
			scrollTop: 0,
			focused: ['b4'],
			run: growHeader,
			expect: {
				'host anchoring holds': scrollTopIs(0),
				'a held placement is live': scrollTopIs(HELD_TOP + GROWTH),
				free: scrollTopIs(0)
			}
		}
	],
	// Each placement below lands b4 40px under the viewport's top; b3 then grows, which a
	// placement holding b4 answers with the growth and the plain correction with nothing.
	place: [
		{
			name: 'scrollTo on a mounted block',
			run: async (f) => {
				await scrollToB4(f);
				measureTopBlockTaller(f);
			},
			expect: {
				'host anchoring holds': placedOnB4(START),
				// The newer placement takes the slot and writes.
				'a held placement is live': placedOnB4(START + GROWTH),
				free: placedOnB4(START + GROWTH)
			}
		}
	],
	scrollToMount: [
		{
			name: 'a descent mounting b1',
			run: (f) => f.windowing.revealChild(1),
			expect: {
				'host anchoring holds': scrollTopIs(HEIGHTS.b0),
				'a held placement is live': async (f) => {
					scrollTopIs(HEIGHTS.b0)(f);
					await stillHoldsB5(f);
				},
				free: scrollTopIs(HEIGHTS.b0)
			}
		}
	],
	// The port's viewport is 500px tall, so a caret line at 520-540 needs 40px.
	showRect: [
		{
			name: 'an arrival whose caret line sits just below the viewport',
			run: (f) => f.owner.showRect(() => ({ top: 520, bottom: 540 }) as DOMRect),
			expect: {
				// A scroll to show the caret, like a placement, writes under the browser's anchoring too.
				'host anchoring holds': scrollTopIs(START + 40),
				'a held placement is live': async (f) => {
					scrollTopIs(START + 40)(f);
					await holdsNothing(f);
				},
				free: scrollTopIs(START + 40)
			}
		},
		{
			// The landing's own check reads b4 at 600-610, below the 500px viewport: a short block
			// shows whole, 110px down.
			name: 'a caret landing brought into view',
			run: (f) => landOnB4(f),
			expect: {
				'host anchoring holds': shownBy(110),
				'a held placement is live': async (f) => {
					shownBy(110)(f);
					await holdsNothing(f);
				},
				free: shownBy(110)
			}
		},
		{
			name: 'an arrival whose caret line already shows',
			run: (f) => f.owner.showRect(() => ({ top: 100, bottom: 120 }) as DOMRect),
			expect: {
				'host anchoring holds': scrollTopIs(START),
				'a held placement is live': scrollTopIs(START),
				free: scrollTopIs(START)
			}
		}
	],
	showPosition: [
		{
			name: 'a match whose line sits just below the viewport',
			run: (f) =>
				f.owner.showPosition(() => ({
					el: document.body,
					rect: () => ({ left: 0, right: 10, top: 520, bottom: 540 }) as DOMRect
				})),
			expect: {
				'host anchoring holds': scrollTopIs(START + 40),
				'a held placement is live': async (f) => {
					scrollTopIs(START + 40)(f);
					await holdsNothing(f);
				},
				free: scrollTopIs(START + 40)
			}
		}
	],
	keep: [
		{
			name: 'a view swap the browser clamped',
			run: async (f) => {
				const restore = f.owner.keep();
				f.port.setScrollTop(CLAMPED);
				await restore();
			},
			expect: {
				// Native anchoring can't undo a max-scroll clamp.
				'host anchoring holds': scrollTopIs(START),
				'a held placement is live': scrollTopIs(CLAMPED),
				free: scrollTopIs(START)
			}
		}
	]
};

function placedOnB4(top: number): (f: Fixture) => void {
	return (f) => {
		expect(f.scrolled).toEqual(['[4] {"block":"nearest"}']);
		expect(f.port.scrollTop()).toBe(top);
	};
}

// ── The census ───────────────────────────────────────────────────────────────

/** The owner's members that write no scroll position; `watchSize`'s callback only records heights. */
const NON_WRITES = [
	'port',
	'isInView',
	'shows',
	'visibleBand',
	'release',
	'scrolled',
	'watchSize',
	'roundOpen',
	'onRoundClosed',
	'afterMeasures',
	// Overlays read through it; a list's heights come through `measureMounts`.
	'measureSoon',
	'pathAt',
	// Scrolls a box inside the document sideways; the editor's own position stays.
	'showSideways'
] as const;
type ScrollWrites = Omit<ScrollOwner, (typeof NON_WRITES)[number]>;

describe('scroll owner: every write has a row under every owner of the position', () => {
	it('each member is a write with rows or a declared read', () => {
		const f = fixture('free');
		const members = Object.keys(f.owner).sort();
		f.cleanup();
		expect(members).toEqual([...Object.keys(ROWS), ...NON_WRITES].sort());
		for (const rows of Object.values(ROWS)) expect(rows.length).toBeGreaterThan(0);
	});

	for (const [write, rows] of Object.entries(ROWS)) {
		for (const row of rows) {
			for (const column of COLUMNS) {
				it(`${write}: ${row.name} / ${column}`, async () => {
					const f = fixture(column, {
						scrollTop: row.scrollTop,
						focused: row.focused
					});
					await row.run(f);
					await rendered();
					await row.expect[column](f);
					f.cleanup();
				});
			}
		}
	}
});

// ── The edges a column hides ─────────────────────────────────────────────────

describe('scroll owner: the edges', () => {
	it('host anchoring wins over a held placement', async () => {
		const f = fixture('host anchoring holds');
		f.owner.place([HELD], { block: 'nearest', hold: true, show: 'block' });
		measureB2Taller(f);
		await rendered();
		expect(f.port.scrollTop()).toBe(START);
		f.cleanup();
	});

	// Miss-analysis: every held-target test put its target at the viewport's top, where re-placing
	// at the top and keeping it where it landed agree, so a slash pick jumping the page passed them.
	it('a held target mid-viewport stays where it landed when a block below it measures', async () => {
		const f = fixture('free', { scrollTop: 40 });
		// b4's top is 100, so the scroll leaves it 60px below the viewport's top.
		await f.owner.place([4], { block: 'nearest', hold: true, show: 'block' }).scroll();
		measureTaller(f, 5);
		await rendered();
		expect(f.port.scrollTop()).toBe(40);
		f.cleanup();
	});

	// Miss-analysis: only the e2e scroll counter saw a round that moved nothing still write.
	it('a round whose held block did not move writes nothing', async () => {
		const f = fixture('free');
		const writes = [vi.spyOn(f.port, 'scrollBy'), vi.spyOn(f.port, 'setScrollTop')];
		measureTaller(f, 5);
		expect(f.owner.roundOpen(), 'the growth below the top opened a round').toBe(true);
		await rendered();
		expect(f.owner.roundOpen()).toBe(false);
		expect(writes.map((w) => w.mock.calls.length)).toEqual([0, 0]);
		f.cleanup();
	});

	it('a held target the root list cannot place falls through to the held block', async () => {
		const f = fixture('free');
		f.owner.place([9], { block: 'nearest', hold: true, show: 'block' });
		measureB2Taller(f);
		await rendered();
		expect(f.port.scrollTop()).toBe(START + GROWTH);
		f.cleanup();
	});

	it('a re-place re-reads the root window and centres on the target’s own height', async () => {
		const port = stubScrollport({ viewportHeight: 500 });
		const owner = stubScrollOwner(port);
		const syncScrollTop = vi.fn();
		const root = owner.resolveTargetsWith({
			resolve: () => ({ top: 300, height: 20 }),
			holdForRound: () => null,
			follow: (path) => () => [...path],
			mountTop: () => null,
			pathAt: () => null,
			syncScrollTop
		});
		owner.place([4], { block: 'center', hold: true, show: 'block' });
		root.compensate(
			() => {},
			() => 0
		);
		await rendered();
		expect(port.scrollTop()).toBe(300 - (500 - 20) / 2);
		expect(syncScrollTop).toHaveBeenCalledOnce();
	});

	// Miss-analysis: "in view" meant any overlap, so a cell peeking a sub-pixel sliver over the
	// bottom edge read as shown and a table walk left every other row's caret off screen.
	it.each([
		['wholly inside', true, { top: 100, bottom: 120 }],
		['a sub-pixel sliver over the bottom edge', false, { top: 499.6, bottom: 520 }],
		['a sliver under the top edge', false, { top: -18, bottom: 2 }],
		['a fraction of a pixel past the edge, as a scroll lands it', true, { top: 480, bottom: 500.6 }]
	])('a rect %s shows: %s', (_label, shown, rect) => {
		const owner = stubScrollOwner(stubScrollport({ viewportHeight: 500 }));
		expect(owner.shows(rect as DOMRect)).toBe(shown);
	});

	it('an arrival scrolls by its caret line, never by a block taller than the viewport', () => {
		const port = stubScrollport({ viewportHeight: 500 });
		const owner = stubScrollOwner(port);
		port.setScrollTop(1000);
		owner.showRect(() => ({ top: 504, bottom: 524 }) as DOMRect);
		expect(port.scrollTop()).toBe(1024);
		// A rect running past both edges already fills what shows.
		owner.showRect(() => ({ top: -200, bottom: 1400 }) as DOMRect);
		expect(port.scrollTop()).toBe(1024);
	});

	it('keep writes nothing when the swap moved nothing', async () => {
		const f = fixture('free');
		const write = vi.spyOn(f.port, 'setScrollTop');
		await f.owner.keep()();
		expect(write).not.toHaveBeenCalled();
		f.cleanup();
	});

	// Miss-analysis: every landing row ran with no round open, so none saw a caret's rect measured
	// before the round's correction moved it.
	it('an arrival while a round is open shows the caret where the correction leaves it', async () => {
		const f = fixture('free');
		const el = document.createElement('div');
		const caret = document.createElement('span');
		caret.tabIndex = 0;
		el.append(caret);
		document.body.append(el);
		caret.focus();
		// No selection inside, so the landing measures the element's own box.
		getSelection()?.removeAllRanges();
		// The caret's line sits at 600-610 in the content, laid out with b2's growth in it.
		el.getBoundingClientRect = () =>
			({ top: 600 - f.port.scrollTop(), bottom: 610 - f.port.scrollTop() }) as DOMRect;
		const doc = parse(f.live.children.map((c) => c.raw).join('\n'));
		const landing = createCaretLanding({
			caretWriter: testCaretWriter,
			getDoc: () => doc,
			root: {
				count: () => 0,
				refs: refSlotsOver([]),
				windowing: { revealChild: async () => {}, isInWindow: () => true }
			},
			selectionState: createSelectionState({ getDoc: () => doc }),
			caretMemory: createCaretMemory(),
			getBlockElByPath: () => el,
			getBlockBoxByPath: () => el,
			getEditorRoot: () => null,
			focusInText: () => true,
			heldRangeInput: unmountedRangeInput,
			scroll: f.owner,
			reading: fixtureReading()
		});
		measureB2Taller(f);
		landing.followArrival([5]);
		await rendered();
		// The correction's 30 first, then the least scroll that shows 600-610 in 500px.
		expect(f.port.scrollTop()).toBe(110);
		el.remove();
		f.cleanup();
	});

	it('keep holds the position the open round’s correction leaves', async () => {
		const f = fixture('free');
		measureB2Taller(f);
		await f.owner.keep()();
		expect(f.port.scrollTop()).toBe(START + GROWTH);
		f.cleanup();
	});

	// Miss-analysis: every round closed at its render with every table built, so none saw a close
	// whose own read rebuilt a table open a second round that counted the rebuild again.
	it('a change the round’s close is first to read counts once', async () => {
		const f = fixture('free');
		f.owner.beginRound();
		f.live.children.splice(2, 0, makePara('new\n'));
		f.live.ids.splice(2, 0, 'bx');
		// Before the flush, so the close's own read builds the new table.
		f.owner.scrollToMount([4]);
		await rendered();
		// [4] names b3 in the new table, below bx's estimate; nothing is added after.
		expect(f.port.scrollTop()).toBe(OFFSETS[3] + ESTIMATE);
		f.cleanup();
	});

	// Miss-analysis: only a page-scroll search jump saw this, and only when that spec ran alone.
	it('a mount batch that measures nothing new still puts a held target back', async () => {
		const f = fixture('a held placement is live');
		// The browser scrolls on its own, as typing into the find field does.
		f.port.setScrollTop(START + 7);
		f.windowing.registerChild('b1', { index: 1, readHeight: () => HEIGHTS.b1 });
		await rendered();
		await rendered();
		expect(f.port.scrollTop()).toBe(HELD_TOP);
		f.cleanup();
	});

	// Miss-analysis: every placement row measured before it landed, so none saw a block mounted
	// but not yet measured go into the landing's bias and then count again once measured.
	it('a placement lands against a table that knows every mounted block', async () => {
		// b2 is mounted at 60px, its measure still queued, so every box below it sits 30px lower.
		const f = fixture('free', { domTop: (index) => OFFSETS[index] + (index > 2 ? GROWTH : 0) });
		f.windowing.registerChild('b2', { index: 2, readHeight: () => HEIGHTS.b2 + GROWTH });
		await f.owner.place([4], { block: 'nearest', hold: true, show: 'block' }).scroll();
		await rendered();
		// b4 stays where it landed: at the viewport's top, where the measured table puts it.
		expect(f.port.scrollTop()).toBe(OFFSETS[4] + GROWTH);
		f.cleanup();
	});

	it('a round never writes back a scroll the editor didn’t make', async () => {
		const f = fixture('free');
		measureB2Taller(f);
		// A script, a host or the user's wheel scrolls while the round is open.
		f.port.setScrollTop(START + 200);
		await rendered();
		expect(f.port.scrollTop()).toBe(START + 200 + GROWTH);
		f.cleanup();
	});

	it('a closing round tells its listeners though it wrote no scroll, and a stopped one nothing', async () => {
		const owner = stubScrollOwner(stubScrollport({ viewportHeight: 500 }));
		const heard: string[] = [];
		const stop = owner.onRoundClosed(() => heard.push('a'));
		owner.onRoundClosed(() => heard.push('b'));
		owner.beginRound();
		expect(heard).toEqual([]);
		await rendered();
		expect(heard).toEqual(['a', 'b']);
		stop();
		owner.beginRound();
		await rendered();
		expect(heard).toEqual(['a', 'b', 'b']);
	});

	// Miss-analysis: every correcting row measured before its round opened, so none saw a mount
	// batch queued behind the round's write, which then met the clamp at the document's end.
	it('what the page end refused of a correction lands with the mounted blocks’ measure', async () => {
		const f = fixture('free', { maxScrollTop: START + 5 });
		const writes = vi.spyOn(f.port, 'scrollBy');
		f.live.children.splice(0, 0, makePara('px\n'));
		f.live.ids.splice(0, 0, 'bx');
		flushSync();
		// b1 mounts in the same flush, 15px shorter than the table has it.
		f.windowing.registerChild('b1', { index: 2, readHeight: () => HEIGHTS.b1 - 15 });
		await rendered();
		await rendered();
		expect(writes.mock.calls).toEqual([[ESTIMATE], [ESTIMATE - 15 - 5]]);
		expect(f.port.scrollTop()).toBe(START + ESTIMATE - 15);
		f.cleanup();
	});

	it('what waits on the measures meets the scroll their round wrote', async () => {
		const f = fixture('free');
		let seen: number | null = null;
		f.windowing.registerChild('b2', { index: 2, readHeight: () => HEIGHTS.b2 + GROWTH });
		f.owner.afterMeasures(() => (seen = f.port.scrollTop()));
		await rendered();
		await rendered();
		expect(seen).toBe(START + GROWTH);
		f.cleanup();
	});

	it('the port is opened once, and not before the root mounts', async () => {
		let host: HTMLElement | null = null;
		const owner = stubScrollOwner(stubScrollport({ viewportHeight: 500 }), {
			getScrollHost: () => host
		});
		expect(owner.port()).toBeNull();
		await expect(owner.keep()()).resolves.toBeUndefined();
		owner.beginRound();
		await rendered();
		host = document.createElement('div');
		expect(owner.port()).not.toBeNull();
		expect(owner.port()).toBe(owner.port());
	});
});

/** Never called: the port every other module holds has no write method, and `npm run check`
 *  fails once a directive inside goes unused. */
export function compileTimePins(doc: EditorDoc, services: EditorServices): void {
	// @ts-expect-error `EditorDoc.scrollport` reads; widening it to the writer fails `npm run check`.
	doc.scrollport()?.setScrollTop(0);
	// @ts-expect-error the relative write is the owner's too.
	doc.scrollport()?.scrollBy(1);
	// @ts-expect-error the owner hands out the same read-only view.
	services.scrollOwner.port()?.setScrollTop(0);
}
