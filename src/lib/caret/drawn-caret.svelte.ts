/**
 * The caret the editor draws itself: one bar per editor, inside the block it draws for, with the
 * browser's own caret hidden only on that editable. It also draws where the browser can't: beside
 * an inline widget and across a gap between blocks. The native selection never moves, so typing,
 * IME and screen readers read the real one. A paint runs once per task after Svelte's flush, or at
 * the next frame for a move the browser made; it reads layout and writes only the bar and the mark.
 */

import { untrack } from 'svelte';
import { rendered } from '../rendered';
import { MediaQuery } from 'svelte/reactivity';
import type { SelectionState } from '../selection/selection-state.svelte';
import {
	caretHost,
	chipStopBox,
	codeChipEdge,
	hostBox,
	measureCaret,
	widgetEdgeAt,
	widgetEdgeBox
} from './drawn-caret-measure';
import { frameBeside } from '../browser/caret-spot';
import { caretPositionInElement } from '../browser/point';
import { clickMovesCaret } from '../browser/offsets';
import { readNativeSelection } from '../browser/selection-read';
import type { CompositionTracker } from '../browser/composition';
import {
	drawnCaretTarget,
	hidesBrowserCaret,
	type DrawnCaretReads,
	type DrawnCaretRect,
	type DrawnCaretTarget
} from './drawn-caret-target';
import {
	countCaretPaint,
	markCaretPaint,
	markCaretRequest,
	recordCaretFrameMove
} from '../perf/instruments';
import type { CaretLook } from './caret-look';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkDrawnCaretAgrees, checkOneCaretShowing } from '../invariants/drawn-caret';

// ── Public API ──────────────────────────────────────────────────────────────

/** Who draws the caret: `auto` draws on a fine primary pointer and leaves a coarse one native. */
export type CaretMode = 'auto' | 'native' | 'drawn';

/** An editable the drawn caret may draw for, registered while it is mounted. */
export interface CaretSource {
	readonly el: HTMLElement;
	/** False while a composition or a leaf's painted source owns the caret: the native one shows. */
	drawable(): boolean;
	/** The key a click's widget edge in this editable is held under; absent where it holds none. */
	readonly widgetEdgeOwner?: object;
	/** Set by the gap caret's proxy: the element the bar lies across, between two blocks. */
	readonly gapHost?: HTMLElement;
	/** The look of a text caret at `range`, a collapsed range inside `el`; absent draws the plain bar. */
	look?(range: Range): CaretLook;
}

export interface DrawnCaret {
	/** Paints once this task's flush has landed; a second call in the task adds nothing. */
	request(): void;
	/** Returns the unregister, for the editable's teardown; it releases the owner's widget edge. */
	register(source: CaretSource): () => void;
	/** Holds the widget edge a click meant, one per editor; null releases it if `owner` holds it. */
	armWidgetEdge(owner: object, offset: number | null): void;
	/** The offset `owner` holds, or null; a plain read, outside any effect. */
	widgetEdgeFor(owner: object): number | null;
}

/** The editor's own handle on the drawn caret. */
export interface EditorDrawnCaret extends DrawnCaret {
	/** Shows the bar for each even span of `spans` and hides it for each odd one, in ms, then
	 *  goes back to its usual look; nothing under reduced motion. */
	pulse(spans: readonly number[]): void;
	/** Repaints at the next frame, sharing the paint a key already gets there. */
	repaintAtFrame(): void;
}

export interface DrawnCaretDeps {
	getRoot(): HTMLElement | null;
	caretMode(): CaretMode;
	isReading(): boolean;
	/** Read inside the drawn caret's own effect, so a range, a gap caret or a widget selected
	 *  whole repaints it. */
	selection: Pick<SelectionState, 'ownsRange' | 'wholeUnitPath' | 'gapCaret' | 'widget'>;
	/** The editor's one size observer; its callback only asks for a paint. */
	watchSize(el: Element, onResize: () => void): () => void;
	/** A composition hides the bar while it runs, however it ends. */
	composition: Pick<CompositionTracker, 'subscribe' | 'live'>;
	/** The primary pointer, read live (`selection/pointer-gesture.ts :: finePointer`); null with no
	 *  media queries. */
	finePointer: { readonly current: boolean } | null;
}

/** The media the drawn caret answers to, each read live. */
export interface CaretMedia {
	finePointer: { readonly current: boolean };
	forcedColors: { readonly current: boolean };
}

/** Whether this editor draws its text caret, read at each paint: the `caret` prop, and for `auto`
 *  the primary pointer. */
export function drawsCaret(mode: CaretMode, media: CaretMedia | null): boolean {
	if (mode !== 'auto') return mode === 'drawn';
	return media?.finePointer.current ?? false;
}

/** The media the caret answers to around the pointer it is handed, or null where the page has no
 *  media queries to ask (no DOM, jsdom). */
export function caretMedia(finePointer: { readonly current: boolean } | null): CaretMedia | null {
	if (!finePointer || typeof matchMedia !== 'function') return null;
	return { finePointer, forcedColors: new MediaQuery('(forced-colors: active)') };
}

/** Builds the drawn caret during the editor's init, where its effects are owned. */
export function createDrawnCaret(deps: DrawnCaretDeps): EditorDrawnCaret {
	const sources = new Map<HTMLElement, CaretSource>();
	const media = caretMedia(deps.finePointer);
	let bar: HTMLElement | null = null;
	let drawnFor: HTMLElement | null = null;
	let painted: PaintedCaret | null = null;
	let drawnAt = '';
	let drawnPosition = '';
	let drawnIn: Element | null = null;
	let drawnState = '';
	let drawnMarks = '';
	let drawnColor = '';
	let drawnDpr = 0;
	let blink: 'a' | 'b' = 'a';
	const widgetEdge = createWidgetEdgeHolder(request);
	let requested = false;
	let frame = 0;
	let watched: { el: Element; stop: () => void } | null = null;
	// The editable a held press sits in, and whether its click will move the caret from where the
	// press put it; the click, a key or a blur ends it.
	let press: { el: HTMLElement; moves: boolean } | null = null;

	function request(): void {
		if (requested) return;
		requested = true;
		markCaretRequest();
		void rendered().then(paintRequested);
	}

	function paintRequested(): void {
		requested = false;
		paint();
		markCaretPaint();
	}

	// A move the browser made reaches the page in a later task, so its paint waits for the frame.
	function armFrame(): void {
		if (frame === 0) frame = requestAnimationFrame(paintAtFrame);
	}

	// A key the editor took writes its own caret, which asks for its paint.
	function onKeyDown(e: KeyboardEvent): void {
		endPress();
		if (!e.defaultPrevented) armFrame();
	}

	// Read at the pointer-down, not at the selection change after it, which can land after a frame
	// has already painted the press's spot. Only a primary press ends in a click.
	function onPointerDown(e: PointerEvent): void {
		press = null;
		const el = e.button === 0 ? editableAt(e.target) : null;
		const at = el && caretPositionInElement(el, e.clientX, e.clientY);
		if (el && at && el.contains(at.node)) press = { el, moves: clickMovesCaret(el, at) };
		armFrame();
	}

	function editableAt(target: EventTarget | null): HTMLElement | null {
		for (let n = target instanceof Element ? target : null; n; n = n.parentElement) {
			if (n instanceof HTMLElement && sources.has(n)) return n;
		}
		return null;
	}

	// Where the browser really put the caret decides, and a caret that later moves into text on its
	// own (a press whose click landed outside the editor) shows again.
	function notePressCaret(): void {
		if (!press) return;
		const live = readNativeSelection();
		if (!live?.collapsed) return;
		const { startContainer: node, startOffset: offset } = live.range;
		if (press.el.contains(node)) press.moves = clickMovesCaret(press.el, { node, offset });
	}

	function endPress(): void {
		if (press === null) return;
		press = null;
		armFrame();
	}

	function paintAtFrame(): void {
		frame = 0;
		paint(true);
	}

	function paint(atFrame = false): void {
		const root = deps.getRoot();
		if (!root) return;
		countCaretPaint();
		const read = readCaret(root);
		const target = drawnCaretTarget(read.reads);
		// Read before the paint writes anything that would dirty style, and only for a bar that shows.
		const color =
			'rect' in target && read.source
				? getComputedStyle(caretHolder(read.range, read.source.el)).color
				: '';
		draw(target, read, color, atFrame);
		assertInvariant('one-caret-showing', () =>
			checkOneCaretShowing(root, DRAWN_ATTR, target, read.source?.el ?? null)
		);
	}

	function readCaret(root: HTMLElement): CaretRead {
		const active = document.activeElement;
		const source = active instanceof HTMLElement ? (sources.get(active) ?? null) : null;
		const range = readNativeSelection()?.range ?? null;
		// A widget edge holds even where the browser dropped its range.
		const owned = source && (!range || source.el.contains(range.startContainer)) ? source : null;
		const draws = drawsCaret(deps.caretMode(), media);
		const drawable = owned?.drawable() ?? false;
		const gapHost = owned?.gapHost ?? null;
		const edge = owned && !gapHost ? (readWidgetEdge(owned) ?? frameEdge(owned.el, range)) : null;
		const atText = owned && range?.collapsed && drawable && !edge && !gapHost;
		// The browser can't draw a chip's outside stop, so a chip edge is measured whatever the prop.
		const measured =
			atText && (draws || codeChipEdge(range, owned.el)) ? measureCaret(owned.el, range) : null;
		const host = gapHost ?? measured?.host ?? (edge && owned ? caretHost(owned.el) : null);
		// The side of a chip's border is what the next letter does, so the look says which.
		const chipLook = measured?.chipEdge && range ? owned?.look?.(range) : null;
		const chip =
			measured?.chipEdge && chipLook
				? chipStopBox(measured.chipEdge, chipLook.boxed ? 'inside' : 'outside')
				: null;
		const { selection } = deps;
		return {
			source: owned,
			range,
			host,
			reads: {
				draws,
				forcedColors: media?.forcedColors.current ?? false,
				reading: deps.isReading(),
				windowFocused: document.hasFocus(),
				focused: active !== null && root.contains(active),
				pressed: !!press?.moves && press.el === owned?.el,
				store: {
					ownsRange: selection.ownsRange,
					wholeBlock: selection.wholeUnitPath !== null,
					gapCaret: selection.gapCaret !== null,
					widget: selection.widget !== null
				},
				collapsed: !range || range.collapsed,
				source: owned ? { drawable } : null,
				gap: gapHost !== null,
				widgetEdge: edge,
				besideWidget: measured?.besideWidget ?? false,
				atSoftWrap: measured?.atSoftWrap ?? false,
				clipped: measured?.clipped ?? false,
				atCodeChipEdge: !!measured?.chipEdge,
				chip,
				caret: measured?.caret ?? null,
				host: measured?.hostBox ?? (host ? hostBox(host) : null),
				devicePixelRatio: window.devicePixelRatio || 1
			}
		};
	}

	function readWidgetEdge(source: CaretSource): DrawnCaretReads['widgetEdge'] {
		const owner = source.widgetEdgeOwner;
		const offset = owner ? widgetEdge.heldFor(owner) : null;
		return offset === null ? null : widgetEdgeAt(source.el, offset);
	}

	// Beside a picture the browser paints its caret the line box tall, so the bar draws there on
	// every route that put the caret down.
	function frameEdge(el: HTMLElement, range: Range | null): DrawnCaretReads['widgetEdge'] {
		if (!range?.collapsed) return null;
		const beside = frameBeside(el, { node: range.startContainer, offset: range.startOffset });
		return beside && widgetEdgeBox(beside.frame, beside.side, el);
	}

	function draw(target: DrawnCaretTarget, read: CaretRead, color: string, atFrame: boolean): void {
		markDrawnFor(hidesBrowserCaret(target) ? (read.source?.el ?? null) : null);
		const rect = 'rect' in target ? target.rect : null;
		if ((!rect && target.state !== 'gap') || !read.host) {
			if (bar) markState(bar, target.state);
			if (bar) bar.hidden = true;
			painted = null;
			drawnAt = '';
			return;
		}
		const el = (bar ??= createBar());
		if (el.parentElement !== read.host) read.host.appendChild(el);
		// Only a caret in text has a look: beside a widget, across a gap or hidden, the bar is plain.
		const inText = target.state === 'text' || target.state === 'chip';
		const look = inText && read.range ? read.source?.look?.(read.range) : null;
		const marks = look?.marks.join(' ') ?? '';
		// The gap bar's ends are CSS, across its whole element. The stylesheet owns `transform`.
		const translate = rect
			? `${rect.x}px ${rect.y}px`
			: target.state === 'gap'
				? `0px ${target.y}px`
				: '';
		const height = rect ? `${rect.height}px` : '';
		const width = rect && 'width' in rect ? `${rect.width}px` : '';
		const position = `${target.state} ${translate} ${height} ${width}`;
		const at = `${position} ${marks}`;
		if (at !== drawnAt || el.parentElement !== drawnIn) {
			// An editor-made move is painted by its own request; one the frame finds is the browser's.
			// A new look alone isn't a move.
			const moved = position !== drawnPosition || el.parentElement !== drawnIn;
			if (atFrame && drawnAt && moved) recordCaretFrameMove();
			el.style.translate = translate;
			el.style.height = height;
			el.style.width = width;
			if (marks !== drawnMarks) {
				if (marks) el.setAttribute('data-caret-marks', marks);
				else el.removeAttribute('data-caret-marks');
				drawnMarks = marks;
			}
			// Two identical keyframe names: switching restarts the blink, so a moved caret or a new
			// look shows solid.
			blink = blink === 'a' ? 'b' : 'a';
			el.setAttribute('data-blink', blink);
			drawnAt = at;
			drawnPosition = position;
			drawnIn = el.parentElement;
		}
		paintPixels(el, color, read.reads.devicePixelRatio);
		markState(el, target.state);
		el.hidden = false;
		painted =
			target.state === 'text' && read.source && read.range
				? {
						node: read.range.startContainer,
						offset: read.range.startOffset,
						rect: target.rect,
						surface: read.source.el,
						surfaceSize: sizeOf(read.source.el)
					}
				: null;
		if (read.source) watchSurface(read.source.el);
	}

	// The browser's caret takes the color of the element holding it, and the stylesheet rounds the
	// bar's lengths in the device pixels the ratio gives.
	function paintPixels(el: HTMLElement, color: string, dpr: number): void {
		if (color !== drawnColor) {
			el.style.color = color;
			drawnColor = color;
		}
		if (dpr !== drawnDpr) {
			el.style.setProperty('--md-device-pixel-ratio', String(dpr));
			drawnDpr = dpr;
		}
	}

	function markState(el: HTMLElement, state: string): void {
		if (state === drawnState) return;
		el.setAttribute('data-caret-state', state);
		drawnState = state;
	}

	function markDrawnFor(el: HTMLElement | null): void {
		if (drawnFor === el) return;
		drawnFor?.removeAttribute(DRAWN_ATTR);
		el?.setAttribute(DRAWN_ATTR, '');
		drawnFor = el;
	}

	// A resize under a caret that did not move (a taller font, a width change) repaints it.
	function watchSurface(el: HTMLElement): void {
		if (watched?.el === el) return;
		watched?.stop();
		watched = { el, stop: deps.watchSize(el, request) };
	}

	// At a selection change the painted bar must still sit on its caret, unless the caret moved.
	function onSelectionChange(): void {
		releaseEdgeLeftBehind();
		notePressCaret();
		assertInvariant('drawn-caret-agrees', () => {
			const root = deps.getRoot();
			if (!root || !painted || requested || frame !== 0) return null;
			const read = readCaret(root);
			const now = drawnCaretTarget(read.reads);
			return checkDrawnCaretAgrees(painted, {
				node: read.range?.startContainer ?? null,
				offset: read.range?.startOffset ?? -1,
				rect: now.state === 'text' ? now.rect : null,
				surfaceSize: sizeOf(painted.surface)
			});
		});
		armFrame();
	}

	// A held edge belongs to the editable it was held in; a live selection anywhere else ends it,
	// while no range at all keeps it, since the browser drops a caret beside a picture.
	function releaseEdgeLeftBehind(): void {
		const owner = widgetEdge.owner();
		if (!owner) return;
		const at = readNativeSelection()?.anchor.node;
		if (!at) return;
		for (const source of sources.values()) {
			if (source.widgetEdgeOwner !== owner) continue;
			if (!source.el.contains(at)) widgetEdge.arm(owner, null);
			return;
		}
	}

	// A scroller between the caret's editable and its host (a wide table, a code block) moves the
	// caret, drawn or clipped; the page's own scroll moves the block and the bar together.
	function onScroll(e: Event): void {
		const active = document.activeElement;
		const scroller = e.target;
		if (!(active instanceof HTMLElement) || !(scroller instanceof Node)) return;
		const between = scroller.contains(active) && caretHost(active)?.contains(scroller);
		if (between && sources.has(active)) request();
	}

	function install(root: HTMLElement): () => void {
		const listening = new AbortController();
		const on = { signal: listening.signal };
		root.addEventListener('focusin', request, on);
		root.addEventListener('focusout', request, on);
		root.addEventListener('keydown', onKeyDown, on);
		root.addEventListener('pointerdown', onPointerDown, on);
		root.addEventListener('pointerup', armFrame, on);
		root.addEventListener('pointercancel', endPress, on);
		// Capture, since a click handler may stop the click; the frame paint still runs after every
		// handler has moved the caret.
		root.addEventListener('click', endPress, { capture: true, ...on });
		root.addEventListener(
			'focusout',
			(e) => {
				if (e.target === press?.el) endPress();
			},
			on
		);
		root.addEventListener('scroll', onScroll, { capture: true, passive: true, ...on });
		window.addEventListener('blur', request, on);
		window.addEventListener('blur', endPress, on);
		window.addEventListener('focus', armFrame, on);
		document.addEventListener('selectionchange', onSelectionChange, on);
		const unsubscribe = deps.composition.subscribe(() =>
			deps.composition.live() ? request() : armFrame()
		);
		return () => {
			unsubscribe();
			listening.abort();
			cancelAnimationFrame(frame);
			frame = 0;
			press = null;
			watched?.stop();
			watched = null;
			markDrawnFor(null);
			bar?.remove();
			bar = null;
			painted = null;
			drawnAt = '';
			drawnPosition = '';
			drawnIn = null;
			drawnState = '';
			drawnMarks = '';
			drawnColor = '';
			drawnDpr = 0;
		};
	}

	$effect(() => {
		const root = deps.getRoot();
		if (!root) return;
		return untrack(() => install(root));
	});

	// What the paint reads from reactive state, so a change there repaints.
	$effect(() => {
		const { selection } = deps;
		void [selection.ownsRange, selection.wholeUnitPath, selection.gapCaret, selection.widget];
		void [deps.caretMode(), deps.isReading(), media?.finePointer.current];
		void media?.forcedColors.current;
		untrack(request);
	});

	return {
		request,
		register(source) {
			// No paint: the caret reaches a new editable through a caret write or `focusin`, each of
			// which asks for one.
			sources.set(source.el, source);
			return () => {
				if (sources.get(source.el) === source) sources.delete(source.el);
				if (source.widgetEdgeOwner) widgetEdge.release(source.widgetEdgeOwner);
			};
		},
		armWidgetEdge: widgetEdge.arm,
		widgetEdgeFor: widgetEdge.heldFor,
		repaintAtFrame: armFrame,
		pulse(spans) {
			const total = spans.reduce((sum, span) => sum + span, 0);
			if (!bar || bar.hidden || total <= 0 || typeof bar.animate !== 'function') return;
			if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
			let at = 0;
			const frames: Keyframe[] = spans.map((span, i) => {
				const frame = { opacity: i % 2 === 0 ? 1 : 0, offset: at / total, easing: 'step-end' };
				at += span;
				return frame;
			});
			bar.animate([...frames, { opacity: 1, offset: 1 }], { duration: total });
		}
	};
}

/** The one widget edge an editor holds, keyed by its owner; `onChange` hears every `arm` that
 *  changes it, and `release` changes it silently. */
export function createWidgetEdgeHolder(onChange: () => void) {
	let held: { owner: object; offset: number } | null = null;
	return {
		arm(owner: object, offset: number | null): void {
			const holds = held?.owner === owner;
			if (offset === null ? !holds : holds && held?.offset === offset) return;
			held = offset === null ? null : { owner, offset };
			onChange();
		},
		heldFor(owner: object): number | null {
			return held?.owner === owner ? held.offset : null;
		},
		owner(): object | null {
			return held?.owner ?? null;
		},
		/** For a torn-down owner, whose edge nothing will draw again. */
		release(owner: object): void {
			if (held?.owner === owner) held = null;
		}
	};
}

// ── Internal ────────────────────────────────────────────────────────────────

/** On the editable the bar draws for, hiding the browser's caret there and only there. An
 *  attribute, not a class: Svelte rewrites an editable's whole class list when its kind changes. */
const DRAWN_ATTR = 'data-caret-drawn';

interface CaretRead {
	source: CaretSource | null;
	range: Range | null;
	host: HTMLElement | null;
	reads: DrawnCaretReads;
}

interface PaintedCaret {
	node: Node;
	offset: number;
	rect: DrawnCaretRect;
	surface: HTMLElement;
	surfaceSize: string;
}

function createBar(): HTMLElement {
	const el = document.createElement('div');
	el.className = 'md-drawn-caret';
	el.setAttribute('aria-hidden', 'true');
	return el;
}

// The element the browser's caret would take its color from: the one holding the caret, or the
// editable itself where the caret sits beside a widget with no range of its own.
function caretHolder(range: Range | null, surface: HTMLElement): Element {
	const node = range?.startContainer;
	if (!node || !surface.contains(node)) return surface;
	return node instanceof Element ? node : (node.parentElement ?? surface);
}

function sizeOf(el: HTMLElement): string {
	return `${el.offsetWidth}x${el.offsetHeight}`;
}
