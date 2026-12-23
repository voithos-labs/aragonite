/**
 * The one writer of the editor's scroll position: every other module reads the scroll container
 * through `port()`, and every write is a method here that first decides who owns the position.
 * One per editor, built in `Editor.svelte`. See `docs/design/virtual-rendering.md` § Keeping the
 * page still while heights change.
 */
import { rendered } from '../rendered';
import { devWarn } from '@voithos-labs/aragonite/dev-checks';
import type { BlockElLookup } from '../caret/block-el-lookup';
import type { UserScrollport } from './scroll-ancestors';
import { createScrollport, type Scrollport, type ScrollportReader } from './scrollport';
import { createSharedResizeWatch } from './observe-resize';
import { caretEdgeKey } from '../schema/keybindings';
import { usesMacEditingConventions } from '../schema/platform-conventions';

export type PlaceBlock = 'nearest' | 'center' | 'start';

export interface PlaceOptions {
	block: PlaceBlock;
	/** Keep the block where it landed against later layout shifts, until a user gesture or a newer
	 *  placement. */
	hold: boolean;
	/** What must show once the block is placed: the block, or a position inside it (a caret, a
	 *  match), which is then scrolled into view sideways and down as `showPosition` does. */
	show: 'block' | PositionRead;
}

/** A position inside a mounted block: the element it sits in and a reader of its viewport rect, or
 *  null where it has none to show. The rect is read only where something must scroll to it. */
export type PositionRead = () => { el: Element; rect: () => DOMRectReadOnly | null } | null;

export interface ScrollPlacement {
	/** Scroll the mounted block into view once, then wait out the height changes that follow; true
	 *  when it ends in view. A newer placement stops it at once. */
	scroll(): Promise<boolean>;
}

/** Where a block's top sits in the scroll container's content, and its height. */
export interface TargetTop {
	top: number;
	height: number;
}

/** The root list's reads of the document's height tables, installed by the root list alone. */
export interface TargetResolver {
	/** Null when the list can't place the path: out of its range, or windowed out inside a
	 *  mounted container. */
	resolve(path: readonly number[]): TargetTop | null;
	/** The block a measure round keeps still, picked from the scroll before it, and a read of how far
	 *  it moved; the same walk `resolve` makes, so a held target and the round agree. */
	holdForRound(): { moved: () => number; caret: boolean } | null;
	/** Follows the block at `path` by id across the change a round opens on; null once removed. */
	follow(path: readonly number[]): () => number[] | null;
	/** Where to scroll so the block at `path` mounts in its list. */
	mountTop(path: readonly number[]): number | null;
	/** The block at `top` in the scroll content, as deep as the mounted lists reach. */
	pathAt(top: number): number[] | null;
	/** A scripted `scrollTop` write fires no `scroll` event in time, so the root window re-reads it. */
	syncScrollTop(): void;
}

/** `held` runs the change and returns how far the block the caller keeps still moved across it. */
export type Compensate = (mutate: () => void, held: (mutate: () => void) => number) => void;

/** What the root list gets for installing its resolver: the header slot's correction. A round
 *  measures below the root list's top, so the header's own growth joins it as a distance. */
export interface RootListScroll {
	compensate: Compensate;
	uninstall(): void;
}

export interface ScrollOwner {
	/** The scroll container, read-only; null until the editor root mounts. */
	port(): ScrollportReader | null;
	/** Whether any of the mounted block at `path` shows in the editor's viewport: the published
	 *  "placed and in view" answer, which a block partly on screen satisfies. */
	isInView(path: readonly number[]): boolean;
	/** Whether a viewport rect sits wholly inside what the editor shows, so a caret there needs no
	 *  scroll. */
	shows(rect: DOMRectReadOnly): boolean;
	/** The client-coordinate band the editor shows, or null before the root mounts. */
	visibleBand(): { top: number; bottom: number } | null;
	/** Scroll the least distance that shows the rect `read` returns (a caret's line, a cell), read
	 *  after an open round's correction; null shows nothing. Holds nothing, and ends an older hold. */
	showRect(read: () => DOMRectReadOnly | null): void;
	/** `showRect` for a position inside a block: every box around it that scrolls sideways shows it
	 *  first, as the browser does for a caret its own key moved. */
	showPosition(read: PositionRead): void;
	/** The sideways half of `showPosition` alone: the editor's own position is left as it is. */
	showSideways(el: Element, read: () => DOMRectReadOnly | null): void;
	/** Called before any list's height table changes: opens the round every height write of this
	 *  flush joins, picking the block to keep still now. The round writes once, after the render. */
	beginRound(): void;
	/** True from a round's first height write until it closes. */
	roundOpen(): boolean;
	/** Calls `listener` as each round closes, its correction written: what the editor shows can
	 *  have moved with no scroll. Returns the unsubscribe. */
	onRoundClosed(listener: () => void): () => void;
	/** Runs `run` after the current flush, with every other list's and block overlay's reads, so
	 *  blocks mounting together cost one layout. */
	measureSoon(run: () => void): void;
	/** A list's `measureSoon` for the blocks it mounted; what the page end refused of a correction
	 *  while they wait is written by the round their measure opens. */
	measureMounts(run: () => void): void;
	/** Runs `run` once the blocks this flush mounted have been measured into the tables, before
	 *  the browser's next size reports. */
	afterMeasures(run: () => void): void;
	/** Watches a child's size with the editor's one observer. The callback runs inside the browser's
	 *  size report, or earlier inside an owner write, so a height it records moves the scroll there. */
	watchSize(el: Element, onHeight: (height: number) => void): () => void;
	/** Take the position for a scroll into view now, before the mount's awaits; `scroll()` once
	 *  the block is mounted. */
	place(path: readonly number[], opts: PlaceOptions): ScrollPlacement;
	/** Scroll so the block at `path` leads the viewport, to mount it there. */
	scrollToMount(path: readonly number[]): void;
	/** The block at `top` in the scroll content, from the height tables, as deep as the mounted
	 *  lists reach; null before the root list mounts. */
	pathAt(top: number): number[] | null;
	/** Read the position now; the returned call puts it back after a view swap renders. */
	keep(): () => Promise<void>;
	/** A keydown, pointerdown or wheel on the scroll container: drop any held placement. A key the
	 *  browser scrolls to the document's start or end by holds that edge while its heights settle. */
	release(gesture?: Event): void;
	/** A scroll of the scroll container: reaching the end holds it while its heights settle. */
	scrolled(): void;
	/** Called by the root list alone. */
	resolveTargetsWith(resolver: TargetResolver): RootListScroll;
}

/** `measureSoon` for a mount without the editor: nothing else to read alongside. */
export const measureAfterRender = (run: () => void): void => void rendered().then(run);

export interface ScrollOwnerDeps {
	/** The element the editor scrolls, or null before the root mounts. */
	getScrollHost(): UserScrollport | null;
	/** Opens the scroll host as a scroll container the owner can write; a unit test hands in a
	 *  stub. */
	openPort?: (host: UserScrollport) => Scrollport;
	/** False while the browser's own scroll anchoring holds the user's place (host mode, root not
	 *  windowing): two writers on one position correct it twice. */
	editorCorrects(): boolean;
	/** The element a block is placed and shown by, chrome included. */
	getBlockBoxByPath: BlockElLookup;
	getEditorRoot(): HTMLElement | null;
	/** True when an ancestor owns the scroll: the root then spans the whole document, so
	 *  intersecting a block with it says nothing about visibility. */
	isHostScroll(): boolean;
	/** In host mode, the ancestors that bound what can be seen, intersected with the window. */
	getClipBounds(): HTMLElement[];
}

// A placement's mount wave goes quiet within a few flushes; one still compensating past this many
// is a loop worth a warning.
const SETTLE_TURNS = 12;

/** The round this flush's height writes join: the pick's read, and what the header adds. */
interface Round {
	moved: (() => number) | null;
	/** The pick is the block holding the caret or the focus. */
	caret: boolean;
	/** The scroll when the round picked its held block; null with none held. */
	top: number | null;
	added: number;
	/** The held placement, and where its block is once the round's change lands. */
	placed: { held: Placement; now: () => number[] | null } | null;
}

/** Where one owner write goes, worked out once an open round has closed. */
type ScrollTarget = { top: number } | { by: number } | { reveal: HTMLElement; block: PlaceBlock };

// Identity, not the path: two placements can aim at the same block, and only the one still
// holding may release it.
type Token = { superseded: boolean };

interface Placement {
	token: Token;
	path: number[];
	block: PlaceBlock;
	/** The target's top below the viewport's top where the scroll put it; null until `scroll()`. */
	offset: number | null;
	/** What the height table doesn't know about the target's top: margins, chrome, a stale
	 *  estimate. Its DOM top in the content minus the table's. */
	bias: number;
}

export function createScrollOwner(deps: ScrollOwnerDeps): ScrollOwner {
	const openPort = deps.openPort ?? createScrollport;
	let port: Scrollport | null = null;
	let resolver: TargetResolver | null = null;
	let placement: Placement | null = null;
	// A new placement supersedes the last one made, not the current holder, or `place, release,
	// place` would leave the first scroll believing it still owns the viewport.
	let lastMinted: Token | null = null;
	let roundsOpened = 0;
	let open: Round | null = null;
	const mounts = new Set<() => void>();
	// What the page end refused of a correction, and the round the mounted blocks' measure opens,
	// which writes it once the tables match the page.
	let refused: { px: number; round: Round | null } | null = null;
	const soon = new Set<() => void>();
	const afterSoon = new Set<() => void>();
	let queued = false;
	const closed = new Set<() => void>();
	// The document edge the reader asked for, by a key or by scrolling there, held while the heights
	// there settle (VR-17).
	let edge: EdgeHold | null = null;
	// The scroll as the last scroll event or owner write left it, so the owner's own writes never
	// read as the reader's scroll.
	let lastTop = 0;

	function writable(): Scrollport | null {
		if (port) return port;
		const host = deps.getScrollHost();
		if (host) port = openPort(host);
		return port;
	}

	function drop(): void {
		placement = null;
		edge = null;
	}

	/** Null until the browser scrolls toward the edge: it ignores some of these keys, and the editor
	 *  takes others. */
	function heldEdge(): Edge | null {
		return edge?.scrolling ? edge.side : null;
	}

	const edgeTop = (p: Scrollport, side: Edge) => (side === 'start' ? 0 : p.endTop());
	const atEdge = (p: Scrollport, side: Edge) => Math.abs(p.scrollTop() - edgeTop(p, side)) < 1;

	// A scroll heading for the asked edge (the key's own animation) starts the hold and keeps it; one
	// heading away lets go.
	function noteScroll(p: Scrollport): void {
		const top = p.scrollTop();
		const by = top - lastTop;
		lastTop = top;
		if (edge && !edge.scrolling && !awaitsScroll(edge.key)) edge = null;
		if (!edge) {
			if (!placement && atEdge(p, 'end'))
				edge = { side: 'end', key: null, scrolling: true, settling: false };
		} else if (atEdge(p, edge.side) || (by !== 0 && by > 0 === (edge.side === 'end'))) {
			edge.scrolling = true;
		} else if (by !== 0) edge = null;
	}

	function followEdge(): void {
		const p = writable();
		if (!p) return;
		noteScroll(p);
		if (edge && heldEdge() && atEdge(p, edge.side)) settleEdge(edge);
	}

	/** Lets go of `hold` once the reader is at its edge and the blocks mounted there are measured
	 *  with no round since: a later write moves the page as it would anywhere else. */
	function settleEdge(hold: EdgeHold): void {
		if (hold.settling) return;
		hold.settling = true;
		// The root list reads the scroll now: the scroll event's own listeners can come after this one.
		resolver?.syncScrollTop();
		const seen = roundsOpened;
		whenMeasured(() => {
			hold.settling = false;
			if (edge !== hold || !port) return;
			if (roundsOpened !== seen) settleEdge(hold);
			else if (atEdge(port, hold.side)) edge = null;
		});
	}

	/** Null with nothing held or nothing to place it by. Offsets come from the height table, since
	 *  the DOM hasn't laid out the table's latest writes yet. */
	function targetScrollTop(): number | null {
		const p = writable();
		if (!placement || !resolver || !p) return null;
		const at = resolver.resolve(placement.path);
		if (!at) return null;
		if (placement.offset !== null) return at.top + placement.bias - placement.offset;
		// Centred on the scroll container's height, not a list's, which reads list geometry
		// mid-change and would centre on a briefly tiny viewport.
		return placement.block === 'center'
			? at.top - Math.max(0, (p.viewportHeight() - at.height) / 2)
			: at.top;
	}

	function recordLanding(held: Placement, el: HTMLElement): void {
		const p = writable();
		if (!p) return;
		const offset = el.getBoundingClientRect().top - p.viewportTop();
		const at = resolver?.resolve(held.path);
		held.offset = offset;
		held.bias = at ? p.scrollTop() + offset - at.top : 0;
	}

	// Each round re-places a placed target from the height table itself, so nothing is left to
	// follow by hand once a flush passes with no round.
	async function settle(token: Token, path: number[]): Promise<void> {
		for (let turn = 1; ; turn++) {
			const seen = roundsOpened;
			await rendered();
			if (token.superseded || (roundsOpened === seen && !open)) return;
			if (turn > SETTLE_TURNS) {
				devWarn('scroll', `a placement still compensating after ${SETTLE_TURNS} flushes`, { path });
				return;
			}
		}
	}

	function queue(): void {
		if (queued) return;
		queued = true;
		void rendered().then(measureQueued);
	}

	function measureMounted(): void {
		const runs = [...mounts];
		mounts.clear();
		for (const run of runs) run();
		// Measures that moved nothing opened no round, and nothing is owed.
		if (refused && !refused.round) refused = null;
	}

	function measureQueued(): void {
		queued = false;
		measureMounted();
		const runs = [...soon];
		soon.clear();
		for (const run of runs) run();
		// A round the measures opened writes first, so what runs after meets the scroll it leaves.
		if (!open) runAfterMeasures();
	}

	function whenMeasured(run: () => void): void {
		queue();
		afterSoon.add(run);
	}

	function runAfterMeasures(): void {
		const runs = [...afterSoon];
		afterSoon.clear();
		for (const run of runs) run();
	}

	/** Brings the tables up to the page (queued measures, size reports not sent yet) and closes the
	 *  round, so a position read after it has no correction still to land. */
	function catchUp(): void {
		measureQueued();
		sizes.reportNow();
		closeRound();
	}

	/** Every owner write but the round's own, read off the page once the tables have caught up. */
	function writeScroll(target: () => ScrollTarget | null): void {
		catchUp();
		const to = target();
		const p = writable();
		if (!to || !p) return;
		if ('reveal' in to) {
			to.reveal.scrollIntoView({ block: to.block });
			return;
		}
		if ('top' in to) p.setScrollTop(to.top);
		else p.scrollBy(to.by);
		resolver?.syncScrollTop();
		lastTop = p.scrollTop();
	}

	/** A held placement owns the position, and re-places from the same tables; otherwise the held
	 *  block's move. Null when the round writes nothing. */
	function roundTarget(round: Round): ScrollTarget | null {
		const top = targetScrollTop();
		if (top !== null) return { top };
		// A key asked to leave the caret's block; an end only scrolled to leaves that block where it is.
		const side = (round.caret && !edge?.key) || !port ? null : heldEdge();
		if (side) return { top: edgeTop(port!, side) };
		const by = (round.moved?.() ?? 0) + round.added;
		return by === 0 ? null : { by };
	}

	/** The part of an upward correction the page end already made: a write that took bytes out above
	 *  the view shortened the page, and the browser clamped the scroll before the round could write. */
	function clampedBy(by: number, top: number | null, now: number): number {
		return by < 0 && top !== null ? Math.max(by, Math.min(0, now - top)) : 0;
	}

	// The round's own correction writes the port directly, so closing never recurses.
	function closeRound(): void {
		const round = open;
		if (!round) return;
		const corrects = deps.editorCorrects();
		// The round's change may have shifted indices, so the placed block is found by id first.
		if (round.placed && placement === round.placed.held) {
			const now = round.placed.now();
			if (now) placement.path = now;
			else drop();
		}
		// WebKit ends its scroll at the write below, which can come before that scroll's first event.
		if (edge && !edge.scrolling && port) noteScroll(port);
		const to = corrects ? roundTarget(round) : null;
		const owed = refused?.round === round ? refused.px : 0;
		if (refused?.round === round) refused = null;
		// Cleared after the reads, so a table they rebuild joins this round instead of opening one.
		open = null;
		const p = writable();
		// The absolute write survives the browser clamping `scrollTop` while images decode above.
		if (p && to && 'top' in to) {
			p.setScrollTop(to.top);
			resolver?.syncScrollTop();
			lastTop = p.scrollTop();
		} else if (p && (owed !== 0 || (to && 'by' in to))) {
			const from = p.scrollTop();
			const by = (to && 'by' in to ? to.by - clampedBy(to.by, round.top, from) : 0) + owed;
			p.scrollBy(by);
			lastTop = p.scrollTop();
			const short = from + by - lastTop;
			// The page is shorter than the tables until the blocks this flush mounted are measured.
			if (mounts.size > 0 && Math.abs(short) >= 1) refused = { px: short, round: null };
		}
		// With mounted blocks still to measure, what waits on them runs after their round instead.
		if (mounts.size === 0) runAfterMeasures();
		if (!p) return;
		// After those, so the hold waits for the blocks this round's own write mounts at the edge.
		if (edge && heldEdge() && to && 'top' in to) settleEdge(edge);
		for (const listener of [...closed]) listener();
	}

	// Whether the editor corrects at all is asked at the close: the root list's own table opens a
	// round while it builds, and that question reads the root's window.
	function beginRound(): void {
		if (open) return;
		const placed =
			placement && resolver ? { held: placement, now: resolver.follow(placement.path) } : null;
		const hold = resolver?.holdForRound() ?? null;
		const moved = hold?.moved ?? null;
		// Read beside the hold's own read, so it costs no layout.
		const top = moved && port ? port.scrollTop() : null;
		const round: Round = { moved, caret: hold?.caret ?? false, top, added: 0, placed };
		open = round;
		roundsOpened++;
		if (refused && !refused.round) refused.round = round;
		void rendered().then(() => {
			if (open === round) closeRound();
		});
	}

	const sizes = createSharedResizeWatch();

	function elementInView(el: HTMLElement, root: HTMLElement): boolean {
		const br = el.getBoundingClientRect();
		// Self mode: the root is the scroll container, and what lies outside it is the host
		// page's business, not the editor's.
		if (!deps.isHostScroll()) {
			const er = root.getBoundingClientRect();
			return br.top < er.bottom && br.bottom > er.top;
		}
		if (br.top >= window.innerHeight || br.bottom <= 0) return false;
		for (const bound of deps.getClipBounds()) {
			const cr = bound.getBoundingClientRect();
			if (br.top >= cr.bottom || br.bottom <= cr.top) return false;
		}
		return true;
	}

	/** What the editor shows, as a band of viewport pixels: the scroll container's box, cut down
	 *  in host mode by the ancestors that clip it. */
	function visibleBand(): { top: number; bottom: number } | null {
		const p = writable();
		if (!p) return null;
		let top = p.viewportTop();
		let bottom = top + p.viewportHeight();
		if (deps.isHostScroll()) {
			for (const bound of deps.getClipBounds()) {
				const r = bound.getBoundingClientRect();
				top = Math.max(top, r.top);
				bottom = Math.min(bottom, r.bottom);
			}
		}
		return { top, bottom };
	}

	// Sub-pixel tolerance: a scroll lands its target a fraction of a pixel off the edge.
	function bandShows(band: { top: number; bottom: number }, rect: DOMRectReadOnly): boolean {
		return rect.top >= band.top - 1 && rect.bottom <= band.bottom + 1;
	}

	/** The least vertical scroll that shows `rect`, or null where it shows or fills the band. */
	function leastScrollTo(rect: DOMRectReadOnly | null): ScrollTarget | null {
		const band = visibleBand();
		if (!band || !rect || bandShows(band, rect)) return null;
		// A rect already filling the band has nothing to gain; otherwise its top wins a tie.
		if (rect.top < band.top && rect.bottom > band.bottom) return null;
		const by =
			rect.bottom > band.bottom
				? Math.min(rect.bottom - band.bottom, rect.top - band.top)
				: rect.top - band.top;
		return { by };
	}

	function showAt(read: PositionRead): void {
		const at = read();
		if (!at) return;
		showSideways(at.el, at.rect);
		writeScroll(() => leastScrollTo(at.rect()));
	}

	function landedInView(path: number[]): boolean {
		const el = deps.getBlockBoxByPath(path);
		const root = deps.getEditorRoot();
		return el != null && (!root || elementInView(el, root));
	}

	return {
		port: writable,
		isInView(path) {
			const root = deps.getEditorRoot();
			const el = deps.getBlockBoxByPath([...path]);
			return !!root && !!el && elementInView(el, root);
		},
		shows(rect) {
			const band = visibleBand();
			return !!band && bandShows(band, rect);
		},
		visibleBand,
		showRect(read) {
			writeScroll(() => {
				// A newer scroll into view, like a newer placement: an older hold must not drag it back.
				if (lastMinted) lastMinted.superseded = true;
				drop();
				return leastScrollTo(read());
			});
		},
		showSideways,
		showPosition(read) {
			// A newer scroll into view ends an older hold, as `showRect` does.
			if (lastMinted) lastMinted.superseded = true;
			drop();
			showAt(read);
		},
		beginRound,
		roundOpen: () => open !== null,
		onRoundClosed(listener) {
			closed.add(listener);
			return () => void closed.delete(listener);
		},
		watchSize: (el, onHeight) => sizes.watch(el, onHeight),
		measureSoon(run) {
			queue();
			soon.add(run);
		},
		measureMounts(run) {
			queue();
			mounts.add(run);
		},
		afterMeasures: whenMeasured,
		place(path, { block, hold, show }) {
			const p = [...path];
			const token: Token = { superseded: false };
			if (lastMinted) lastMinted.superseded = true;
			lastMinted = token;
			const mine: Placement = { token, path: p, block, offset: null, bias: 0 };
			placement = mine;
			edge = null;
			return {
				async scroll() {
					// Checked first: a placement another scroll took over during a long mount wait
					// would otherwise yank the viewport once.
					if (token.superseded) return false;
					const el = deps.getBlockBoxByPath(mine.path);
					// A fully visible target stays put under `'nearest'`: the browser moves nothing.
					writeScroll(() => el && { reveal: el, block });
					// The position shows before the landing is recorded, so the hold keeps it where it shows.
					if (el && show !== 'block') showAt(show);
					if (el && placement === mine) recordLanding(mine, el);
					await settle(token, mine.path);
					const landed = !token.superseded && landedInView(mine.path);
					// A target that didn't land has no position to keep.
					if ((!hold || !landed) && placement === mine) drop();
					return landed;
				}
			};
		},
		pathAt: (top) => resolver?.pathAt(top) ?? null,
		scrollToMount(path) {
			writeScroll(() => {
				const top = resolver?.mountTop(path) ?? null;
				return top === null ? null : { top };
			});
		},
		keep() {
			// Caught up first, so the position kept is the one the pending correction leaves.
			catchUp();
			const p = writable();
			const before = p?.scrollTop() ?? 0;
			return async () => {
				await rendered();
				// Native anchoring can't undo a max-scroll clamp, so this writes in host mode too.
				writeScroll(() =>
					!p || placement !== null || p.scrollTop() === before ? null : { top: before }
				);
			};
		},
		release(gesture) {
			drop();
			const side = gesture && edgeKey(gesture);
			if (side) edge = { side, key: gesture, scrolling: false, settling: false };
		},
		scrolled: followEdge,
		resolveTargetsWith(next) {
			resolver = next;
			return {
				// The header sits above every list, so its distance adds to the round's.
				compensate(mutate, held) {
					beginRound();
					if (open) open.added += held(mutate);
					else mutate();
				},
				uninstall() {
					if (resolver === next) resolver = null;
				}
			};
		}
	};
}

/** Scrolls every box from `el` up that scrolls sideways (a long code line, a wide table) the least
 *  distance that shows the rect `read` returns; a rect wider than a box shows its left edge. */
export function showSideways(el: Element, read: () => DOMRectReadOnly | null): void {
	for (let box: Element | null = el; box && box !== document.body; box = box.parentElement) {
		if (box.scrollWidth <= box.clientWidth || !SIDEWAYS.has(getComputedStyle(box).overflowX)) {
			continue;
		}
		// Read per box, since scrolling an inner one moves the rect against the outer ones.
		const rect = read();
		if (!rect) return;
		const left = box.getBoundingClientRect().left + box.clientLeft;
		const right = left + box.clientWidth;
		// A caret is drawn a pixel wide, so its rect is at least that.
		const end = Math.max(rect.right, rect.left + 1);
		if (end > right && rect.left > left) box.scrollLeft += Math.min(end - right, rect.left - left);
		else if (rect.left < left) box.scrollLeft -= left - rect.left;
	}
}

const SIDEWAYS = new Set(['auto', 'scroll']);

type Edge = 'start' | 'end';

interface EdgeHold {
	side: Edge;
	/** The key that asked, whose default the editor may still prevent; null for a scroll that arrived. */
	key: Event | null;
	/** The browser's scroll is on its way to the edge or there; false while only a key has asked. */
	scrolling: boolean;
	settling: boolean;
}

// A key's scroll starts within a frame or two; one this late is the reader's own, by a scrollbar say.
const KEY_SCROLL_MS = 1000;

/** Whether a scroll now can be `key`'s own: the editor left it to the browser, and only just. */
const awaitsScroll = (key: Event | null): boolean =>
	!!key && !key.defaultPrevented && performance.now() - key.timeStamp < KEY_SCROLL_MS;

/** The document edge a key scrolls to where the browser scrolls by it: no caret or field takes it. */
function edgeKey(e: Event): Edge | null {
	const key = e instanceof KeyboardEvent ? caretEdgeKey(e) : null;
	// Shift grows a selection and a Mac's Cmd+Left or Right goes to the line's edge: no page scroll.
	if (!key || key.to === 'doc' || (key.to === 'line' && (key.extend || key.arrow))) return null;
	// Off a Mac, WebKit scrolls one line by Meta+Up or Down.
	if (key.arrow && !usesMacEditingConventions()) return null;
	const at = e.target;
	if (!(at instanceof HTMLElement) || at.isContentEditable) return null;
	return at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement ? null : key.side;
}
