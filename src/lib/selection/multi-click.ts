/**
 * Double and triple click: the second click of a run selects the word under it, the third the
 * whole block's text, and a drag from either grows by that unit. The editor owns the gesture
 * from the second click because the browser's word rule varies by platform and walks into widgets.
 * The word is a segment of the text the word delete reads, so the two share word boundaries.
 */

import { wordSegments, type WordSegment } from '../core/text-units';
import { caretOffsetAtPoint } from '../browser/point';
import type { UserScrollport } from '../windowing/scroll-ancestors';
import {
	containerDomTextLength,
	rawOfWalkOffset,
	visibleIndexAt,
	visibleWalkText
} from '../browser/offsets';
import { isWholeBlockInputProxy } from './whole-block-input';
import type { BlockElLookup } from '../caret/block-el-lookup';
import { installDragListener, type DragGranularity } from './drag-pointer';
import {
	applySingleBlockRange,
	applySurfaceContentRange,
	type HeldRangeInput
} from './native-bridge';
import type { CaretWriter } from '../browser/caret-writer';
import { blockNearPoint, type NearestBlock } from './nearest-block';
import type { SelectionEndpoint, SelectionPoint } from './primitives';
import type { SelectionState } from './selection-state.svelte';
import { fingerPress } from './pointer-gesture';
import { takeOverBrowserRange } from './finger-takeover';

export type ClickGranularity = 'word' | 'block';

export interface Span {
	start: number;
	end: number;
}

// ── The word rule ────────────────────────────────────────────────────────────

/** The segment at `offset`: the word ending there if there is one, else the segment starting
 *  there, as the browser takes it. Null on a platform with no segmenter. */
export function wordSpanAt(text: string, offset: number): Span | null {
	const segments = text.length === 0 ? null : wordSegments(text);
	if (!segments) return null;
	const at = Math.max(0, Math.min(offset, text.length));
	const left = at > 0 ? segments.containing(at - 1) : undefined;
	const right = at < text.length ? segments.containing(at) : undefined;
	if (left && right && left.index === right.index) return spanOf(left);
	if (left?.isWordLike) return spanOf(left);
	const pick = right ?? left;
	return pick ? spanOf(pick) : null;
}

function spanOf(segment: WordSegment): Span {
	return { start: segment.index, end: segment.index + segment.segment.length };
}

/** The raw span `granularity` takes around a raw offset in `surface`; null where the word rule
 *  has nothing to read. */
export function spanAround(
	surface: HTMLElement,
	granularity: ClickGranularity,
	rawOffset: number
): Span | null {
	if (granularity === 'block') {
		return { start: 0, end: rawOfWalkOffset(surface, containerDomTextLength(surface)) };
	}
	const visible = visibleWalkText(surface);
	const span = wordSpanAt(visible.text, visibleIndexAt(visible, rawOffset));
	if (!span) return null;
	return { start: visible.rawStart[span.start], end: visible.rawEnd[span.end - 1] };
}

/** The unit a click count selects; a run stays at the block unit past three clicks. */
export function granularityForClickCount(clickCount: number): ClickGranularity | null {
	if (clickCount === 2) return 'word';
	return clickCount >= 3 ? 'block' : null;
}

// ── The gesture ──────────────────────────────────────────────────────────────

export interface MultiClickDeps {
	editorRoot: HTMLElement;
	selection: SelectionState;
	caretWriter: CaretWriter;
	getBlockElByPath: BlockElLookup;
	heldRangeInput: HeldRangeInput;
	getScrollContainer(): UserScrollport;
	lifetimeSignal?: AbortSignal;
	/** A click outside every editable element (the margin, a container's own box) names the
	 *  nearest block, as a single click there does; null when the click is on a button or handle. */
	marginBlockAt(target: EventTarget | null, clientX: number, clientY: number): NearestBlock | null;
	/** Whether the click landed on an inline widget the editor already holds selected whole. */
	pressesSelectedWidget(target: EventTarget | null): boolean;
	/** Selects the picture whose slide `surface` is, which every click there means; false elsewhere. */
	picksPicture(surface: HTMLElement): boolean;
}

/** Root listeners for the gesture. The mousedown and mouseup are cancelled so the browser paints
 *  no caret over the range, but never the pointerdown, which would silence the click. */
export function installMultiClickSelect(deps: MultiClickDeps): () => void {
	let lastPointerDown: PointerEvent | null = null;
	let claimed = false;
	const onPointerDown = (e: PointerEvent) => {
		lastPointerDown = e;
	};
	const onMouseUp = (e: MouseEvent) => {
		if (claimed) e.preventDefault();
	};
	const onMouseDown = (e: MouseEvent) => {
		claimed = false;
		const granularity = granularityForClickCount(e.detail);
		if (!granularity || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
		if (granularity === 'word' && pressesInlineWidget(e.target)) return;
		// A widget already selected whole took the run with its first click, so no later click of
		// that run is the block's: claiming one would paint a range over an object selection.
		if (deps.pressesSelectedWidget(e.target)) return;
		const press = pressedSurface(deps, e);
		if (!press) return;
		// The browser's own word pick would land in the nearest text, which no single click there
		// focuses either.
		if (press === NO_TEXT || deps.picksPicture(press.surface)) {
			e.preventDefault();
			claimed = true;
			return;
		}
		const anchorSpan = selectAtPoint(
			deps.caretWriter,
			press.surface,
			granularity,
			e.clientX,
			e.clientY
		);
		if (!anchorSpan) return;
		e.preventDefault();
		claimed = true;
		// A finger's double tap picks the word as a long press does, so it's the editor's range too;
		// a finger's drag after it is a scroll, not a selection.
		const finger = lastPointerDown && fingerPress(lastPointerDown);
		if (finger) {
			takeOverBrowserRange({ ...deps, lifetimeSignal: deps.lifetimeSignal ?? null }, finger);
			return;
		}
		const anchor =
			press.anchor ?? blockNearPoint(deps.editorRoot, e.clientX, e.clientY)?.endpointHere();
		if (!anchor || !lastPointerDown) return;
		installDragListener(
			{
				editorRoot: deps.editorRoot,
				touch: 'browser',
				scrollContainer: deps.getScrollContainer(),
				selection: deps.selection,
				caretWriter: deps.caretWriter,
				getBlockElByPath: deps.getBlockElByPath,
				heldRangeInput: deps.heldRangeInput,
				lifetimeSignal: deps.lifetimeSignal,
				granularity: createGranularity(
					deps.getBlockElByPath,
					press.surface,
					granularity,
					anchorSpan
				)
			},
			anchor,
			lastPointerDown
		);
	};
	deps.editorRoot.addEventListener('pointerdown', onPointerDown);
	deps.editorRoot.addEventListener('mousedown', onMouseDown);
	deps.editorRoot.addEventListener('mouseup', onMouseUp);
	return () => {
		deps.editorRoot.removeEventListener('pointerdown', onPointerDown);
		deps.editorRoot.removeEventListener('mousedown', onMouseDown);
		deps.editorRoot.removeEventListener('mouseup', onMouseUp);
	};
}

/** A margin press nearest a block with no text of its own (a table, a rule): nothing to select. */
const NO_TEXT = 'no-text';

/** The editable element a click selects in: the one under it, else the nearest block's own
 *  text, the way a single click in the margin lands there. */
function pressedSurface(
	deps: MultiClickDeps,
	e: MouseEvent
): { surface: HTMLElement; anchor: SelectionEndpoint | null } | typeof NO_TEXT | null {
	// Up through a non-editable span inside the editable (a list's `- ` prefix) to the editable.
	const own = surfaceOf(e.target);
	if (own) return isWholeBlockInputProxy(own) ? null : { surface: own, anchor: null };
	const near = deps.marginBlockAt(e.target, e.clientX, e.clientY);
	if (!near) return null;
	if (!near.ownText) return NO_TEXT;
	const offset = caretOffsetAtPoint(near.ownText, e.clientX, e.clientY);
	return {
		surface: near.ownText,
		anchor: offset === null ? null : { path: near.path.slice(), offset }
	};
}

/** Selects the unit's span at the click and returns it, in raw offsets. */
function selectAtPoint(
	writer: CaretWriter,
	surface: HTMLElement,
	granularity: ClickGranularity,
	clientX: number,
	clientY: number
): Span | null {
	if (granularity === 'block') {
		applySurfaceContentRange(writer, surface);
		return spanAround(surface, 'block', 0);
	}
	const offset = caretOffsetAtPoint(surface, clientX, clientY);
	const span = offset === null ? null : spanAround(surface, 'word', offset);
	if (!span || span.start === span.end) return null;
	applySingleBlockRange(writer, surface, span.start, span.end);
	return span;
}

function createGranularity(
	getBlockElByPath: BlockElLookup,
	surface: HTMLElement,
	granularity: ClickGranularity,
	anchorSpan: Span
): DragGranularity {
	return {
		surface,
		anchorSpan,
		spanAround: (offset) =>
			spanAround(surface, granularity, offset) ?? { start: offset, end: offset },
		expandFocus: (point: SelectionPoint, side): SelectionEndpoint => {
			const el = point.cellCoordinate ? null : getBlockElByPath(point.path);
			const span = el && spanAround(el, granularity, point.offset);
			if (!span) return point;
			return { path: point.path.slice(), offset: side === 'after' ? span.end : span.start };
		}
	};
}

/** The second click on an inline widget is that widget's own gesture (a footnote's double-click
 *  takes its whole token), so the word level does nothing there. */
function pressesInlineWidget(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest('[data-inline-widget]') !== null;
}

function surfaceOf(target: EventTarget | null): HTMLElement | null {
	let el = target instanceof HTMLElement ? target : null;
	while (el && el.contentEditable !== 'true') el = el.parentElement;
	return el;
}
