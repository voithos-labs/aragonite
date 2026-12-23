/**
 * The editor root's document and window listeners, each installed by one call that returns its
 * teardown. `onRoot` and `removeAll` keep every add paired with its remove.
 */

import { rendered } from '../../rendered';
import { isModifiedClick, type PressTracker } from '../../activation-click';
import { findSurfacePathForElement } from '../../selection/path-lookup';
import { readNativeSelection } from '../../browser/selection-read';
import { writeWidgetCaret } from '../../selection/widget-caret';
import { blockContentElAt } from '../../caret/block-el-lookup';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkWidgetKeepsCaret } from '../../invariants/widget-keeps-caret';
import { checkRangeCaretInFocus } from '../../invariants/range-caret-in-focus';
import type { HeldRangeInput } from '../../selection/native-bridge';
import type { SelectionState } from '../../selection/selection-state.svelte';
import type { CaretWriter } from '../../browser/caret-writer';
import type { CompositionTracker } from '../../browser/composition';
import { TEXT_SURFACE_SELECTOR } from '../../caret/block-content-selector';
import { BARE_MODIFIER_KEYS } from '../../schema/keybindings';

// ── Listener plumbing ───────────────────────────────────────────────

// Typed off `Event`, not the per-target event maps: those names are type-only,
// and `target` ranges over every EventTarget the root effects listen on.
export function onRoot<E extends Event>(
	target: EventTarget,
	type: string,
	handler: (event: E) => void,
	options?: { capture?: boolean; passive?: boolean }
): () => void {
	const listener = handler as (event: Event) => void;
	target.addEventListener(type, listener, options);
	// Removal matches on capture alone: `passive` is an add-time hint the remove
	// signature rejects.
	return () => target.removeEventListener(type, listener, options?.capture);
}

export function removeAll(...removers: (() => void)[]): () => void {
	return () => removers.forEach((remove) => remove());
}

// ── Install bundles ─────────────────────────────────────────────────

/** Ctrl/Cmd+click follows a link in every mode, so CSS shows the pointer off `data-mod-active`;
 *  reset on blur and visibility loss, so a key released while unfocused cannot stick it. */
export function installModActiveTracker(root: HTMLElement): () => void {
	// Track the last reflected state so ordinary typing never touches the DOM,
	// keeping the attribute write off the keystroke hot path (perf:check).
	let active = false;
	const apply = (next: boolean) => {
		if (next === active) return;
		active = next;
		if (next) root.setAttribute('data-mod-active', '');
		else root.removeAttribute('data-mod-active');
	};
	// The held keys are what the next click would carry.
	const onKey = (e: KeyboardEvent) => apply(isModifiedClick(e));
	const reset = () => apply(false);
	const onVisibility = () => {
		if (document.visibilityState === 'hidden') apply(false);
	};
	return removeAll(
		onRoot(document, 'keydown', onKey),
		onRoot(document, 'keyup', onKey),
		onRoot(window, 'blur', reset),
		onRoot(document, 'visibilitychange', onVisibility)
	);
}

/** Records every primary press in `root`, in the capture phase so a block that cancels its press
 *  still reports it. */
export function installPressTracker(root: HTMLElement, presses: PressTracker): () => void {
	return onRoot<PointerEvent>(
		root,
		'pointerdown',
		(e) => {
			if (e.button === 0) presses.press(e);
		},
		{ capture: true }
	);
}

/** The user's input in `root` ends the open undo step, so typing while a plugin's commit waits
 *  gets its own entry; window capture ends it before the root's handlers open the next. */
export function installUndoStepEnd(root: HTMLElement, endStep: () => void): () => void {
	const win = root.ownerDocument.defaultView;
	if (!win) return () => {};
	const handler = (e: Event) => {
		if (!(e.target instanceof Node) || !root.contains(e.target)) return;
		// A held Shift or Ctrl is not input yet; the key it modifies is.
		if (e instanceof KeyboardEvent && BARE_MODIFIER_KEYS.includes(e.key)) return;
		endStep();
	};
	const removers = ['keydown', 'beforeinput', 'paste', 'cut', 'drop'].map((type) =>
		onRoot(win, type, handler, { capture: true })
	);
	return () => removers.forEach((remove) => remove());
}

/** A block stays held in place until the user's next gesture on the scroll container; not
 *  `scroll`, which a programmatic correction fires too. */
export function installRevealAnchorRelease(
	port: EventTarget,
	release: (gesture: Event) => void
): () => void {
	return removeAll(
		onRoot(port, 'keydown', release),
		onRoot(port, 'pointerdown', release),
		onRoot(port, 'wheel', release, { passive: true })
	);
}

export interface SelectionChangeBridgeDeps {
	/** The element the installing effect captured, not a live binding. */
	root: HTMLElement;
	/** A live check, never captured: the host's header can mount after install. */
	isHostChrome(node: Node | null): boolean;
	/** Announces this editor's current selection, and does nothing when it is the one
	 *  subscribers were already told about. */
	announceIfMoved(): void;
	/** A key arrived, so a selection read now reads the caret again rather than the last report. */
	keyArrived(): void;
	/** Read for an inline widget selected whole, which owns the keys while it is, and for a range. */
	selection: Pick<SelectionState, 'widget' | 'widgetCaret' | 'ownsRange'>;
	heldRangeInput: Pick<HeldRangeInput, 'el'>;
	/** Reading mode holds no caret, a selected widget's included. */
	isReading(): boolean;
	caretWriter: CaretWriter;
	/** A caret moved mid-composition ends the IME's run. */
	composition: Pick<CompositionTracker, 'live'>;
}

/** Announces caret motion the editor did not make, after moving a caret the browser left off its
 *  spot onto it, and puts back the caret a widget selected whole keeps at its edge. */
export function installSelectionChangeBridge(deps: SelectionChangeBridgeDeps): () => void {
	const blockElAt = (path: number[]) => blockContentElAt(deps.root, path);
	const keepWidgetCaret = () => {
		if (!deps.caretWriter.holdsWrittenCaret()) {
			writeWidgetCaret(deps.selection, deps.caretWriter, blockElAt);
		}
		assertInvariant('widget-keeps-caret', () => {
			const at = deps.selection.widgetCaret();
			const el = at && blockElAt(at.path);
			return checkWidgetKeepsCaret(el ?? null, deps.isReading());
		});
	};
	const handler = () => {
		deps.caretWriter.checkDecidedMotion();
		const live = readNativeSelection();
		const held = deps.selection.widget !== null;
		// A long press, or a rebuild of the widget's element, drops the selection outright.
		if (!live && held) keepWidgetCaret();
		if (!live) return;
		const anchorNode = live.anchor.node;
		if (!deps.root.contains(anchorNode)) return;
		// A selection in the host's header is not a document selection: announcing there
		// reports this editor's own unchanged selection on every header caret move.
		if (deps.isHostChrome(anchorNode)) return;
		assertInvariant('range-caret-in-focus', () =>
			checkRangeCaretInFocus(
				deps.root,
				deps.heldRangeInput.el(),
				deps.selection.ownsRange,
				deps.isReading()
			)
		);
		// The paragraph keeps focus while its widget is selected, and the browser puts a caret at
		// its start on any mouse input. A drag's range and a caret in a popover field stay.
		if (live.collapsed && held && inBlockSurface(anchorNode)) {
			keepWidgetCaret();
			return;
		}
		// Focus can sit on the editor root or a hidden editing host, which hold no text to move along.
		const surface = document.activeElement;
		if (
			!deps.composition.live() &&
			surface instanceof HTMLElement &&
			surface.matches(TEXT_SURFACE_SELECTOR) &&
			surface.contains(anchorNode)
		) {
			deps.caretWriter.canonicalizeCaret(surface);
		}
		deps.announceIfMoved();
	};
	return removeAll(
		onRoot(document, 'selectionchange', handler),
		// The browser reports a click's caret on a later task, which a byte typed straight after
		// beats. On `document` so the block's own click handling refines the caret first.
		onRoot(document, 'click', handler),
		// Ahead of any host's listener: a key outruns the browser's report of the last key's caret.
		onRoot(document, 'keydown', () => deps.keyArrived(), { capture: true }),
		// A press moves the caret itself, which no caret key's record is about.
		onRoot(document, 'pointerdown', () => deps.caretWriter.forgetDecidedMotion())
	);
}

function inBlockSurface(node: Node): boolean {
	const el = node instanceof Element ? node : node.parentElement;
	return findSurfacePathForElement(el) !== null;
}

/** Announces focus coming into the root and leaving it, a leave also as a selection change; decided
 *  after the flush, since a structural commit refocuses its block a render later. */
export function installEditorFocusAnnouncer(deps: {
	root: HTMLElement;
	announce: () => void;
	focus: (focused: boolean) => void;
}): () => void {
	let pending = false;
	let focused = false;
	const arrived = () => {
		if (focused) return;
		focused = true;
		deps.focus(true);
	};
	const departed = (event: FocusEvent) => {
		const to = event.relatedTarget;
		if ((to instanceof Node && deps.root.contains(to)) || pending) return;
		pending = true;
		void rendered().then(() => {
			pending = false;
			const active = document.activeElement;
			if (active instanceof Node && deps.root.contains(active)) return;
			deps.announce();
			if (!focused) return;
			focused = false;
			deps.focus(false);
		});
	};
	return removeAll(onRoot(deps.root, 'focusin', arrived), onRoot(deps.root, 'focusout', departed));
}
