/**
 * One windowing unit per block list, the editor root or a nested container: its height table
 * and mounted range, read against the editor's one scroll container in this list's coordinates.
 * See `docs/design/virtual-rendering.md` § Nesting.
 */
import { untrack } from 'svelte';
import { rendered } from '../rendered';
import { HeightModel } from './height-model';
import type { HeightOracle } from './height-estimator';
import type { ScrollportReader } from './scrollport';
import type { TargetTop } from './scroll-owner';
import { createBlockWindow, type BlockWindow, type WindowResult } from './block-window.svelte';
import { estimateWidth, effectiveViewportHeight, listTopWithinContent } from './scope-geometry';
import { runMeasureBatch, type MeasureEntry } from './measure-batch';
import { focusedIndexIn, type HeightTable } from './steady-block';
import type { ListLevel } from './list-tree';
import type { NodeView } from '../core/node-views';
import { perfEnabled, recordHeightTableBuild } from '../perf/instruments';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { checkKeptChildren } from '../invariants/kept-children';
import type { TopLevelChange } from '../tree-operations/top-level-starts';
import { slotsPastRuns } from '../tree-operations/top-level-slots';
import { changedRun, heldBytes, type ContainerBytes } from './child-bytes';

/** How a list reaches the editor's scroll owner. A list writes heights, never a scroll: the owner
 *  keeps one block still across each flush of them. */
export interface ListScrollWrites {
	/** Called before this list's table changes, so the round counts from the table as it was. */
	beginRound(): void;
	/** True from a round's first height write until its scroll correction lands. */
	roundOpen(): boolean;
	measureSoon(run: () => void): void;
	/** Scroll so the block at `path` mounts; the owner works out where. */
	scrollToMount(path: readonly number[]): void;
}

export interface ListWindowingDeps {
	oracle: HeightOracle;
	getChildren: () => readonly NodeView[];
	getChildIds: () => readonly string[];
	/** This list's own element; its top within the scroll content converts the scroll
	 *  container's `scrollTop` into this list's coordinates. */
	getListEl: () => HTMLElement | null;
	/** The one scroll container every list in this editor windows against: the editor root
	 *  under `scrollMode="self"`, the host's scroller or the page viewport under `"host"`. */
	getPort: () => ScrollportReader | null;
	scroll: ListScrollWrites;
	/** The ids of the focused block and the blocks holding it, so each level knows which block to
	 *  keep mounted and hold in place. */
	getFocusIds: () => readonly string[] | null;
	/** Counter bumped on an editor width change, after the height estimator's measured cache
	 *  is cleared. Rebuilds the height table at the new width and re-measures mounted blocks. */
	getWidthVersion: () => number;
	/** Bumped when the scroll container's height changes, since the viewport height comes from
	 *  a plain DOM read that nothing reactive sees. */
	getViewportHeightVersion: () => number;
	/** This list's path (the `parentPath` its children render under). `[]` at top level. */
	getParentPath: () => number[];
	/** While true the list mounts only its title row and skips the window math: collapsing
	 *  removes height, and a clamped slice would emit the body as one giant spacer. */
	isCollapsed?: () => boolean;
	overscan: number;
	pinExtensionCap: number;
	activateAbovePx: number;
	deactivateBelowPx: number;
	/** The root list's feed of each write's top-level runs, so a rebuild reads again only the
	 *  children a write put in. */
	follow?: FollowWrites;
	/** A container's own bytes, so a rebuild reads again only the children whose bytes changed. A
	 *  list with neither this nor `follow` reads every child. */
	getBytes?: () => ContainerBytes;
}

/** Tells `follower` of every write's runs of top-level blocks, or null where a write can't say. */
export type FollowWrites = (follower: {
	heard(write: { readonly runs: readonly TopLevelChange[] | null }): void;
	readsBefore(): boolean;
}) => () => void;

/** Writes kept unheard by a build before they count as one that can't say what it changed. */
const UNREAD_WRITES = 64;

/** A child of this list, measured under its own id at its index. */
export interface MeasuredChild {
	index: number;
	readHeight: () => number;
}

export interface ListWindowing {
	readonly window: WindowResult;
	/** This list as the editor's list tree reads it. */
	readonly level: ListLevel;
	/** Queues a child for the batched measure pass after the flush that registered it, so a fast
	 *  scroll that mounts many costs one reflow. Returns the unregister function. */
	registerChild(id: string, child: MeasuredChild): () => void;
	/** Re-measure one registered child immediately, after an edit changed its height. */
	measureChildNow(id: string): void;
	/** Compares `observedHeight` against the height last applied, with no DOM read, so the
	 *  no-op resize every mount fires costs nothing during a fast scroll. */
	measureChildOnResize(id: string, observedHeight: number): void;
	/** Where child `index`'s top sits in the scroll container's content, by the height table,
	 *  and its height; null past the end or before the list mounts. */
	targetTopOf(index: number): TargetTop | null;
	/** A scripted `scrollTop` write fires no `scroll` event in time, so the window re-reads it. */
	syncScrollTop(): void;
	/** Scroll this list so child `index` is inside the mounted range; resolves once it renders. */
	revealChild(index: number): Promise<void>;
	/** Whether `index` is in the mounted range; read after `revealChild` so a wait for the mount
	 *  gives up instead of hanging when the scroll didn't bring it in (VR-5). */
	isInWindow(index: number): boolean;
	dispose(): void;
}

/** Whether a measured height is a real change from a recorded one: engines lay a block out a
 *  fraction of a pixel differently by where it sits, and that noise must not move the scroll. */
function heightMoved(recorded: number, observed: number): boolean {
	return Math.abs(recorded - observed) >= 1;
}

/** Whether a resize is worth re-measuring: only when the height differs from the one this list
 *  applied. With none applied yet, the batched pass owns the first measure. */
export function shouldRemeasureOnResize(recorded: number | undefined, observed: number): boolean {
	if (observed <= 0 || recorded === undefined) return false;
	return heightMoved(recorded, observed);
}

interface RegisteredChild extends MeasureEntry {
	/** What this list last applied for the child: what the resize check compares against,
	 *  which clearing the height estimator's cache (a mode switch) must not blank. */
	applied: number | undefined;
	index: number;
}

// One shared result backs every collapsed list, frozen so a consumer that mutates its
// window cannot quietly corrupt other lists through the shared object.
export const collapsedWindow: WindowResult = Object.freeze({
	active: true,
	start: 0,
	end: 1,
	topSpacerPx: 0,
	bottomSpacerPx: 0,
	floorPx: 0
});

// The box a nested list's parent measures: a container's block host, or a list item's own box.
const MEASURED_BOX = '.block-host, .list-item-block';

function listTopInPort(port: ScrollportReader, listEl: HTMLElement): number {
	return listTopWithinContent(
		listEl.getBoundingClientRect().top,
		port.viewportTop(),
		port.scrollTop()
	);
}

/** This list's height table and the width it was built at. */
interface BuiltTable extends HeightTable {
	widthVersion: number;
	/** False when the list had no element yet, so every estimate used the scroll container's width. */
	atListWidth: boolean;
	/** The child each height was taken for, index-aligned with `ids`. */
	nodes: NodeView[];
	/** A container's bytes as this table read them, for the next build to compare. */
	bytes: ContainerBytes | null;
	/** Children an edit or a measure reached since the build, which `bytes` can't show: the node
	 *  the table holds may have been written where it stands. Read again at the next build. */
	rereadNext: Set<number>;
}

/** Where each id sits in a table, for the next build to keep its height. */
function indexById(table: HeightTable): Map<string, number> {
	const at = new Map<string, number>();
	const known = Math.min(table.ids.length, table.model.size);
	for (let i = 0; i < known; i++) at.set(table.ids[i], i);
	return at;
}

const rewritten = (was: NodeView, now: NodeView) => was !== now && was.raw !== now.raw;

export function createListWindowing(deps: ListWindowingDeps): ListWindowing {
	// One batched pass per list, not an effect per child, which would interleave each layout read
	// with the previous write and reflow once per mounted block. `pending` awaits a first measure.
	const registry = new Map<string, RegisteredChild>();
	const pending = new Set<string>();
	// The writes since the last build, oldest first; null once one couldn't say what it changed.
	let writes: (readonly TopLevelChange[])[] | null = [];
	const unfollow = deps.follow?.({
		heard({ runs }) {
			if (writes && runs && writes.length < UNREAD_WRITES) writes.push(runs);
			else writes = null;
		},
		readsBefore: () => false
	});

	/** A block that survives a rebuild keeps its height from `previous`, or the user scrolls by the
	 *  estimate error (VR-15). Null once a width or font-size change has made them wrong. */
	function buildTable(previous: BuiltTable | null, widthVersion: number): BuiltTable {
		const listEl = deps.getListEl();
		const width = estimateWidth(listEl, deps.getPort()?.contentWidth() ?? 0);
		recordHeightTableBuild(deps.getParentPath(), width);
		const children = deps.getChildren();
		// Indexed, and off the snapshot: `map` pays a `has` trap beside every `get`, once per child.
		const ids = deps.getChildIds().slice();
		const count = children.length;
		const heights = new Array<number>(count);
		const bytes = deps.getBytes ? heldBytes(deps.getBytes()) : null;
		const runs = changedSince(previous, bytes, count);
		const followed = deps.follow && previous;
		const past = runs && previous ? slotsPastRuns<NodeView>(previous.nodes, runs, null!) : null;
		// The children a write put in, and the last, which a write may rewrite with no run of its own.
		const reread = past?.slots.length === count ? new Set([...past.asks, count - 1]) : null;
		const nodes = reread ? past!.slots.slice() : new Array<NodeView>(count);
		if (devChecksOn && !perfEnabled() && reread && bytes) {
			assertInvariant('kept-children-current', () => checkKeptChildren(nodes, children, reread));
		}
		const kept = previous && indexById(previous);
		for (let i = 0; i < count; i++) {
			const id = ids[i];
			const at = kept?.get(id);
			// Past a write that couldn't say what it changed, each id of the root keeps the node it had,
			// as the height it had already did; a container reads every child again.
			const node = reread
				? reread.has(i)
					? (nodes[i] = children[i])
					: nodes[i]
				: (nodes[i] = followed && at !== undefined ? previous.nodes[at] : children[i]);
			// An unmounted block whose bytes changed under its id has outgrown its old height; a
			// mounted one is measured again.
			if (at !== undefined && rewritten(previous!.nodes[at], node) && !registry.has(id)) {
				deps.oracle.forgetMeasured(id);
				heights[i] = deps.oracle.estimate(node, width);
			} else {
				const carried = at === undefined ? undefined : previous!.model.heightOf(at);
				heights[i] = deps.oracle.measured(id) ?? carried ?? deps.oracle.estimate(node, width);
			}
		}
		const atListWidth = listEl !== null;
		const rereadNext = new Set<number>();
		return {
			model: new HeightModel(heights),
			ids,
			widthVersion,
			atListWidth,
			nodes,
			bytes,
			rereadNext
		};
	}

	/** The runs of children changed since `previous` was built, oldest first: the root's writes, or
	 *  a container's measured children then its run between kept ends. Null where none can be said. */
	function changedSince(
		previous: BuiltTable | null,
		bytes: ContainerBytes | null,
		count: number
	): (readonly TopLevelChange[])[] | null {
		const heard = writes;
		writes = [];
		if (!previous) return null;
		if (deps.follow) return heard;
		const was = previous.bytes;
		// Spans out of step with the children can't say which child changed, so every child is read.
		if (!was || !bytes || was.spans?.length !== previous.nodes.length * 2) return null;
		if (bytes.spans?.length !== count * 2) return null;
		const run = changedRun(was, bytes);
		// Re-reading most of the children one by one costs more than reading every child.
		if (!run || run.inserted + previous.rereadNext.size > count / 2) return null;
		const reached = [...previous.rereadNext].sort((a, b) => a - b);
		return [reached.map((at) => ({ at, removed: 1, inserted: 1 })), [run]];
	}

	// A derived, so new children window from their own table (VR-14); it tracks ids, not estimates,
	// and the list element, so the first table, built before the element exists, is redone (VR-3).
	let latestTable: BuiltTable | null = null;
	const table = $derived.by(() => {
		const ids = deps.getChildIds();
		for (let i = 0; i < ids.length; i++) void ids[i];
		void deps.getPort();
		void deps.getListEl();
		const widthVersion = deps.getWidthVersion();
		return untrack(() => {
			const previous = latestTable;
			if (previous !== null) deps.scroll.beginRound();
			const keepsHeights =
				previous !== null && previous.widthVersion === widthVersion && previous.atListWidth;
			latestTable = buildTable(keepsHeights ? previous : null, widthVersion);
			return latestTable;
		});
	});
	let heightVersion = $state(0);
	// Built now, so the tree has a table to count from before anything reads the window.
	untrack(() => table);

	// Width changes only: re-measuring on a structural edit costs a reflow.
	let measuredWidth = untrack(() => table.widthVersion);
	$effect(() => {
		const next = table;
		untrack(() => {
			if (next.widthVersion === measuredWidth) return;
			measuredWidth = next.widthVersion;
			remeasureMounted();
		});
	});

	function localScrollTop(): number {
		const port = deps.getPort();
		const listEl = deps.getListEl();
		if (!port || !listEl) return 0;
		return Math.max(0, port.scrollTop() - listTopInPort(port, listEl));
	}

	// Each list windows against its own slice of the viewport, or N stacked lists would each
	// mount a viewport's worth of blocks. The full height stands in while the list is unmounted.
	function scopeViewportHeight(): number {
		void deps.getViewportHeightVersion();
		const port = deps.getPort();
		const listEl = deps.getListEl();
		if (!port) return 0;
		if (!listEl) return port.viewportHeight();
		const listRect = listEl.getBoundingClientRect();
		return effectiveViewportHeight(
			port.viewportTop(),
			port.viewportHeight(),
			listRect.top,
			listRect.height
		);
	}

	// A table's lookup of the focus is kept beside it, since the window reads it on every scroll.
	const focusedIn = new WeakMap<
		HeightTable,
		{ ids: readonly string[] | null; index: number | null }
	>();
	function focusedIndex(of: HeightTable): number | null {
		const ids = deps.getFocusIds();
		let known = focusedIn.get(of);
		if (known?.ids !== ids) focusedIn.set(of, (known = { ids, index: focusedIndexIn(ids, of) }));
		return known.index;
	}

	const win: BlockWindow = createBlockWindow({
		getModel: () => {
			void heightVersion;
			return table.model;
		},
		getPort: deps.getPort,
		getLocalScrollTop: localScrollTop,
		getViewportHeight: scopeViewportHeight,
		getPinnedIndex: () => focusedIndex(table),
		holdsRange: deps.scroll.roundOpen,
		overscan: deps.overscan,
		pinExtensionCap: deps.pinExtensionCap,
		activateAbovePx: deps.activateAbovePx,
		deactivateBelowPx: deps.deactivateBelowPx
	});

	// While collapsed `win.result` goes unread, so the window math and its hysteresis never see
	// the clamp.
	const effectiveWindow = $derived.by(() => (deps.isCollapsed?.() ? collapsedWindow : win.result));

	// A mount batch is a round even when nothing it measures moves, so a held placement is put back
	// after whatever scrolled the blocks into mounting.
	function drainMeasurements(): void {
		if (pending.size === 0) return;
		deps.scroll.beginRound();
		const entries: MeasureEntry[] = [];
		for (const id of pending) {
			const child = registry.get(id);
			if (child) entries.push(child);
		}
		pending.clear();
		runMeasureBatch(entries);
	}

	// A width rebuild re-estimates every entry at the new width, but mounted blocks have real
	// heights and their measure effects depend on `node.raw`, not width.
	function remeasureMounted(): void {
		for (const id of registry.keys()) pending.add(id);
		drainMeasurements();
	}

	// The one write of a child's height into this table. An index that now holds another block
	// keeps its height; the next build reads this id's measurement.
	function applyMeasured(index: number, id: string, measured: number): void {
		const recorded = deps.oracle.measured(id);
		const height = recorded !== undefined && !heightMoved(recorded, measured) ? recorded : measured;
		deps.oracle.recordMeasured(id, height);
		if (table.ids[index] !== id) return;
		table.nodes[index] = deps.getChildren()[index];
		if (table.bytes) table.rereadNext.add(index);
		// A height the table already holds moves nothing, so a keystroke that doesn't re-wrap opens
		// no round.
		if (table.model.heightOf(index) === height) return;
		deps.scroll.beginRound();
		table.model.setHeight(index, height);
		heightVersion++;
	}

	// Read before the write so no DOM read follows it; a repeated call writes nothing once the
	// height is stable, so it cannot spin the reactive graph.
	function measureOne(id: string): void {
		const child = registry.get(id);
		if (!child) return;
		const h = child.readHeight();
		if (h > 0) child.applyHeight(h);
	}

	// A nested list's path reads its container's window, which a round opening inside the root
	// table's build can't read again, so the tree reads the path as of the last flush.
	let knownPath = untrack(deps.getParentPath);
	$effect.pre(() => {
		knownPath = deps.getParentPath();
	});

	const level: ListLevel = {
		path: () => knownPath,
		built: () => latestTable ?? table,
		current: () => table,
		focusedIndex: (of) => untrack(() => focusedIndex(of)),
		contentTop: () => {
			const port = deps.getPort();
			const listEl = deps.getListEl();
			return port && listEl ? listTopInPort(port, listEl) : null;
		},
		top: () => {
			const port = deps.getPort();
			const listEl = deps.getListEl();
			if (!port || !listEl) return null;
			if (knownPath.length === 0) return listTopInPort(port, listEl);
			const box = listEl.closest(MEASURED_BOX);
			return box ? listEl.getBoundingClientRect().top - box.getBoundingClientRect().top : null;
		},
		isInWindow
	};

	function isInWindow(index: number): boolean {
		// The effective window: with windowing off, `win.result` covers every index, so a scroll
		// into a collapsed body would wait on a mount that never comes (VR-5).
		const { start, end } = effectiveWindow;
		return index >= start && index < end;
	}

	return {
		get window() {
			return effectiveWindow;
		},
		level,
		// Read after the flush that mounted the child, not inside it: content can land later in
		// that flush (an inline widget's root), and measuring an empty block costs a correction.
		registerChild(id, child) {
			const entry: RegisteredChild = {
				readHeight: child.readHeight,
				applyHeight: (h) => {
					entry.applied = h;
					applyMeasured(child.index, id, h);
				},
				applied: undefined,
				index: child.index
			};
			registry.set(id, entry);
			pending.add(id);
			deps.scroll.measureSoon(drainMeasurements);
			return () => {
				registry.delete(id);
				pending.delete(id);
			};
		},
		// No check first: the raw changed, so the height almost certainly did too.
		measureChildNow(id) {
			// Read again even where no height reads back: the edit may have written its node in place.
			const child = registry.get(id);
			if (child && table.bytes && table.ids[child.index] === id) table.rereadNext.add(child.index);
			measureOne(id);
		},
		// For growth that arrives later. The check reads the last applied height, not the DOM, so
		// the no-op resize of each freshly mounted block skips a rect read (VR-4).
		measureChildOnResize(id, observedHeight) {
			if (shouldRemeasureOnResize(registry.get(id)?.applied, observedHeight)) measureOne(id);
		},
		targetTopOf(index) {
			const port = deps.getPort();
			const listEl = deps.getListEl();
			if (index >= table.model.size || !port || !listEl) return null;
			return {
				top: listTopInPort(port, listEl) + table.model.offsetOf(index),
				height: table.model.heightOf(index)
			};
		},
		syncScrollTop() {
			win.syncScrollTop();
		},
		async revealChild(index) {
			// A body child of a collapsed list can never mount, so give up rather than wait.
			if (index >= 1 && deps.isCollapsed?.()) return;
			deps.scroll.scrollToMount([...deps.getParentPath(), index]);
			win.syncScrollTop();
			await rendered();
		},
		isInWindow,
		dispose() {
			unfollow?.();
			win.dispose();
		}
	};
}
