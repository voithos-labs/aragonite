/**
 * The one way a caret is put down after an edit or a restore: resolve the position to a leaf, mount
 * each level on the way, check the tree is still the one the caller aimed at, place, then bring
 * the block into view. One per editor, built in `Editor.svelte`; nothing else scrolls for a landing.
 */

import { rendered } from '../rendered';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { CURSOR_START, entryEdge, type BlockComponent } from '../block-component';
import type { DocumentView } from '../core/node-views';
import type { CaretMemory } from '../caret/caret-memory';
import { docPathFrom, type DocPath } from '../core/coordinate-spaces';
import type { ScrollOwner } from '../windowing/scroll-owner';
import { drawnWithoutText, type BlockElLookup } from '../caret/block-el-lookup';
import { checkLandingFocusScrollsNothing } from '../invariants/landing-focus-scroll';
import { checkReadingLandingLeavesNoCaret } from '../invariants/reading-landing-caret';
import { checkNoCaretInClosedBody } from '../invariants/closed-body-caret';
import { checkRestoredCaretFocus } from '../invariants/restored-caret-focus';
import { checkOpenLinesReopened } from '../invariants/open-lines-landing';
import { widgetTabStopEndingAt } from '../core/inline/inline-widgets';
import { componentAt, descendTo, type ChildList } from '../block-lists/child-list';
import { landsRestoredCaret } from './restored-caret';
import { caretTargetFor } from './caret-target';
import { applySelectionToDom, holdRestoredRange, type HeldRangeInput } from './native-bridge';
import { readNativeSelection } from '../browser/selection-read';
import type { CaretWriter } from '../browser/caret-writer';
import { caretRectAt, caretRectAtRaw, lineHeightOf } from '../browser/visual-lines';
import {
	collapsedContainerHiding,
	findBlockPathForElement,
	findCellPathForElement
} from './path-lookup';
import type { CaretPosition, EditorSelection, SelectionPoint } from './primitives';
import {
	resolveSelectionPoint,
	restoreGapCaret,
	type SelectionRestoreOutcome
} from './selection-restore';
import { takenWhole } from './range-coverage';
import { isGapSelection, type GapCaretSelection } from './gap-caret';
import { blockNodeAt } from '../tree-operations/node-primitives';
import type { Reading } from '../schema/reading';
import { clickPicksPicture, isSlidePicture } from '../schema/slide-picture';
import { isWholeBlockUnit } from '../schema/whole-block-unit';
import type { SelectionState } from './selection-state.svelte';

/** How far a landing moves the viewport: not at all, or just far enough to show the caret when it
 *  isn't fully on screen. */
export type RevealPolicy = 'mount' | 'into-view';

export interface LandOptions {
	/** `'into-view'` when absent. */
	reveal?: RevealPolicy;
	/** The tree generation the caller aimed at; read at the call when absent. */
	stamp?: number;
	/** The caret goes where a removal left it, which caret memory records past its forget. */
	removal?: true;
	/** The person was away when a write they didn't make landed: no caret is put down, and a range
	 *  goes back into the selection state alone, with nothing of the browser's touched. */
	away?: boolean;
	/** A caret beside a slide's picture stays one: a cut's, where its paste goes back, a dragged
	 *  text's drop, and one that stood there as someone else wrote. */
	beside?: boolean;
}

/** `'stale'`: an undo, redo or document swap happened while the landing waited, so it placed
 *  nothing. */
export type LandingOutcome = 'placed' | 'unresolvable' | 'stale';

export interface CaretLanding {
	/** Put the caret at `pos` as an arrival, through the block's own `focus`. */
	land(pos: CaretPosition, opts?: LandOptions): Promise<LandingOutcome>;
	/** Put a stored selection back at the bytes it names, or a gap caret at its boundary. */
	restore(
		selection: EditorSelection | GapCaretSelection,
		opts?: LandOptions
	): Promise<SelectionRestoreOutcome>;
	/** Put a commit's own caret down at the bytes it names, as `restore` does, with its block
	 *  focused before the write, so a caret on a `:::` row's marker stays on the marker. */
	restoreEdit(
		selection: EditorSelection | GapCaretSelection,
		opts?: LandOptions
	): Promise<SelectionRestoreOutcome>;
	/** Mount `pos` and park a caret there without ending a live range. */
	park(pos: CaretPosition): Promise<boolean>;
	/** A plain click in the block at `path` selects its picture whole, as a click on the picture does,
	 *  where the block is a slide of one. False, with nothing done, anywhere else. */
	pickClicked(path: readonly number[]): boolean;
	/** Runs `run` with every landing it makes putting down no caret and taking no focus: a write
	 *  that lands after the person moved on. */
	still<T>(run: () => Promise<T>): Promise<T>;
	/** Mount the block at `path` and hand back its component, for a caller that dispatches to it. */
	mount(
		path: readonly number[],
		opts?: { openCollapsed?: boolean }
	): Promise<BlockComponent | null>;
	/** An arrow move put focus in the block at `path`: the page scrolls the least distance that
	 *  shows the caret's line, or the whole cell in a table. */
	followArrival(path: readonly number[]): void;
	/** A gap caret was just placed: once it renders, the page scrolls the least distance that
	 *  shows it. */
	showGap(): Promise<void>;
	/** A key just moved the selection's moving end: its block mounts (a cell takes the caret) and
	 *  the page scrolls the least distance that shows the end. */
	showSelectionEnd(): Promise<void>;
	/** Whether the person's focus is off this editor's text: in another editor, a field of a host's,
	 *  a plugin's or the editor's own, or nowhere. A field its block lands the caret in is text. */
	away(): boolean;
	/** Bumped by every undo, redo, document swap and the unmount: a landing that waited across one
	 *  is stale. */
	generation(): number;
	/** Called by the history restore, the document swap and the unmount, before the tree goes. */
	noteTreeSwap(): void;
}

export interface CaretLandingDeps {
	getDoc(): DocumentView;
	/** The editor root's child list, where every descent starts. */
	root: ChildList;
	selectionState: SelectionState;
	/** The editor's caret writer, which every landing's caret and range goes through. */
	caretWriter: CaretWriter;
	caretMemory: Pick<CaretMemory, 'forget' | 'noteOutside' | 'noteRemovalLanding'>;
	getBlockElByPath: BlockElLookup;
	/** The element a block shows whole by, chrome included. */
	getBlockBoxByPath: BlockElLookup;
	/** The editor's own element. */
	getEditorRoot(): HTMLElement | null;
	/** Whether the focus is on the document, not in a form field or a host's content. */
	focusInText(): boolean;
	/** Where a restored range's parked caret goes when neither end holds text. */
	heldRangeInput: HeldRangeInput;
	/** Null where nothing renders (a headless harness), so a landing only mounts. */
	scroll: Pick<ScrollOwner, 'shows' | 'showRect' | 'showSideways' | 'port'> | null;
	/** Read for the slides' pictures, and for reading mode, where a landing puts down no caret. */
	reading: Reading;
}

/** The caret's line in `el`, when the selection's focus sits in `el` and measures; null for a
 *  divider, an empty line, a caret not placed yet, and reading mode's focus without one. */
function caretLine(el: HTMLElement): DOMRectReadOnly | null {
	const focus = typeof window === 'undefined' ? null : readNativeSelection()?.focus;
	return focus && el.contains(focus.node) ? caretRectAt(el, focus.node, focus.offset) : null;
}

function caretBox(el: HTMLElement): DOMRectReadOnly {
	return caretLine(el) ?? el.getBoundingClientRect();
}

function firstLineBox(el: HTMLElement): DOMRectReadOnly {
	const box = el.getBoundingClientRect();
	return new DOMRect(box.left, box.top, box.width, Math.min(box.height, lineHeightOf(el)));
}

export function createCaretLanding(deps: CaretLandingDeps): CaretLanding {
	let generation = 0;
	// Above zero while a landing the person moved on from runs (`still`).
	let stilled = 0;
	const isReading = () => deps.reading.mode() === 'reading';
	/** True while the tree generation `stamp` names is still the one in place. */
	const at = (stamp: number) => () => generation === stamp;

	/** A landing starts the caret's memory over, keeping only that a removal put it there. */
	function forgetFor(opts: LandOptions): void {
		deps.caretMemory.forget();
		if (opts.removal) deps.caretMemory.noteRemovalLanding();
	}

	/** Runs the landing's focus and DOM placement, which scroll nothing (G1.45). */
	function placeWithoutScrolling<T>(place: () => T): T {
		if (!devChecksOn) return place();
		const port = deps.scroll?.port();
		const before = port?.scrollTop() ?? null;
		const placed = place();
		assertInvariant('landing-focus-scrolls-nothing', () =>
			checkLandingFocusScrollsNothing(before, port?.scrollTop() ?? null)
		);
		return placed;
	}

	/** The only place a landing writes a scroll position. `caret` measures the position that must
	 *  show in the block, the browser's caret unless the caller says otherwise; with none, the block. */
	function bringIntoView(
		leafPath: readonly number[],
		reveal: RevealPolicy,
		caret: (el: HTMLElement) => DOMRectReadOnly | null = caretLine
	): void {
		const scroll = deps.scroll;
		if (reveal === 'mount' || !scroll) return;
		const el = deps.getBlockElByPath([...leafPath]);
		if (!el) return;
		scroll.showSideways(el, () => caret(el));
		scroll.showRect(() => {
			const line = caret(el) ?? el.getBoundingClientRect();
			if (scroll.shows(line)) return null;
			// A block that fits shows whole, as it always has; a taller one shows the caret's line.
			const box = (deps.getBlockBoxByPath([...leafPath]) ?? el).getBoundingClientRect();
			return box.height <= (scroll.port()?.viewportHeight() ?? 0) ? box : line;
		});
	}

	/** The container the live range takes whole by an end at `path`: that one shows, so a carousel
	 *  stays on the slide it was on. */
	function heldWhole(path: readonly number[]): DocPath | null {
		const { anchor } = deps.selectionState;
		return anchor && takenWhole(deps.getDoc(), path, anchor.path);
	}

	async function showGap(): Promise<void> {
		await rendered();
		// A live gap caret holds focus on its proxy, the box around the boundary.
		const proxy = document.activeElement;
		if (!deps.selectionState.gapCaret || !(proxy instanceof HTMLElement)) return;
		if (proxy.parentElement?.dataset.gapCaret === undefined) return;
		if (!deps.getEditorRoot()?.contains(proxy)) return;
		deps.scroll?.showRect(() => proxy.getBoundingClientRect());
	}

	async function park(pos: CaretPosition): Promise<boolean> {
		const stamp = generation;
		const target = caretTargetFor(deps.getDoc(), pos);
		if (!target) return false;
		const component = await descendTo(deps.root, target.leafPath, { current: at(stamp) });
		if (generation !== stamp || !component?.parkCaret) return false;
		component.parkCaret(target.offset);
		return true;
	}

	async function showSelectionEnd(): Promise<void> {
		const focus = deps.selectionState.focus;
		if (!focus) {
			const leaf = nativeFocusLeaf();
			if (leaf) bringIntoView(leaf, 'into-view');
			return;
		}
		const end = deps.selectionState.cellLandingFor(focus);
		await descendTo(deps.root, end.path, { current: at(generation) });
		const whole = heldWhole(end.path);
		if (whole) bringIntoView(whole, 'into-view');
		else bringIntoView(end.path, 'into-view', (el) => caretRectAtRaw(el, end.offset));
		// The caret stays in the block the range began in, whose keys serve the range, until a far end
		// windows that block out. Then an end with text takes it, so a composition has somewhere to go.
		const node = blockNodeAt(deps.getDoc(), end.path);
		if (holdsFocus() || !node || isWholeBlockUnit(node)) return;
		// Raw 0 parks before any hidden marker; `CURSOR_START` clamps past them as a placement does.
		await park({ path: docPathFrom(end.path), offset: end.offset || CURSOR_START });
	}

	/** False once the element holding the caret has left the editor; true where nothing renders. */
	function holdsFocus(): boolean {
		const root = deps.getEditorRoot();
		return !root || root.contains(document.activeElement);
	}

	/** The leaf holding the browser's selection focus, a table cell's own path in a cell. */
	function nativeFocusLeaf(): number[] | null {
		const node = readNativeSelection()?.focus.node;
		const el = node instanceof Element ? node : (node?.parentElement ?? null);
		if (!el || !deps.getEditorRoot()?.contains(el)) return null;
		return findCellPathForElement(el) ?? findBlockPathForElement(el);
	}

	function showArrival(path: readonly number[]): void {
		const el = deps.scroll && deps.getBlockElByPath([...path]);
		const active = el ? document.activeElement : null;
		if (!el?.contains(active)) return;
		// A cell shows whole; any other leaf only the caret's line (its first, in reading mode), so a
		// paragraph taller than the viewport doesn't jump the page by a screen.
		const cell = findCellPathForElement(active);
		const cellEl = cell && deps.getBlockElByPath(cell);
		const leaf = findBlockPathForElement(active);
		const leafEl = (leaf && deps.getBlockElByPath(leaf)) ?? el;
		deps.scroll?.showRect(() => {
			if (cellEl) return cellEl.getBoundingClientRect();
			return isReading() ? firstLineBox(leafEl) : caretBox(leafEl);
		});
	}

	/** Reading mode has no caret: the block's own `focus` picks the element, focus moves on to a
	 *  widget ending at the landing point, and the caret goes, so every engine starts Tab there. */
	function focusWithoutCaret(
		component: BlockComponent,
		leafPath: readonly number[],
		offset: number
	) {
		deps.selectionState.batch(() => {
			component.focus(offset);
			const el = deps.getBlockElByPath([...leafPath]);
			(el && widgetTabStopEndingAt(el, offset))?.focus({ preventScroll: true });
			deps.caretWriter.clear();
		});
	}

	const nodeAt = (path: readonly number[]) => blockNodeAt(deps.getDoc(), path);

	/** Selects the picture a slide is, where a caret beside it would hardly show. */
	function pickSlidePicture(
		component: BlockComponent | null,
		path: readonly number[],
		offset: number,
		{ beside }: LandOptions
	): boolean {
		if (beside || !isSlidePicture(nodeAt(path.slice(0, -1)), nodeAt(path), deps.reading))
			return false;
		return (
			component?.enterEdgeWidget?.(entryEdge(offset).child === 'first' ? 'start' : 'end') ?? false
		);
	}

	function pickClicked(path: readonly number[]): boolean {
		if (!clickPicksPicture(nodeAt(path.slice(0, -1)), nodeAt(path), deps.reading)) return false;
		return componentAt(deps.root, path)?.enterEdgeWidget?.('end') ?? false;
	}

	async function landAt(
		pos: CaretPosition,
		stamp: number,
		reveal: RevealPolicy,
		opts: LandOptions = {}
	): Promise<LandingOutcome> {
		if (stilled || opts.away) return 'stale';
		const target = caretTargetFor(deps.getDoc(), pos);
		if (!target) return 'unresolvable';
		const component = await descendTo(deps.root, target.leafPath, { current: at(stamp) });
		// A descent cut short by a swap reports 'stale', not 'unresolvable'.
		if (generation !== stamp) return 'stale';
		if (!component) return 'unresolvable';
		forgetFor(opts);
		const reading = isReading();
		placeWithoutScrolling(() =>
			reading
				? focusWithoutCaret(component, target.leafPath, target.offset)
				: pickSlidePicture(component, target.leafPath, target.offset, opts) ||
					component.focus(target.offset)
		);
		// A split's second half starts plain, whatever format the text after the cut carries.
		if (pos.fresh) deps.caretMemory.noteOutside();
		const lines = pos.openLines;
		if (lines) {
			const opened = component.openBreak?.(lines) ?? false;
			assertInvariant('open-lines-reopened', () => checkOpenLinesReopened(lines, opened));
		}
		bringIntoView(target.leafPath, reveal);
		if (reading) {
			assertInvariant('reading-landing-leaves-no-caret', () =>
				checkReadingLandingLeavesNoCaret(
					deps.getBlockElByPath([...target.leafPath]),
					readNativeSelection()?.focus.node ?? null
				)
			);
		}
		return 'placed';
	}

	async function restoreAt(
		selection: EditorSelection | GapCaretSelection,
		opts: LandOptions,
		focusFirst: boolean
	): Promise<SelectionRestoreOutcome> {
		const reveal = opts.reveal ?? 'into-view';
		const stamp = opts.stamp ?? generation;
		if (stilled || generation !== stamp) return 'unplaced';
		if (isGapSelection(selection)) {
			if (opts.away) return 'unplaced';
			return restoreGapCaret(selection.gapCaret, {
				getDoc: deps.getDoc,
				selectionState: deps.selectionState,
				caretWriter: deps.caretWriter,
				caretMemory: deps.caretMemory,
				mount: (path) => descendTo(deps.root, path, { current: at(stamp) }),
				show: reveal === 'mount' ? async () => {} : showGap,
				current: at(stamp)
			});
		}
		const doc = deps.getDoc();
		const anchor = resolveSelectionPoint(doc, selection.anchor);
		const focus = resolveSelectionPoint(doc, selection.focus);
		if (!anchor || !focus) return 'unresolvable';
		// A stored caret places at its byte, not through the block's `focus`: the byte is where a
		// caret once sat, and a kind's own landing rule would move it.
		const caretAt = (point: SelectionPoint): SelectionPoint => {
			const cell = deps.selectionState.cellLandingFor(point);
			const target = caretTargetFor(doc, { path: docPathFrom(cell.path), offset: cell.offset });
			return target ? { path: [...target.leafPath], offset: target.offset } : cell;
		};
		const route = deps.selectionState.restoreRoute(anchor, focus);
		if (opts.away) {
			// A range the write emptied is a caret, which nobody away has.
			if (route === 'collapsed') return 'unplaced';
			holdRestoredRange(deps.selectionState, { anchor, focus }, route);
			return 'applied';
		}
		const holdsCaret = route === 'collapsed' || route === 'custom';
		const mountPath = holdsCaret ? caretAt(focus).path : focus.path;
		if (route === 'collapsed') {
			assertInvariant('closed-body-caret', () =>
				checkNoCaretInClosedBody(doc, mountPath, collapsedContainerHiding)
			);
		}
		const mounted = await descendTo(deps.root, mountPath, { current: at(stamp) });
		if (generation !== stamp) return 'unplaced';
		forgetFor(opts);
		const caret = route === 'collapsed' ? caretAt(focus) : null;
		const target = caret && componentAt(deps.root, caret.path);
		// Reading mode has no caret, so a stored one lands as focus on its block, as a jump does.
		if (caret && target && isReading()) {
			placeWithoutScrolling(() => focusWithoutCaret(target, caret.path, caret.offset));
			bringIntoView(mountPath, reveal);
			return mounted ? 'applied' : 'unplaced';
		}
		const picks = () => !!caret && pickSlidePicture(target, caret.path, caret.offset, opts);
		if (placeWithoutScrolling(picks)) {
			bringIntoView(mountPath, reveal);
			return 'applied';
		}
		const placed = placeWithoutScrolling(() =>
			applySelectionToDom(
				{ anchor, focus },
				{
					selectionState: deps.selectionState,
					getBlockElByPath: deps.getBlockElByPath,
					caretAt,
					heldRangeInput: deps.heldRangeInput,
					caretWriter: deps.caretWriter,
					landCaret: (point) => {
						const component = componentAt(deps.root, point.path);
						if (component && landsRestoredCaret(component)) {
							// Focused first, as an arrival is: a row that shows its source at the caret reads
							// as shown only then, so the write keeps a caret on its marker.
							if (focusFirst)
								deps.getBlockElByPath([...point.path])?.focus({ preventScroll: true });
							component.landRestoredCaret(point.offset);
							return true;
						}
						// A block with no text takes the caret as its own focus, as an arrow arriving there does.
						const node = blockNodeAt(doc, point.path);
						if (!node || !isWholeBlockUnit(node) || !component?.parkCaret) return false;
						component.parkCaret(point.offset);
						return true;
					}
				}
			)
		);
		if (route === 'collapsed' && placed) {
			assertInvariant('restored-caret-focus', () => {
				// A block drawn in place of its text isn't asked: one opens its source a render later,
				// and block math's restore is a known gap.
				const root = deps.getEditorRoot();
				if (root && drawnWithoutText(root, mountPath)) return null;
				return checkRestoredCaretFocus(deps.getBlockBoxByPath(mountPath));
			});
		}
		bringIntoView(heldWhole(mountPath) ?? mountPath, reveal);
		return mounted && placed ? 'applied' : 'unplaced';
	}

	return {
		land: (pos, opts = {}) =>
			landAt(pos, opts.stamp ?? generation, opts.reveal ?? 'into-view', opts),

		restore: (selection, opts = {}) => restoreAt(selection, opts, false),
		restoreEdit: (selection, opts = {}) => restoreAt(selection, opts, true),
		async still(run) {
			stilled++;
			try {
				return await run();
			} finally {
				stilled--;
			}
		},

		park,
		pickClicked,

		mount: (path, opts) => descendTo(deps.root, path, { ...opts, current: at(generation) }),
		followArrival(path) {
			// A block showing its source on arrival focuses a render after the move hands it the caret.
			void rendered().then(() => showArrival(path));
		},
		showGap,
		showSelectionEnd,
		away() {
			if (deps.focusInText()) return false;
			// A diagram's source is a form field and still the document's text; a range held beside it
			// would take the focus back out of it.
			const path =
				!deps.selectionState.ownsRange && findBlockPathForElement(document.activeElement);
			const component = path && componentAt(deps.root, path);
			return !(component && landsRestoredCaret(component) && component.holdsFieldCaret?.());
		},
		generation: () => generation,
		noteTreeSwap: () => {
			generation++;
		}
	};
}
