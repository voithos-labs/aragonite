/**
 * What every contenteditable block and the `editable-leaf` factory share: cross-block wiring, the
 * shared keydown context, the BlockComponent caret methods, the element's attributes and its
 * empty-block hint, the one write to the block's own text, input, composition and clipboard
 * handling. Each block supplies a SurfaceBackend for its offsets; live state comes as functions.
 */

import type { ContainerChords } from '../../../editor-actions/container-chords';
import { tick } from 'svelte';
import { createAttachmentKey } from 'svelte/attachments';
import type {
	BlockEditActions,
	ContentWrite,
	FocusActions,
	HistoryActions
} from '../../../action-contracts';
import type { CaretLanding } from '../../../selection/caret-landing';
import {
	CURSOR_EXACT_START,
	CURSOR_START,
	type StickyColumnDirection
} from '../../../block-component';
import type { UserScrollport } from '../../../windowing/scroll-ancestors';
import type { ClipboardWrite } from '../../../browser/clipboard';
import { blockRangeClipboard } from '../../../selection/range-clipboard';
import type { DocumentGetter } from '../../../editor-keys';
import type { BlockElLookup } from '../../../caret/block-el-lookup';
import { emitCommandError, type EditorEvents } from '../../../editor-events';
import type { InlineMenuCombobox } from '../../../inline-menu/inline-menu-state.svelte';
import type { NodeView } from '../../../core/node-views';
import { blockAccessibleName, readingRole } from '../../../a11y-strings';
import type { ReadingFocus } from '../../editor-root/reading-focus.svelte';
import type { ScrollOwner } from '../../../windowing/scroll-owner';
import {
	dispatchKeyCommand,
	type CommandDispatchContext,
	type KindCommandTarget
} from '../../../schema/block-commands';
import { eventToChord } from '../../../schema/keybindings';
import type { PluginActivation } from '../../../schema/plugin-activation';
import type { UndoController } from '../../../editor-actions/deps';
import type { PasteCommitCoordinator } from '../../../tree-operations/paste/paste-deps';
import type { CaretMemory } from '../../../caret/caret-memory';
import type { SelectionState } from '../../../selection/selection-state.svelte';
import type { HeldRangeInput } from '../../../selection/native-bridge';
import { placeCaret, selectInBlock } from '../../../selection/place-caret';
import { deleteSnapshot } from '../../../selection/primitives';
import { asEditorX, asRawOffset, type RawOffset } from '../../../core/coordinate-spaces';
import { anchoredEnds, type SurfaceBackend } from './surface-backend';
import type { EditorDrawnCaret } from '../../../caret/drawn-caret.svelte';
import type { HeldInsertion } from '../../../caret/next-insertion';
import type { TypedPlacement } from '../text/edge-seat';
import { caretLook, type NextByte } from '../../../caret/caret-look';
import type { InlineNode } from '../../../core/nodes';
import { recordCaretLook } from '../../../perf/instruments';
import { createNextByte } from '../text/next-byte';
import type { BlockPendingBreak } from '../../../caret/pending-break.svelte';
import type { HeldSpaceView } from '../../../caret/held-space';
import type { BlockPendingMarks } from '../../../caret/pending-marks';
import { columnLanding } from '../../../caret/sticky-measure';
import { measurePartialRectsInContentEditable } from '../../overlays/rects';
import {
	documentLineEnding,
	trailingLineEnding,
	trimTrailingLineEnding,
	type LineEnding
} from '../../../core/lines';
import { keepLineEndingPairs, lineEndingPairBeside } from '../../../core/line-ending-pairs';
import { getContentRange } from '../../../core/inline';
import { droppedOpenLines } from '../../../tree-operations/content-write';
import type { KindCue } from '../../kind-cue.svelte';
import type { BlockAutoPairs } from '../text/auto-pair-record';
import { createSurfaceWrite, type TextWrite } from './surface-write';
import {
	createCrossBlockHandlers,
	type CrossBlockHandlers
} from '../../../selection/cross-block/dispatch';
import {
	createClipboardHandlers,
	type BlockClipboard,
	type ClipboardCaretIO,
	type ClipboardHandlers
} from './surface-clipboard';
import { collapsedCaretIn, shownSelectionText } from '../../../browser/selection-read';
import {
	arrivalRawStart,
	rawOffsetAt,
	visibleWalkText,
	walkOffsetOfRaw,
	type RawRange
} from '../../../browser/offsets';
import { revealsNoMarkers } from '../../../browser/painted';
import type { CaretClamp, CaretWriter } from '../../../browser/caret-writer';
import type { InputRead } from '../../../browser/block-text';
import { caretReachableBounds, type SharedKeydownContext } from '../../../selection/shared-keydown';
import { motionTarget, type CaretUnitSource } from '../../../caret/caret-motion';
import { characterExtent } from '../../../caret/delete-extent';
import type { RangeEndUnit } from '../../../block-component';
import {
	isInteractionTraceEnabled,
	traceCompositionEnd,
	traceCompositionStart,
	traceKeydownVerdict
} from '../../../debug/interaction-trace';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkRepaintReadsTree } from '../../../invariants/repaint-reads-tree';
import { checkCompositionEndPaired } from '../../../invariants/inline-transitions';
import { checkDeleteDecided } from '../../../invariants/collapsed-delete';
import { checkTypedInsertAtCaret } from '../../../invariants/typed-insert-at-caret';
import { checkTypedWriteOutsideRange } from '../../../invariants/typed-write-outside-range';
import type { DeleteAnswer, DeleteContext, DeleteVerdict } from '../../../caret/delete-extent';
import {
	noteTyped,
	readInput,
	targetRange,
	typedTail,
	type DeleteDirection,
	type DeleteIntent,
	type InputIntent
} from '../../../browser/input';
import {
	decideCollapsedDelete,
	decideDeleteChord,
	type CollapsedDeleteReads
} from './collapsed-delete';
import {
	decideTypedInsert,
	decideTypedKey,
	type TypedInsertReads,
	type TypedInsertWrites,
	type TypedVerdict
} from './typed-insert';
import type { Reading } from '../../../schema/reading';
import type { DocumentBytes } from '../../../selection/range-bytes';
import { createPlaceholderHint, type PlaceholderPolicy } from '../placeholder-hint.svelte';
import type { CompositionSeat } from '../text/composition-seat';
import {
	imeOwnsInput,
	neverACommand,
	type CompositionOwner,
	type CompositionTracker
} from '../../../browser/composition';

const TAIL_MARK = 304236941;
const MARK_SPANS = [100, 100, 300, 300, 100, 100, 300, 100, 100, 300, 100, 100, 300];

// ── Keydown verdict ─────────────────────────────────────────────────────────

/** Records one trace decision per keydown once the handler's awaits finish: the e2e harness's
 *  only sign that a gesture which must change nothing is done. Disabled, one boolean read. */
function withKeydownVerdict(
	handle: (e: KeyboardEvent) => Promise<void>
): (e: KeyboardEvent) => void {
	return (e) => {
		if (!isInteractionTraceEnabled()) {
			void handle(e);
			return;
		}
		void handle(e).then(() => traceKeydownVerdict(e.key, e.defaultPrevented));
	};
}

// ── Selection removal ───────────────────────────────────────────────────────

/** Typed so a block can only answer with its own write, and the command over the selection waits
 *  until that write has landed. */
export type SelectionRemoval =
	ContentWrite | Promise<ContentWrite> | false | typeof REMOVED_IN_PLACE;

/** The answer of a block whose removal splices shown text in place, with no write to wait on. */
export const REMOVED_IN_PLACE = Symbol('removed-in-place');

// ── Accessibility attributes ────────────────────────────────────────────────

/** What an editable block tells assistive tech: its name, the inline menu's list while one shows
 *  in it, and the empty block's hint, which `data-placeholder` also hands the stylesheet. Reading
 *  mode drops the field's role and name: a heading reads as a heading, any other block as text. */
export interface EditableSurfaceAttributes {
	role?: 'textbox' | 'combobox' | 'heading';
	'aria-label'?: string;
	'aria-level'?: number;
	'aria-expanded'?: 'true';
	'aria-controls'?: string;
	'aria-activedescendant'?: string;
	'aria-autocomplete'?: 'list';
	'aria-placeholder'?: string;
	'data-placeholder'?: string;
}

/** Applies `pending` only while `el` still holds focus, so a blur before the render drops it
 *  rather than pulling the selection back. The caller clears its pending field either way. */
export function consumePendingRestore<T>(
	el: HTMLElement | null,
	pending: T | null,
	apply: (value: T) => void
): boolean {
	if (pending === null) return false;
	const applied = document.activeElement === el;
	if (applied) apply(pending);
	return applied;
}

export interface EditableSurfaceDeps {
	getEl: () => HTMLElement | null;
	backend: SurfaceBackend;
	/** The raw range `focusAtColumn` searches, for a block whose first or last visual line takes
	 *  no caret (a code fence); the whole block when omitted. */
	columnWindow?: () => RawRange;
	/** What an offset handed to `focus` or `parkCaret` becomes before it lands. It receives the
	 *  `CURSOR_START`, `CURSOR_END` and `CURSOR_EXACT_START` values as they are. */
	clampLanding?: (offset: number) => number;
	/** True while an ephemeral edit (a painted leaf's source) owns the DOM: the block
	 *  commits on exit, so keyboard input and IME compositionend both skip the commit. */
	isInputSuppressed?: () => boolean;
	/** True while a widget in the block shows its source: typing there writes its bytes, and the
	 *  line completion a typed write runs (`$$` to a fence) stays off. */
	showsSource?: () => boolean;
	/** Where `focus` and `parkCaret` put a caret once clamped: a prose block opens the source of a
	 *  widget the offset falls strictly inside, a block with no inline widgets writes it. */
	landCaret: (offset: number, clamp: CaretClamp) => void;

	// ── Live block state (functions, never captured values) ───────────────────
	getNode: () => NodeView;
	/** The name its container gives it, ahead of the one its kind reads as. */
	getLabel?: () => string | undefined;
	getMyPath: () => number[];
	getIndex: () => number;
	/** Puts the caret at `at` once the next render lands, while the block still has focus. */
	requestCaret: (at: number, opts: { source: string }) => void;

	// ── Cross-block context ───────────────────────────────────────────────────
	selection: SelectionState;
	/** The editor's one writer of the native selection. */
	caretWriter: CaretWriter;
	/** The caret the editor draws, which this surface's element registers with while mounted. */
	drawnCaret: Pick<EditorDrawnCaret, 'register' | 'pulse'>;
	/** The composition in progress, which this surface's element hosts while the IME types in it. */
	composition: CompositionTracker;
	getDoc: DocumentGetter;
	getBlockElByPath: BlockElLookup;
	focusActions: FocusActions;
	/** Where a cross-block key's caret goes: a collapse, an extended end, a command's block. */
	caretLanding: Pick<CaretLanding, 'restore' | 'mount' | 'showSelectionEnd'>;
	rootFocus: Pick<FocusActions, 'moveFocus'>;
	getEditorRoot: () => HTMLElement | null;
	/** Where a range this block's keys leave parks focus when neither end holds text. */
	heldRangeInput: HeldRangeInput;
	/** What scrolls this editor (the root in self mode; the host's scroller or the window in
	 *  host mode), for the cross-block drag-select autoscroll. */
	getScrollHost: () => UserScrollport | null;
	getEditorLifetime: () => AbortSignal | null;
	caretMemory: CaretMemory;
	blockEdit: BlockEditActions;
	controller: UndoController;
	history: HistoryActions;
	/** How this editor reads its bytes, for the cross-block join rules, the join-paste reparse and
	 *  the reading-mode check. */
	reading: Reading;
	/** The document's bytes and their layout, made once per content version, which a copy reads. */
	bytes: DocumentBytes;
	/** The editor's command dispatch, which the keydown and cross-block handlers read. */
	commands: CommandDispatchContext;
	pasteCoordinator: PasteCommitCoordinator;
	/** The plugins this instance activated, forwarded to the paste-transform pipeline. */
	activePlugins: PluginActivation;
	/** This editor's events, for the clipboard's error reports. */
	events: EditorEvents;
	/** Names a new block kind a typed write made, in the modes that hide markers. */
	kindCue: KindCue;
	/** The `placeholder` prop as the editor hands it down, read live. */
	placeholder: () => PlaceholderPolicy | null;
	/** A prose block's view of the pair the auto-pair wrote; omitted where nothing pairs. */
	ownPairs?: BlockAutoPairs;
	/** The editor's reading-mode tab stop, which the element takes its tabindex from, and the caret
	 *  reading mode stands in for, which a Shift+click grows from. */
	readingFocus: Pick<ReadingFocus, 'hold' | 'focusCaret'>;
	/** What the editor shows, for an arrow in a block taller than that with no caret, and where a
	 *  page key steps to. */
	scrollOwner: Pick<ScrollOwner, 'port' | 'visibleBand' | 'showRect' | 'showPosition' | 'pathAt'>;
	containerChords: Pick<ContainerChords, 'take'>;

	// ── The per-block reads `SharedKeydownContext` needs ──────────────────────
	/** The selection's focus endpoint as a raw offset; each block converts its own DOM read. */
	getFocusOffset: () => RawOffset | null;
	getTextLen: () => number;
	/** A surface that hides inline markers crosses each hidden edge in a press of its own
	 *  (`text/edge-step.ts`); absent where no inline construct renders. */
	stepEdge?: SharedKeydownContext['stepEdge'];
	/** The inline spans a horizontal arrow crosses whole (widgets, replace decorations), read at
	 *  the key; absent where no inline widget renders. A CRLF pair is the surface's own. */
	inlineUnits?: () => CaretUnitSource;

	// ── Input handling (per block) ────────────────────────────────────────────
	/** Read the element back as the block's displayed text, with `caret`, counted in the bytes the
	 *  element shows, moved onto it: a read that drops bytes moves the caret with them. */
	readBack: (caret: number) => InputRead;
	/** Rebuild the element from the block's bytes, for an input the tree took back after the
	 *  browser had already drawn it. */
	repaint: () => void;
	/** The selection a composition opened over, captured at its start, which the run it commits
	 *  replaces; omitted where a commit writes the text as read. */
	compositionSeat?: CompositionSeat;
	/** Where an insertion at a hidden edge lands and how a pending mark wraps it, for every route's
	 *  write (`next-insertion.ts`); omitted where the block draws every marker. */
	placement?: TypedPlacement;
	/** The block's inline tree, for a block whose text takes inline formats: the drawn caret shows
	 *  the ones the next letter would carry. */
	getInlines?: () => readonly InlineNode[];
	/** Runs before the shared input commit (the text block lets go of its widget edge here). */
	inputPrelude?: () => void;
	/** The key a click's widget edge in this editable is held under; absent where it holds none. */
	widgetEdgeOwner?: object;
	/** The block's own keydown handling, run after the surface records the pre-edit caret. */
	handleKeydown: (e: KeyboardEvent) => Promise<void>;
	/** Deletes `range` of the block's own text, leaving the caret at its start. */
	removeSelection?: (range: RawRange) => SelectionRemoval;
	/** An undo history the block keeps itself (a shown painted source), asked before the
	 *  editor's; true when it took the event. */
	localHistory?: (e: InputEvent) => boolean;
	/** The block's own beforeinput handling, run after the shared step, which it must not await. */
	handleBeforeInput?: (e: InputEvent) => void;
	/** Takes what a collapsed delete at raw `caret` aims at, through the block's own text. Omitted
	 *  where the browser's delete is read back. */
	deleteAtCaret?: (caret: number, intent: DeleteIntent) => DeleteAnswer;
	/** What that delete reads at `caret`, which a word or edge key lands by too
	 *  (`caret/caret-motion.ts`); omitted, or null, leaves those keys to the browser. */
	unitContext?: (caret: number) => DeleteContext | null;
	/** Takes or enters the widget or decoration a delete of any unit facing `direction` meets at raw
	 *  `caret`; true when it did. Omitted, like `deleteAtCaret`, where the block draws no widgets. */
	deleteBeside?: (caret: number, direction: DeleteDirection) => boolean;
	/** Writes a typed insert the browser's own could put away from the caret, beside a widget
	 *  (`typed-insert.ts`). Omitted where the block draws no widgets. */
	typedInsert?: TypedInsertWrites;
	/** Takes input for a widget selected whole in the block; false when none is. Omitted where
	 *  the block draws no widgets. */
	inputOverWidget?: (e: InputEvent) => boolean;
	/** What the block's keys run at, for a delete at its edge, which runs the plain key's binding. */
	commandTarget?: () => KindCommandTarget;
	/** The block's own handling of a delete the editor left to the browser (a range, a soft
	 *  keyboard's wider edit, one `deleteAtCaret` declined), run before the browser's would. */
	handleDeclinedDelete?: (e: InputEvent) => void;
}

export interface EditableSurface {
	/** Spread on the editable element: its accessibility attributes, the empty block's hint, the
	 *  attachment that hint reads focus through, and `registerSurface`. */
	attributes(combobox: InlineMenuCombobox | null): EditableSurfaceAttributes & {
		[attachment: symbol]: unknown;
	};
	/** Registers the element with the drawn caret and the reading-mode tab stop while it is
	 *  mounted; `attributes` carries it, and a surface that spreads none attaches it on its own. */
	registerSurface(el: HTMLElement): () => void;
	crossBlock: CrossBlockHandlers;
	sharedCtx: SharedKeydownContext;
	surface: EditableSurfaceMethods;
	caret: ClipboardCaretIO;
	/** True once this block's element has left the document. Svelte does not await a keydown
	 *  handler, so a container can unmount the block mid-await; each awaited step checks this. */
	isDetached(): boolean;
	/** Every edit the block makes to its own text: the input commit, and each key the block
	 *  writes for itself (`surface-write.ts`). */
	writeText(write: TextWrite): ContentWrite;
	/** The block's edit actions, its content writes keeping the open line a write leaves the caret on. */
	blockEdit: BlockEditActions;
	/** The ending a line typed into the block takes: its own, else the document's. */
	lineEnding(): LineEnding;
	/** The line Shift+Enter at the block's end opened, which this block's next insertion spends. */
	pendingBreak: BlockPendingBreak;
	/** Opens `lines` lines past the end of the block's text, as Shift+Enter there does; the offset
	 *  the open line's caret sits at. */
	openBreakAtEnd(lines: number): number;
	/** A space typed at a hidden closer here, which the next letter takes back inside. */
	heldSpace: HeldSpaceView;
	/** The marks a format chord at a collapsed caret here promised the block's next insertion. */
	pendingMarks: BlockPendingMarks;
	/** The formats a letter typed at raw offset `caret` would carry (`text/next-byte.ts`); plain
	 *  where the block has no `getInlines`. */
	nextByte(caret: number): NextByte;
	/** The block's copy, cut and paste handlers: the shared steps, given what only the block knows. */
	clipboard(block: BlockClipboard): ClipboardHandlers;
	/** What a copy of `range` of the block's own bytes writes. */
	copyRange(range: RawRange): ClipboardWrite | null;
	/** Wraps the block's `runCommand` (or a clipboard edit), so a command dispatched from
	 *  anywhere, a key or a toolbar, anchors undo on the caret it found. */
	command<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R;
	/** Removes the selection through `removeSelection`, then runs `run` at the caret it leaves: a
	 *  command target's `afterSelectionRemoved`, and how a line break typed as input replaces one. */
	afterSelectionRemoved(run: (removed: boolean) => boolean): boolean;
	/** Bound to the element's `keydown`. */
	onKeyDown: (e: KeyboardEvent) => void;
	/** Bound to the element's `beforeinput`: every input route fires it, keydown or not, so the
	 *  caret the undo entry restores is read here. */
	onBeforeInput: (e: InputEvent) => void;
	onInput: (e: Event) => void;
	/** The input commit for an edit the block spliced itself, which has no event to read. */
	commitInput: () => void;
	onCompositionStart: () => void;
	onCompositionEnd: (e?: CompositionEvent) => void;
	/** Whether this block's element hosts the composition in progress. */
	composing(): boolean;
	/** The caret before the edit in progress: what an edit a block commits itself anchors on. */
	getPreEditOffset(): number;
	/** A shown source whose edits reach the node only on blur, for the empty-block hint to judge;
	 *  `read` runs only while the `placeholder` prop is set, and null forgets it as the source folds. */
	noteShownSource(read: (() => string) | null): void;
	/** Name the pre-edit caret for an edit the block splices itself rather than the browser. */
	notePreEditOffset(offset: number): void;
}

/** The BlockComponent methods shared verbatim across every editable surface. */
export interface EditableSurfaceMethods {
	focus(offset: number): void;
	/** Required here, optional on `BlockComponent`: an editable surface is what the
	 *  cross-block extend paths leave a caret in, so all of them go through here. */
	parkCaret(offset: number): void;
	focusAtColumn(x: number, from: StickyColumnDirection): void;
	getCursorOffset(): number | null;
	getSelectedText(): string;
	setSelection(anchor: number, focus: number): void;
	measurePartialRects(startOffset: number, endOffset: number): DOMRect[];
	caretBounds(): { start: number; end: number };
	typeText(text: string, offset: number): Promise<boolean>;
	stopFrom(offset: number, unit: RangeEndUnit, direction: DeleteDirection): number | null;
}

const LINE_BREAK = /[\r\n]/;

export function createEditableSurface(deps: EditableSurfaceDeps): EditableSurface {
	const readText = () => deps.readBack(0).text;
	const crossBlock = createCrossBlockHandlers({
		getEl: () => deps.getEl(),
		getMyPath: deps.getMyPath,
		caretBounds,
		selection: deps.selection,
		caretWriter: deps.caretWriter,
		standInCaret: () => deps.readingFocus.focusCaret(),
		getDoc: deps.getDoc,
		getBlockElByPath: deps.getBlockElByPath,
		caretLanding: deps.caretLanding,
		rootFocus: deps.rootFocus,
		getEditorRoot: deps.getEditorRoot,
		heldRangeInput: deps.heldRangeInput,
		getScrollHost: deps.getScrollHost,
		scroll: deps.scrollOwner,
		getEditorLifetime: deps.getEditorLifetime,
		caretMemory: deps.caretMemory,
		blockEdit: deps.blockEdit,
		controller: deps.controller,
		reading: deps.reading,
		bytes: deps.bytes,
		commands: deps.commands,
		pasteCoordinator: deps.pasteCoordinator,
		activePlugins: deps.activePlugins,
		events: deps.events,
		kindCue: deps.kindCue
	});

	const caretUnits: CaretUnitSource = {
		beside: (offset, direction, extending) =>
			deps.inlineUnits?.().beside(offset, direction, extending) ??
			// Most blocks hold no `\r`, so the DOM read stays off their arrows.
			(deps.getNode().raw.includes('\r')
				? lineEndingPairBeside(readText(), offset, direction)
				: null),
		crossed: () => deps.inlineUnits?.().crossed()
	};

	const sharedCtx: SharedKeydownContext = {
		getEl: () => deps.getEl(),
		getBlockElByPath: deps.getBlockElByPath,
		caretBounds: () => caretBounds(),
		getCursorOffset: () => deps.backend.getRaw(),
		getFocusOffset: deps.getFocusOffset,
		getTextLen: deps.getTextLen,
		stepEdge: deps.stepEdge,
		caretUnits,
		unitContext: (caret) => deps.unitContext?.(caret) ?? null,
		arrivalStart: () => {
			const el = deps.getEl();
			return el ? arrivalRawStart(el) : 0;
		},
		getMyPath: deps.getMyPath,
		getIndex: deps.getIndex,
		crossBlock,
		selection: deps.selection,
		caretWriter: deps.caretWriter,
		caretMemory: deps.caretMemory,
		history: deps.history,
		focus: deps.focusActions,
		getDoc: deps.getDoc,
		caretLanding: deps.caretLanding,
		commands: deps.commands,
		reading: deps.reading,
		scroll: deps.scrollOwner
	};

	// ── BlockComponent methods ────────────────────────────────────────────────

	/** Every caret placement from outside the block comes here, so offsets clamp to where a caret
	 *  can sit (`docs/design/live-mode.md` § 4.2 Typing at a hidden edge). */
	function parkCaret(offset: number): void {
		const el = deps.getEl();
		if (!el) return;
		// Placing a caret never scrolls; the caller that brings an off-screen target into view
		// does that itself.
		el.focus({ preventScroll: true });
		const landed = deps.clampLanding?.(offset) ?? offset;
		if (landed === CURSOR_EXACT_START) {
			deps.backend.setRaw(asRawOffset(0), { clamp: 'exact' });
			return;
		}
		const requested = landed === CURSOR_START ? arrivalRawStart(el) : Math.max(0, landed);
		deps.landCaret(requested, 'reachable');
	}

	const focus = placeCaret(deps.selection, deps.caretWriter, parkCaret);

	// A column placement stops on a painted glyph by measuring, so it writes its offset exact.
	function focusAtColumn(x: number, from: StickyColumnDirection): void {
		const el = deps.getEl();
		if (!el) return;
		el.focus({ preventScroll: true });
		const within = deps.columnWindow?.();
		// The default floor keeps the scan out of the container's marker prefix and a row's marker.
		const start = within?.start ?? arrivalRawStart(el);
		const raw = columnLanding(el, asEditorX(x), from, start, within?.end);
		deps.backend.setRaw(asRawOffset(raw), { clamp: 'exact' });
		// Announced like every other placement, but without `placeCaret`'s range clear: the
		// vertical move that gets here has already collapsed whatever range it left.
		deps.selection.announceSelection();
	}

	function getCursorOffset(): number | null {
		return deps.backend.getRaw();
	}

	function getSelectedText(): string {
		return deps.getEl() ? shownSelectionText() : '';
	}

	function setSelection(anchor: number, focus: number): void {
		const el = deps.getEl();
		if (el) {
			selectInBlock(deps.selection, deps.caretWriter, () =>
				deps.caretWriter.selectRawRange(el, anchor, focus)
			);
		}
	}

	function measurePartialRects(startOffset: number, endOffset: number): DOMRect[] {
		const el = deps.getEl();
		if (!el) return [];
		return measurePartialRectsInContentEditable(
			el,
			walkOffsetOfRaw(el, startOffset),
			walkOffsetOfRaw(el, endOffset)
		);
	}

	// The write a typed character makes, for text typed over a range once the range is gone.
	function typeText(text: string, offset: number): Promise<boolean> {
		const display = trimTrailingLineEnding(deps.getNode().raw);
		preEditOffset = offset;
		preEditSelection = null;
		return writeText({
			text: display.slice(0, offset) + text + display.slice(offset),
			caretAfter: offset + text.length,
			intent: 'typed',
			history: 'join-typing',
			mode: 'authored',
			source: 'typed-over-range'
		});
	}

	function caretBounds(): { start: number; end: number } {
		const el = deps.getEl();
		return el ? caretReachableBounds(sharedCtx, el) : { start: 0, end: deps.getTextLen() };
	}

	// A caret at a line's start measures no box in some engines, so its line ends at the next break.
	function lineEdgeFrom(
		offset: number,
		forward: boolean,
		bounds: { start: number; end: number },
		block: DeleteContext | null
	): number {
		const measured = block?.lineEdge?.(forward ? 'end' : 'start') ?? null;
		const text = block?.text ?? readText();
		const atLineStart = offset <= bounds.start || LINE_BREAK.test(text[offset - 1] ?? '');
		if (measured !== null && !(forward && measured <= offset && atLineStart)) {
			return Math.min(bounds.end, Math.max(bounds.start, measured));
		}
		if (!forward) return Math.max(bounds.start, text.lastIndexOf('\n', offset - 1) + 1);
		const lineEnd = text.slice(offset).search(LINE_BREAK);
		return lineEnd === -1 ? bounds.end : Math.min(bounds.end, offset + lineEnd);
	}

	// A character takes a span the caret can't stop inside whole, as the caret's own key does; a
	// code body's lines bound the stops, so an end never rests on a fence.
	function stopFrom(offset: number, unit: RangeEndUnit, direction: DeleteDirection): number | null {
		const forward = direction === 'forward';
		const window = deps.columnWindow?.();
		// An end arriving from outside takes the block whole, hidden runs included, but a code body.
		if (unit === 'edge') return forward ? (window?.end ?? deps.getTextLen()) : (window?.start ?? 0);
		const bounds = window ?? caretBounds();
		if (unit !== 'line-edge' && (forward ? offset >= bounds.end : offset <= bounds.start))
			return null;
		if (offset < bounds.start || offset > bounds.end)
			return offset < bounds.start ? bounds.start : bounds.end;
		const block = deps.unitContext?.(offset) ?? null;
		if (unit === 'line-edge') return lineEdgeFrom(offset, forward, bounds, block);
		if (unit === 'word') {
			const word =
				block &&
				motionTarget(
					{ unit, direction },
					{ caret: offset, units: caretUnits, extending: true, block }
				);
			return word ?? (forward ? bounds.end : bounds.start);
		}
		const span = caretUnits.beside(offset, direction, true);
		if (span) return forward ? span.end : span.start;
		const step = characterExtent(block?.text ?? readText(), offset, direction, bounds);
		return step && (forward ? step.end : step.start);
	}

	const surface: EditableSurfaceMethods = {
		focus,
		parkCaret,
		focusAtColumn,
		getCursorOffset,
		getSelectedText,
		setSelection,
		measurePartialRects,
		caretBounds,
		typeText,
		stopFrom
	};

	// ── Input and composition ─────────────────────────────────────────────────

	const composing = (): boolean => deps.composition.openIn(deps.getEl());

	const placeholder = createPlaceholderHint({
		policy: deps.placeholder,
		getNode: deps.getNode,
		getPath: deps.getMyPath,
		reading: deps.reading,
		composition: deps.composition
	});

	// The caret before the edit, so undo puts it back there. A composition keeps the one read at
	// its start: Chromium fires the composition's own beforeinput events after that.
	let preEditOffset = 0;
	// The selection the edit replaces, read with that caret and spent by the block's next write.
	let preEditSelection: RawRange | null = null;
	const recordPreEditOffset = (e?: InputEvent): void => {
		if (composing()) return;
		preEditOffset = deps.backend.getRaw() ?? 0;
		const selection = deps.backend.getRawSelection();
		// The browser's own edit of a selection can take less of it (WebKit, from before a span).
		const target = selection && e ? targetRange(e) : null;
		const replaced = target ? deps.backend.rawRangeOf(target) : selection;
		preEditSelection = replaced && replaced.start < replaced.end ? replaced : null;
	};

	// For a typed line break only: a rewrite of the block's own text keeps the ending it has
	// (`withOwnEnding`), since this one falls back to the document's.
	function lineEnding(): LineEnding {
		return trailingLineEnding(deps.getNode().raw, documentLineEnding(deps.getDoc()));
	}

	// This block's identity in the caret memory, so a record left here is spent only here.
	const block = {};
	const pendingMarks = deps.caretMemory.pendingMarks.forBlock(block);
	const pendingBreak = deps.caretMemory.pendingBreak.forBlock(block);

	function openBreakAtEnd(lines: number): number {
		const node = deps.getNode();
		const line = { textEnd: getContentRange(node).end, ending: lineEnding() };
		for (let i = 0; i < lines; i++) pendingBreak.open(line);
		return line.textEnd;
	}
	// A write that drops the empty lines after a final hard break, leaving the caret on them, keeps
	// them open the way Shift+Enter opened them, whichever route in the block wrote it.
	const blockEdit: BlockEditActions = {
		...deps.blockEdit,
		updateBlockContent(index, text, mode, history, preEditOffset, caret, removes) {
			const open = droppedOpenLines(deps.getNode(), text);
			const selection = removes ?? preEditSelection ?? undefined;
			preEditSelection = null;
			const written = deps.blockEdit.updateBlockContent(
				index,
				text,
				mode,
				history,
				preEditOffset,
				caret,
				selection
			);
			if (open && caret === open.end && written.admitted) {
				void written.then((wrote) => wrote && openBreakAtEnd(open.lines));
			}
			return written;
		}
	};
	const holdInsertion = (): HeldInsertion =>
		deps.caretMemory.holdInsertion(block, deps.placement?.insertion);
	const { getInlines } = deps;
	const nextByte = getInlines
		? createNextByte({
				getEl: deps.getEl,
				getNode: deps.getNode,
				getInlines,
				reading: deps.reading,
				caretMemory: deps.caretMemory,
				preview: () => deps.caretMemory.previewInsertion(block, deps.placement?.insertion)
			})
		: () => ({ marks: [] });

	const surfaceWrite = createSurfaceWrite({
		getNode: deps.getNode,
		getIndex: deps.getIndex,
		getPath: deps.getMyPath,
		getDoc: deps.getDoc,
		blockEdit,
		kindCue: deps.kindCue,
		getPreEditOffset: () => preEditOffset,
		requestCaret: deps.requestCaret,
		ownPairs: deps.ownPairs,
		holdInsertion,
		showsSource: deps.showsSource,
		reading: deps.reading
	});
	function writeText(write: TextWrite): ContentWrite {
		if (write.intent === 'typed') {
			assertInvariant('typed-write-outside-range', () =>
				checkTypedWriteOutsideRange(deps.selection.ownsRange, write.source)
			);
		}
		return surfaceWrite(write);
	}

	function command<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
		return function recorded(...args) {
			recordPreEditOffset();
			return run(...args);
		};
	}

	// The last Enter keydown, whose default the next break input is: the keymap already answered it.
	let enterKeydown: KeyboardEvent | null = null;
	// The last Backspace or Delete keydown, whose input the next delete is unless a handler took it.
	let deleteKeydown: KeyboardEvent | null = null;
	// The delete step's verdict on the input in progress, which the `input` after it checks.
	let deleteVerdict: DeleteVerdict | null = null;
	// The typing step's verdict on the input in progress, which the `input` after it checks.
	let typedVerdict: TypedVerdict | null = null;
	// Whether a `beforeinput` came before the input in progress; a script's edit sends none.
	let announced = false;

	const deleteReads: CollapsedDeleteReads = {
		composing,
		caret: () => deps.backend.getRaw(),
		hasRange: () => deps.backend.getRawSelection() !== null,
		text: readText,
		targetRange: (e) => {
			const target = targetRange(e);
			return target ? deps.backend.rawRangeOf(target) : null;
		},
		deleteAtCaret: deps.deleteAtCaret
			? (caret, intent) => {
					deps.inputPrelude?.();
					return deps.deleteAtCaret!(caret, intent);
				}
			: undefined,
		deleteBeside: deps.deleteBeside
			? (caret, direction) => {
					deps.inputPrelude?.();
					return deps.deleteBeside!(caret, direction);
				}
			: undefined,
		atEdge: (caret, direction) => {
			if (!deps.getEl()) return false;
			const bounds = caretBounds();
			return direction === 'backward' ? caret <= bounds.start : caret >= bounds.end;
		},
		runPlainKey: (key) => {
			const target = deps.commandTarget?.();
			if (target) dispatchKeyCommand(key, target, deps.commands);
		}
	};

	const typedReads: TypedInsertReads = {
		composing,
		el: deps.getEl,
		caretPosition: () => {
			const el = deps.getEl();
			return el ? collapsedCaretIn(el) : null;
		},
		caret: () => deps.backend.getRaw(),
		rawStartOf: (range) => deps.backend.rawRangeOf(range)?.start ?? null,
		onOpenLine: () => pendingBreak.at() !== null,
		writes: deps.typedInsert && {
			...deps.typedInsert,
			typeAt: (caret, text) => {
				deps.inputPrelude?.();
				deps.typedInsert!.typeAt(caret, text);
			}
		}
	};

	// A keydown that writes for itself fires no beforeinput, so the caret is read here too.
	const onKeyDown = withKeydownVerdict(async (e) => {
		// A key can outrun the `selectionchange` that moves a caret the browser left off its spot, and
		// every handler below reads the caret; the IME's opening key composes there too.
		const el = deps.getEl();
		deps.caretWriter.checkDecidedMotion();
		if (el && !deps.composition.live()) deps.caretWriter.canonicalizeCaret(el);
		enterKeydown = null;
		if (neverACommand(e)) {
			deleteKeydown = null;
			return;
		}
		recordPreEditOffset();
		// Read before the handler, which may unmount this block.
		const from = deps.getMyPath();
		if (e.key === 'Enter') enterKeydown = e;
		deleteKeydown = e.key === 'Backspace' || e.key === 'Delete' ? e : null;
		await deps.handleKeydown(e);
		// Last, once the block's own keys passed: what the containers around it bind.
		deps.containerChords.take(e, from);
		if (deleteKeydown === e) decideDeleteChord(e, deleteReads);
		else decideTypedKey(e, typedReads);
	});

	/** A break input after an Enter keydown is that key's default, which the keymap already answered
	 *  (ran, or a host disabled), so it writes nothing; a soft keyboard's break comes with no keydown. */
	function isEnterDefault(e: InputEvent): boolean {
		// A prevented keydown sends no default, whoever prevented it: the keymap, a menu or the host.
		const keyed = enterKeydown !== null && !enterKeydown.defaultPrevented;
		enterKeydown = null;
		return keyed && readInput(e).kind === 'break';
	}

	// Synchronous to the block's handler: the block's `preventDefault` only counts inside this
	// listener's microtask checkpoint.
	function onBeforeInput(e: InputEvent): void {
		announced = true;
		// An edit moves the caret for its own reason, so a decided key's record ends before it.
		deps.caretWriter.checkDecidedMotion();
		const keyChord =
			deleteKeydown && !deleteKeydown.defaultPrevented ? eventToChord(deleteKeydown) : null;
		deleteKeydown = null;
		// A step below that claims the input leaves it this verdict; the delete step overwrites it.
		deleteVerdict = { decided: false, decline: 'claimed' };
		typedVerdict = null;
		adoptsComposition(e);
		// A drop's text lands at the pointer, not at the caret a chord promised its marks to.
		const read = readInput(e);
		if (noteTyped(e) && typedTail() === TAIL_MARK) deps.drawnCaret.pulse(MARK_SPANS);
		if (read.kind === 'transfer' && read.via === 'drop') pendingMarks.end();
		if (isEnterDefault(e)) {
			e.preventDefault();
			return;
		}
		if (!imeOwnsInput(e)) recordPreEditOffset(e);
		if (deps.localHistory?.(e) || runSharedBeforeInput(e)) return;
		deps.handleBeforeInput?.(e);
		if (e.defaultPrevented) return;
		typedVerdict = decideTypedInsert(e, typedReads);
		if (typedVerdict?.decided) return;
		deleteVerdict = decideCollapsedDelete(e, keyChord, deleteReads);
		if (deleteVerdict && !deleteVerdict.decided) deps.handleDeclinedDelete?.(e);
	}

	/** The browser's own Undo and Redo are the editor's, and input that reaches the block under a
	 *  selection the editor holds (a widget, a range) goes to that selection. True when taken. */
	function runSharedBeforeInput(e: InputEvent): boolean {
		const read = readInput(e);
		if (read.kind === 'history') {
			e.preventDefault();
			// macOS WebKit follows a field's own Undo with one aimed at a block that holds native
			// typing, the field still focused; that one is no undo the user asked of the block.
			const el = deps.getEl();
			if (!el?.contains(el.ownerDocument.activeElement)) return true;
			void (read.redo ? deps.history.requestRedo() : deps.history.requestUndo());
			return true;
		}
		// The browser's formatting is an element the read-back drops, so the chord's command runs.
		if (read.kind === 'format' && !composing()) {
			e.preventDefault();
			runFormatChord(read);
			return true;
		}
		if (!composing() && deps.inputOverWidget?.(e)) return true;
		if (!crossBlock.claimsBeforeInput(e)) return false;
		void crossBlock.handleBeforeInput(e);
		return true;
	}

	/** Runs what the keymap binds to the chord a format input stands for, as its key would. One
	 *  that follows its own chord was that key's, which the same dispatch already declined. */
	function runFormatChord(read: InputIntent): void {
		if (read.kind !== 'format' || !read.chord) return;
		const target = deps.commandTarget?.();
		if (target) dispatchKeyCommand(read.chord, target, deps.commands);
	}

	function onInput(e: Event): void {
		// The selection a key that wrote nothing read is no edit's that no beforeinput announced.
		if (!announced && !composing()) preEditSelection = null;
		announced = false;
		const verdict = deleteVerdict;
		deleteVerdict = null;
		const typed = typedVerdict;
		typedVerdict = null;
		if (e instanceof InputEvent && !imeOwnsInput(e) && !composing()) {
			assertInvariant('collapsed-delete-decided', () => checkDeleteDecided(e, verdict));
			const el = deps.getEl();
			if (el && typed && !typed.decided && typed.decline === 'at-caret') {
				assertInvariant('typed-insert-at-caret', () =>
					checkTypedInsertAtCaret({
						before: trimTrailingLineEnding(deps.getNode().raw),
						after: readText(),
						caret: preEditOffset,
						visible: visibleWalkText(el).rawStart,
						data: e.data ?? ''
					})
				);
			}
		}
		// A drop the tracker found at this input already committed what it shows.
		if (!deps.composition.endedBy(e)) commitDomRead(false, e);
	}

	function commitDomRead(fromComposition: boolean, input?: Event): void {
		// Held before `noteTyping` resets the caret's side, which places the insertion.
		const held = fromComposition ? heldForComposition : holdInsertion();
		if (fromComposition) heldForComposition = null;
		// Nothing reaches the text: a composition's records end with it, typing's wait on.
		const unwritten = () => held?.finish(fromComposition);
		if (deps.isInputSuppressed?.()) return unwritten();
		deps.inputPrelude?.();
		deps.caretMemory.noteTyping();
		const el = deps.getEl();
		if (composing() || !el) return unwritten();
		const read = deps.readBack(deps.backend.getRaw() ?? 0);
		const display = trimTrailingLineEnding(deps.getNode().raw);
		const { text, caret: savedOffset } = keepLineEndingPairs(display, read.text, read.caret);
		// A script's formatting, colour or list changes no text: the tree repaints it away, the range
		// stays, and a format no `beforeinput` announced runs its chord there.
		const kept = !fromComposition && text === display ? deps.backend.getRawSelection() : null;
		if (kept) {
			const ends = anchoredEnds(kept, deps.backend.getFocusOffset());
			unwritten();
			repaintFromTree();
			setSelection(ends.anchor, ends.focus);
			if (input instanceof InputEvent) runFormatChord(readInput(input));
			return;
		}
		// A block that draws its delimiters keeps the reading verbatim, and so does a run composed
		// where a record waits, which is that record's insertion.
		const rewritten = fromComposition
			? (deps.compositionSeat?.relocate(
					text,
					!revealsNoMarkers(el) || !!held?.waitsAt(preEditOffset)
				) ?? null)
			: null;
		const written = writeText({
			text: rewritten?.raw ?? text,
			caretAfter: rewritten?.caret ?? savedOffset,
			intent: 'typed',
			history: 'join-typing',
			mode: 'authored',
			source: fromComposition ? 'composition' : 'input',
			...(rewritten ? { inPlace: true } : {}),
			...(held ? { held } : {})
		});
		// The browser already changed the element, so a write the tree took back leaves that change
		// on screen until the block repaints from its bytes.
		if (written.admitted) {
			void written.then(
				(wrote) => wrote || repaintFromTree(),
				(error: unknown) => {
					repaintFromTree();
					throw error;
				}
			);
		}
	}

	function repaintFromTree(): void {
		deps.repaint();
		assertInvariant('repaint-reads-tree', () =>
			checkRepaintReadsTree(readText(), trimTrailingLineEnding(deps.getNode().raw))
		);
	}

	// Held from the composition's opening to its commit.
	let heldForComposition: HeldInsertion | null = null;

	// The tracker ends a composition the browser dropped, wherever in the editor the signal lands.
	const owner: CompositionOwner = {
		get el() {
			return deps.getEl();
		},
		dropped: () => endComposition()
	};

	function onCompositionStart(): void {
		deps.caretWriter.checkDecidedMotion();
		if (!deps.getEl()) return;
		traceCompositionStart();
		// A range across blocks goes first, and whichever block its removal leaves the caret in opens
		// the composition at its first update.
		const claim = crossBlock.handleCompositionStart(deps.compositionSeat !== undefined);
		if (claim === 'claimed') return deps.composition.start(null);
		openComposition(claim === 'declined' ? undefined : claim.composeOver);
		deps.composition.start(owner);
	}

	// The records the run spends are held before the caret memory forgets.
	function openComposition(held?: { start: number; end: number }): void {
		const at = deps.backend.getRaw() ?? 0;
		deps.compositionSeat?.noteStart(held && { range: held, at });
		// Over a held range the run replaces from the range's start, which undo returns to.
		preEditOffset = held?.start ?? at;
		preEditSelection = deps.backend.getRawSelection();
		heldForComposition?.finish(true);
		heldForComposition = holdInsertion();
		deps.caretMemory.forget();
	}

	// No composition open here means a range across blocks claimed the start. This block holds
	// the caret its removal left, so it opens the composition before the first run lands.
	function adoptsComposition(e: InputEvent): void {
		if (deps.getEl() && deps.composition.adopt(e, owner)) openComposition();
	}

	function onCompositionEnd(e?: CompositionEvent): void {
		const paired = deps.composition.end(owner);
		if (e) deps.compositionSeat?.noteCommit(e.data);
		// A composition opens at its start or at its first run, so an unpaired end means a consumer
		// wired compositionend without compositionstart.
		assertInvariant('composition-window', () => checkCompositionEndPaired(paired));
		endComposition();
	}

	// The browser's `compositionend`, or a signal showing the browser dropped the composition.
	function endComposition(): void {
		traceCompositionEnd();
		commitDomRead(true);
		crossBlock.handleCompositionEnd();
		deps.compositionSeat?.noteEnd();
	}

	const caret: ClipboardCaretIO = {
		recordPreEditOffset,

		getPreEditOffset: () => preEditOffset,
		getSelection: () => {
			const at = deps.backend.getRaw();
			return deps.backend.getRawSelection() ?? (at === null ? null : { start: at, end: at });
		},
		holdInsertion
	};

	const copyRange = (range: RawRange): ClipboardWrite | null =>
		blockRangeClipboard(deps.bytes, deps.getMyPath(), range, deps.reading);

	function clipboard(block: BlockClipboard): ClipboardHandlers {
		return createClipboardHandlers({
			copyRange,
			caretMemory: deps.caretMemory,
			selection: deps.selection,
			getDoc: deps.getDoc,
			crossBlock,
			isReadOnly: () => deps.reading.mode() === 'reading',
			caret,
			endTypingBurst: () => deps.controller.flushDebouncedCheckpoint(),
			...block
		});
	}

	// The element, not the binding: a torn-down host drops out of the document before Svelte's
	// `bind:this` teardown nulls the reference a resuming handler still holds.
	const isDetached = (): boolean => deps.getEl()?.isConnected !== true;

	function afterSelectionRemoved(run: (removed: boolean) => boolean): boolean {
		const range = deps.backend.getRawSelection();
		const remove = deps.removeSelection;
		if (!range || range.start === range.end || !remove) return run(false);
		const seed = deleteSnapshot(deps.getMyPath(), range.start);
		void deps.controller
			.undoStep(seed, async () => {
				const removal = remove(range);
				if (!(await (removal === REMOVED_IN_PLACE || removal))) return;
				// The command reads the caret the removal's render puts back.
				await tick();
				if (!isDetached()) run(true);
			})
			// Nothing awaits the key's step, so a throw in it reaches the host as a command's would.
			.catch((error: unknown) =>
				emitCommandError(deps.events, {
					kind: deps.getNode().kind,
					command: 'selection-removal',
					error
				})
			);
		return true;
	}

	// Taken once: Svelte re-runs an attachment only when the function under its key changes.
	const trackKey = createAttachmentKey();
	const registerKey = createAttachmentKey();

	function registerSurface(el: HTMLElement): () => void {
		const releaseStop = deps.readingFocus.hold(el, deps.getMyPath);
		const releaseCaret = caretSource(el);
		return () => {
			releaseCaret();
			releaseStop();
		};
	}

	// A composition or a shown inline source owns the caret, so the browser's own shows then.
	const caretSource = (el: HTMLElement) =>
		deps.drawnCaret.register({
			el,
			drawable: () => !composing() && !deps.isInputSuppressed?.(),
			widgetEdgeOwner: deps.widgetEdgeOwner,
			...(getInlines && {
				look: (range: Range) => {
					recordCaretLook('caretLookOffsetWalks');
					return caretLook(nextByte(rawOffsetAt(el, range.startContainer, range.startOffset)));
				}
			})
		});

	// The role is `combobox` only while inline menu rows show: `textbox` carries no
	// `aria-expanded`, so a screen reader would hear nothing about the list.
	function attributes(combobox: InlineMenuCombobox | null) {
		const hint = placeholder.text() ?? undefined;
		const attachments = { [trackKey]: placeholder.track, [registerKey]: registerSurface };
		if (deps.reading.mode() === 'reading') {
			return { ...readingRole(deps.getNode()), 'data-placeholder': hint, ...attachments };
		}
		return {
			role: combobox ? ('combobox' as const) : ('textbox' as const),
			'aria-label': deps.getLabel?.() ?? blockAccessibleName(deps.getNode()),
			'aria-expanded': combobox ? ('true' as const) : undefined,
			'aria-controls': combobox?.listboxId,
			'aria-activedescendant': combobox?.activeOptionId,
			'aria-autocomplete': combobox ? ('list' as const) : undefined,
			'aria-placeholder': hint,
			'data-placeholder': hint,
			...attachments
		};
	}

	return {
		attributes,
		registerSurface,
		crossBlock,
		sharedCtx,
		surface,
		caret,
		isDetached,
		writeText,
		blockEdit,
		lineEnding,
		pendingBreak,
		openBreakAtEnd,
		heldSpace: deps.caretMemory.heldSpace.forBlock(block),
		pendingMarks,
		nextByte,
		clipboard,
		copyRange,
		command,
		afterSelectionRemoved,
		onKeyDown,
		onBeforeInput,
		onInput,
		commitInput: () => commitDomRead(false),
		onCompositionStart,
		onCompositionEnd,
		composing,
		getPreEditOffset: () => preEditOffset,
		noteShownSource: (read) => {
			if (!read) placeholder.setShownSource(null);
			else if (deps.placeholder()) placeholder.setShownSource(read());
		},
		notePreEditOffset: (offset) => {
			preEditOffset = offset;
			preEditSelection = null;
		}
	};
}
