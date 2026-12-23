/**
 * Reactive state for the selections the editor owns: a range (across blocks, or a finger's in one
 * block), a gap caret (`gap-caret.ts`), or an inline widget selected whole. At most one is live,
 * since every mutator writes all three through one private writer; all are null while the
 * browser's own selection rules. Transitions: `docs/design/selection.md` § Cross-block selection.
 */

import type { DocumentView } from '../core/node-views';
import { displayEndAt, isBlockNode, nodeAt } from '../tree-operations/node-primitives';
import type { GapCaretPosition } from './gap-caret';
import type {
	SelectedWidgetRange,
	SelectionEndpoint,
	SelectionPoint,
	WidgetTarget
} from './primitives';
import { isWholeBlockEndpoint, normalize, widgetMovedTo, widgetOpener } from './primitives';
import {
	cellEndpointDeepPath,
	normalizeTableEndpoint,
	snapCrossBlockTableEndpoints,
	wholeTableEndpoint
} from './table-endpoint-snap';
import { normalizeCharEndpoint } from './char-endpoint-snap';
import { comparePaths, pathsEqual } from './path-math';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkCrossBlockEndpointCoordinates } from '../invariants/selection-endpoints';
import { checkOwnedRangeFromFinger } from '../invariants/owned-range-from-finger';
import { checkCellTextEndpoint } from '../invariants/cell-text-endpoint';
import { isFingerPress, type FingerPress } from './pointer-gesture';
import { isWholeBlockUnit } from '../schema/whole-block-unit';
import type { BlockSpan, HeldPlace } from './range-bytes';

// ── Public factory ──────────────────────────────────────────────────────────

export interface SelectionStateOptions {
	/** Fires after any mutation, or once at the end of a {@link SelectionState.batch} that held
	 *  one; `placementOnly` says a caret placement was all the flush held. */
	onChange?: (change: { placementOnly: boolean }) => void;
	/** Document accessor. Absent in harnesses that only exercise cross-block semantics, where no
	 *  point is normalized and a table endpoint is stored as written. */
	getDoc?: () => DocumentView;
	/** The live span of the widget a selection holds, or null once none starts there. Absent, a
	 *  selected widget has no range and reports the offset it was entered at. */
	widgetSpan?: (target: WidgetTarget) => { start: number; end: number } | null;
	/** Holds a selected widget's place, so it moves with its bytes through every write. Absent, it
	 *  stays where it was selected. */
	holdSpan?: (span: BlockSpan) => HeldPlace<BlockSpan> | null;
}

export function createSelectionState(options?: SelectionStateOptions): SelectionState {
	return new SelectionStateImpl(options);
}

// ── Interface ───────────────────────────────────────────────────────────────

export type RestoreRoute = 'collapsed' | 'single-block' | 'whole-block' | 'custom';

export interface SelectionState {
	readonly anchor: SelectionPoint | null;
	readonly focus: SelectionPoint | null;
	/** Whether the editor holds the range rather than the browser's native selection: across
	 *  blocks, a rectangle of cells, a block held whole, or a finger's range inside one block. */
	readonly ownsRange: boolean;
	/** Whether that range is text inside one block (a finger's, G1.170), the one owned range a
	 *  command made for one block runs on; false across blocks, over cells, or a block held whole. */
	readonly rangeInOneBlock: boolean;
	/** Whether the overlay paints the range instead of the browser: every range the editor owns
	 *  but a single cell and the keyboard's equal-offset starting pair. */
	readonly isCustomRendered: boolean;
	readonly start: SelectionPoint | null;
	readonly end: SelectionPoint | null;
	readonly selectAllCount: number;
	/** The third mode: a collapsed caret in a between-blocks boundary (`gap-caret.ts`). */
	readonly gapCaret: GapCaretPosition | null;
	/** One block taken whole as the range (a drag inside a leaf with no text, such as an equation),
	 *  which the same-path check would otherwise refuse; the overlay paints it as a unit. */
	readonly wholeUnitPath: number[] | null;
	/** The inline widget selected whole, or null. Copied out, like `gapCaret`. */
	readonly widget: WidgetTarget | null;
	/** Moves the selected widget with its bytes, silently, or ends it once a write took them. Called
	 *  as each write announces: a place read during a teardown would read the tree before it. */
	followWidget(): void;
	/** A fresh number for each widget selected, the same while one stays selected. */
	readonly widgetEntry: number;
	/** The selected widget's span read from the live document, since its own commits move its
	 *  end; null with no widget selected, or once no widget starts at its byte. */
	widgetRange(): SelectedWidgetRange | null;
	/** The caret a selected widget stands for: the edge of its span it was entered from. */
	widgetCaret(): SelectionPoint | null;
	/** The selected widget when it sits in the block at `path`, or null. */
	widgetIn(path: readonly number[]): WidgetTarget | null;

	// Every mutator below is silent when it changes nothing: a reset that clears what is
	// already clear must not make a subscriber re-read an unmoved selection.
	enterCrossBlock(anchor: SelectionEndpoint, focus: SelectionEndpoint): void;
	/** Takes a range inside one block as the editor's, which only a finger makes (a long press's
	 *  word, a handle dragged back into its block); ends in two blocks enter as `enterCrossBlock`. */
	ownBlockRange(anchor: SelectionPoint, focus: SelectionPoint, press: FingerPress): void;
	extendFocus(point: SelectionEndpoint): void;
	collapse(): void;
	clear(): void;
	/** Drops whatever is live without notifying, for a document swap: it addresses the outgoing
	 *  tree, and the restore that follows announces the new selection. */
	dropForDocumentSwap(): void;
	setGapCaret(pos: GapCaretPosition): void;
	clearGapCaret(): void;
	/** Selects a widget whole and announces it. A widget ending by itself announces nothing: the
	 *  caret that replaces it announces itself. */
	selectWidget(target: WidgetTarget): void;
	/** Ends a selected widget as `clear` does; with none selected, ends nothing else. */
	clearWidget(): void;
	incrementSelectAllCount(): void;
	resetSelectAllCount(): void;

	/** Notifies for a change no mutator above sees (a caret the editor placed, a restore, a source
	 *  swap), since subscribers read back through `getSelection()`. Coalesces inside a batch. */
	announceSelection(): void;

	/**
	 * Notifies for a caret placement. The flush says whether a placement was all it held, so a
	 * listener can drop one that put the caret where it already was.
	 */
	announcePlacement(): void;

	/** Holds the change notification until `mutate` returns, then fires once; nests, and flushes on
	 *  a throw. Wrap a state write and its caret placement so no notify lands between the two. */
	batch(mutate: () => void): void;

	/** Classifies a pair `resolveSelectionPoint` returned, for a DOM restore, touching no state. A
	 *  same-path pair over a block with no character position is that block held whole. */
	restoreRoute(anchor: SelectionPoint, focus: SelectionPoint): RestoreRoute;
	/** Where a caret lands for `point`: a cell endpoint in its cell's `[table, row, col]` leaf at
	 *  offset 0, any other point as itself. Every mount and caret placement goes through here. */
	cellLandingFor(point: SelectionPoint): SelectionPoint;
}

// ── Implementation ──────────────────────────────────────────────────────────

// Normalization flags both corners of a rectangle, so either flag names the pair's space.
function isCellPair(a: SelectionPoint, f: SelectionPoint): boolean {
	return a.cellCoordinate === true || f.cellCoordinate === true;
}

/** The one live editor-owned selection a write leaves behind; null ends all of them. */
type Claim =
	| { range: { anchor: SelectionPoint; focus: SelectionPoint; wholeUnit: number[] | null } }
	| { gap: GapCaretPosition }
	| { widget: HeldWidget }
	| null;

class SelectionStateImpl implements SelectionState {
	// Separate cells, so a reader of one kind (the image overlay reads the widget) doesn't re-run
	// on every write of another, such as each move of a drag.
	#anchor: SelectionPoint | null = $state(null);
	#focus: SelectionPoint | null = $state(null);
	#gapCaret: GapCaretPosition | null = $state(null);
	#wholeUnit: number[] | null = $state(null);
	#widget: HeldWidget | null = $state.raw(null);
	#widgetEntries = 0;
	#selectAllCount: number = $state(0);
	#onChange?: (change: { placementOnly: boolean }) => void;
	#getDoc?: () => DocumentView;
	#widgetSpan?: SelectionStateOptions['widgetSpan'];
	#holdSpan?: SelectionStateOptions['holdSpan'];
	#batchDepth = 0;
	#notifyPending = false;
	// False once a notification that is not a caret placement joins the pending flush.
	#placementOnly = true;

	constructor(options?: SelectionStateOptions) {
		this.#onChange = options?.onChange;
		this.#getDoc = options?.getDoc;
		this.#widgetSpan = options?.widgetSpan;
		this.#holdSpan = options?.holdSpan;
	}

	// The only writer of the five cells, so no mutator can set one kind without ending the others.
	#claim(next: Claim): void {
		const range = next && 'range' in next ? next.range : null;
		this.#anchor = range?.anchor ?? null;
		this.#focus = range?.focus ?? null;
		this.#wholeUnit = range?.wholeUnit ?? null;
		this.#gapCaret = next && 'gap' in next ? next.gap : null;
		this.#widget?.place?.release();
		this.#widget = next && 'widget' in next ? next.widget : null;
	}

	batch(mutate: () => void): void {
		this.#batchDepth += 1;
		try {
			mutate();
		} finally {
			this.#batchDepth -= 1;
			if (this.#batchDepth === 0 && this.#notifyPending) {
				this.#notifyPending = false;
				this.#flush();
			}
		}
	}

	#notify(fromPlacement = false): void {
		if (!fromPlacement) this.#placementOnly = false;
		if (this.#batchDepth > 0) {
			this.#notifyPending = true;
			return;
		}
		this.#flush();
	}

	#flush(): void {
		const placementOnly = this.#placementOnly;
		this.#placementOnly = true;
		this.#onChange?.({ placementOnly });
	}

	get anchor(): SelectionPoint | null {
		return this.#anchor;
	}

	get focus(): SelectionPoint | null {
		return this.#focus;
	}

	// Copied out, as `setGapCaret` copies in: a consumer that mutates what it reads back
	// would otherwise write state without notifying anyone.
	get gapCaret(): GapCaretPosition | null {
		return this.#gapCaret && copyGap(this.#gapCaret);
	}

	get ownsRange(): boolean {
		return this.#anchor !== null && this.#focus !== null;
	}

	get rangeInOneBlock(): boolean {
		const anchor = this.#anchor;
		const focus = this.#focus;
		return !!anchor && !!focus && !this.#wholeUnit && this.#isSamePathProseRange(anchor, focus);
	}

	get wholeUnitPath(): number[] | null {
		return this.#wholeUnit?.slice() ?? null;
	}

	get widget(): WidgetTarget | null {
		return this.#widget && copyWidget(this.#widget.target);
	}

	get widgetEntry(): number {
		return this.#widget?.entry ?? 0;
	}

	widgetRange(): SelectedWidgetRange | null {
		const widget = this.#widget?.target;
		const span = widget && this.#widgetSpan?.(copyWidget(widget));
		return widget && span
			? { path: widget.paragraphPath.slice(), start: span.start, end: span.end }
			: null;
	}

	widgetCaret(): SelectionPoint | null {
		const widget = this.#widget?.target;
		if (!widget) return null;
		const live = this.widgetRange();
		const fromStart = widget.preSelectOffset === widget.sourceStart;
		const offset = live ? (fromStart ? live.start : live.end) : widget.preSelectOffset;
		return { path: widget.paragraphPath.slice(), offset };
	}

	widgetIn(path: readonly number[]): WidgetTarget | null {
		const widget = this.#widget?.target;
		return widget && pathsEqual(widget.paragraphPath, path) ? copyWidget(widget) : null;
	}

	get isCustomRendered(): boolean {
		const anchor = this.#anchor;
		const focus = this.#focus;
		if (!anchor || !focus) return false;
		if (this.#wholeUnit) return true;
		if (!pathsEqual(anchor.path, focus.path)) return true;
		// A same-path pair is a rectangle of cells or a finger's text range; one cell is the
		// browser's, and the keyboard's starting pair holds nothing yet.
		return anchor.offset !== focus.offset;
	}

	get start(): SelectionPoint | null {
		return this.#normalizedSnapped()?.start ?? null;
	}

	get end(): SelectionPoint | null {
		return this.#normalizedSnapped()?.end ?? null;
	}

	// Cross-block table endpoints snap to whole rows so highlight, copy, and delete agree
	// (table-endpoint-snap.ts). Harnesses without getDoc never carry a table endpoint.
	#normalizedSnapped(): { start: SelectionPoint; end: SelectionPoint } | null {
		if (!this.#anchor || !this.#focus) return null;
		const range = normalize({ anchor: this.#anchor, focus: this.#focus });
		const getDoc = this.#getDoc;
		if (!getDoc) return range;
		return snapCrossBlockTableEndpoints(getDoc(), range.start, range.end);
	}

	get selectAllCount(): number {
		return this.#selectAllCount;
	}

	enterCrossBlock(anchor: SelectionEndpoint, focus: SelectionEndpoint): void {
		// Both ends on one block with no text: the block is the range, stored as its full span
		// (a table's first and last cell) and flagged whole, as a same-path pair is refused below.
		if (
			isWholeBlockEndpoint(anchor) &&
			isWholeBlockEndpoint(focus) &&
			pathsEqual(anchor.path, focus.path)
		) {
			const path = anchor.path.slice();
			const doc = this.#getDoc?.();
			const a = (doc && wholeTableEndpoint(doc, path, 'start')) ?? { path, offset: 0 };
			const f = (doc && wholeTableEndpoint(doc, path, 'end')) ?? {
				path: path.slice(),
				offset: doc ? displayEndAt(doc, path) : 0
			};
			this.#assertEndpointCoordinates(a, f);
			this.#claim({ range: { anchor: a, focus: f, wholeUnit: path.slice() } });
			this.#notify();
			return;
		}
		const a = this.#normalizePoint(anchor, focus.path);
		const f = this.#normalizePoint(focus, anchor.path);
		// A same-path text pair is the browser's here, where every route but a finger's passes (that
		// one owns it through `ownBlockRange`); a cell rectangle and the keyboard's first pair stay.
		if (this.#isSamePathProseRange(a, f)) {
			this.#claim(null);
		} else {
			this.#assertEndpointCoordinates(a, f);
			this.#claim({ range: { anchor: a, focus: f, wholeUnit: null } });
		}
		this.#notify();
	}

	ownBlockRange(anchor: SelectionPoint, focus: SelectionPoint, press: FingerPress): void {
		assertInvariant('owned-range-from-finger', () =>
			checkOwnedRangeFromFinger(isFingerPress(press))
		);
		const a = this.#normalizePoint(anchor, focus.path);
		const f = this.#normalizePoint(focus, anchor.path);
		if (!this.#isSamePathProseRange(a, f)) this.#assertEndpointCoordinates(a, f);
		this.#claim({ range: { anchor: a, focus: f, wholeUnit: null } });
		this.#notify();
	}

	extendFocus(point: SelectionEndpoint): void {
		if (!this.#anchor) {
			throw new Error('SelectionState.extendFocus called without an anchor');
		}
		// Read again against the new focus: a whole-block range's anchor resolves its side afresh,
		// and a finger's word in a cell becomes that cell once the focus leaves it.
		const anchor = this.#normalizePoint(
			this.#wholeUnit ? { path: this.#wholeUnit, wholeBlock: true } : this.#anchor,
			point.path
		);
		const f = this.#normalizePoint(point, anchor.path);
		// A focus back on the anchor's text leaf shrinks to a single-block range, even at the
		// anchor's own offset: `extendFocus` never starts a pair, so landing there is a collapse.
		if (pathsEqual(anchor.path, f.path) && !isCellPair(anchor, f)) {
			this.#claim(null);
		} else {
			this.#assertEndpointCoordinates(anchor, f);
			this.#claim({ range: { anchor, focus: f, wholeUnit: null } });
		}
		this.#notify();
	}

	// The endpoint checks back up `#normalizePoint` at every write of anchor and focus.
	#assertEndpointCoordinates(anchor: SelectionPoint, focus: SelectionPoint): void {
		const getDoc = this.#getDoc;
		if (!getDoc) return;
		assertInvariant('cross-block-endpoint-coordinates', () =>
			checkCrossBlockEndpointCoordinates(getDoc(), anchor, focus)
		);
		assertInvariant('cell-text-endpoint', () => checkCellTextEndpoint(getDoc(), anchor, focus));
	}

	// Same text leaf, distinct offsets: the shape that must never enter cross-block state.
	// Equal-offset pairs are excluded so the keyboard's starting pair survives to its extend.
	#isSamePathProseRange(a: SelectionPoint, f: SelectionPoint): boolean {
		return pathsEqual(a.path, f.path) && !isCellPair(a, f) && a.offset !== f.offset;
	}

	// The one place every entry path normalizes: a table endpoint becomes a flagged cell index and
	// a character offset is clamped into its block. Without a document, points pass through.
	#normalizePoint(point: SelectionEndpoint, otherPath: readonly number[]): SelectionPoint {
		const getDoc = this.#getDoc;
		if (!getDoc) {
			return isWholeBlockEndpoint(point) ? { path: point.path.slice(), offset: 0 } : point;
		}
		const doc = getDoc();
		if (isWholeBlockEndpoint(point)) {
			const side = comparePaths(point.path, otherPath) > 0 ? 'end' : 'start';
			return (
				wholeTableEndpoint(doc, point.path, side) ?? normalizeCharEndpoint(doc, point, otherPath)
			);
		}
		if (point.cellCoordinate) return point;
		const snapped = normalizeTableEndpoint(doc, point.path, point.offset, otherPath);
		return snapped.cellCoordinate ? snapped : normalizeCharEndpoint(doc, snapped, otherPath);
	}

	collapse(): void {
		const announce = this.#hasCaretClaim();
		this.#claim(null);
		if (announce) this.#notify();
	}

	dropForDocumentSwap(): void {
		this.#claim(null);
	}

	clear(): void {
		const announce = this.#hasCaretClaim() || this.#selectAllCount !== 0;
		this.#claim(null);
		this.#selectAllCount = 0;
		if (announce) this.#notify();
	}

	// A range or a gap caret: what the clears announce ending. A widget is left out, since the
	// caret that replaces it announces itself.
	#hasCaretClaim(): boolean {
		return this.#anchor !== null || this.#focus !== null || this.#gapCaret !== null;
	}

	// The copy keeps a caller's own position object from writing through.
	setGapCaret(pos: GapCaretPosition): void {
		this.#claim({ gap: copyGap(pos) });
		this.#notify();
	}

	clearGapCaret(): void {
		if (this.#gapCaret === null) return;
		this.#claim(null);
		this.#notify();
	}

	selectWidget(target: WidgetTarget): void {
		const again = this.widgetIn(target.paragraphPath)?.sourceStart === target.sourceStart;
		const entry = again ? this.widgetEntry : ++this.#widgetEntries;
		const place = this.#holdSpan?.(widgetOpener(target)) ?? null;
		this.#claim({ widget: { target: copyWidget(target), place, entry } });
		this.#notify();
	}

	followWidget(): void {
		const held = this.#widget;
		if (!held?.place) return;
		const now = held.place.now();
		if (!now) return this.clear();
		const { target } = held;
		if (now.start === target.sourceStart && pathsEqual(now.path, target.paragraphPath)) return;
		this.#widget = { ...held, target: widgetMovedTo(target, now) };
	}

	clearWidget(): void {
		if (this.#widget !== null) this.clear();
	}

	incrementSelectAllCount(): void {
		this.#selectAllCount += 1;
		this.#notify();
	}

	restoreRoute(anchor: SelectionPoint, focus: SelectionPoint): RestoreRoute {
		if (!pathsEqual(anchor.path, focus.path)) return 'custom';
		if (anchor.offset === focus.offset) return 'collapsed';
		if (isCellPair(anchor, focus)) return 'custom';
		const doc = this.#getDoc?.();
		const node = doc ? nodeAt(doc, anchor.path) : null;
		return node && isBlockNode(node) && isWholeBlockUnit(node) ? 'whole-block' : 'single-block';
	}

	cellLandingFor(point: SelectionPoint): SelectionPoint {
		const getDoc = this.#getDoc;
		if (!getDoc) return point;
		const deepPath = cellEndpointDeepPath(getDoc(), point);
		return deepPath ? { path: deepPath, offset: 0 } : point;
	}

	resetSelectAllCount(): void {
		if (this.#selectAllCount === 0) return;
		this.#selectAllCount = 0;
		this.#notify();
	}

	announceSelection(): void {
		this.#notify();
	}

	announcePlacement(): void {
		this.#notify(true);
	}
}

function copyGap(pos: GapCaretPosition): GapCaretPosition {
	const { parentPath, index } = pos;
	return { parentPath: parentPath.slice(), index, ...(pos.held && { held: true }) };
}

interface HeldWidget {
	/** Where it stands. */
	target: WidgetTarget;
	place: HeldPlace<BlockSpan> | null;
	entry: number;
}

// Copied at both ends, as the gap caret is: neither a caller's object nor a reader's copy can
// write the stored widget without a notification.
function copyWidget(target: WidgetTarget): WidgetTarget {
	return {
		paragraphPath: target.paragraphPath.slice(),
		sourceStart: target.sourceStart,
		preSelectOffset: target.preSelectOffset
	};
}
