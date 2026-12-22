<script lang="ts">
	import { rendered } from '../../../rendered';
	import { type BlockComponent } from '../../../block-component';
	import type { NodeView } from '../../../core/node-views';
	import type { CodeRunRequest } from '../../../host-hooks';
	import { asRawOffset } from '../../../core/coordinate-spaces';
	import {
		deleteExtent,
		unitContextAt,
		type DeleteAnswer,
		type DeleteContext
	} from '../../../caret/delete-extent';
	import {
		decidedDelete,
		isDeleteInput,
		isMoveDelete,
		readInput,
		targetRange,
		type DeleteIntent
	} from '../../../browser/input';
	import { CONTENT_EMPTY_ATTR, holdsOnlyMarkerChrome } from '../../../browser/painted';
	import type { RawRange } from '../../../browser/offsets';
	import { anchoredEnds, createSurfaceBackend } from '../editable/surface-backend';
	import { handleSharedKeydown } from '../../../selection/shared-keydown';
	import { createEditableSurface, consumePendingRestore } from '../editable/editable-surface';
	import { wireSurfaceContexts, useParkFocusOnUnmount } from '../editable/surface-wiring.svelte';
	import { plainTextOf } from '../editable/plain-text-backend';
	import { codeBlockParts, sliceFencedCode } from './code-renderer';
	import { createTokenSource } from './code-painter';
	import { createCodeView } from './code-body';
	import { createCodeColours } from './code-colours';
	import { observeResize } from '../../../windowing/observe-resize';
	import {
		getCloserFor,
		getLineLeadingWhitespace,
		isBetweenEmptyPair,
		isBetweenEmptyBracketPair
	} from './code-editing';
	import { shiftCodeLines } from './code-indent';
	import { computeCodeEnter } from './code-enter';
	import { computeAutoPair } from './code-beforeinput';
	import { fenceShapeOf, writeFenceInfo } from '../../../schema/fenced-code-raw';
	import { fenceLanguage } from '../../../core/parsers/fence-syntax';
	import { hidesMarkers, paintsFocusedMarkers } from '../../../presentation-mode';
	import CodeBlockRail from './CodeBlockRail.svelte';
	import { computeFenceExit, computeTypedFenceExit } from './code-fence-exit';
	import {
		classifyFenceBoundary,
		bodyWindow,
		clampCaretToBody,
		clampEnterOffsetToBody,
		computeRangedEdit,
		crossesFenceBoundary,
		editSpan,
		spanKeepsRange
	} from './code-fence-boundary';
	import { metadataOf, type CstNode } from '../../../core/nodes';
	import { isBlankText, trimTrailingLineEnding } from '../../../core/lines';
	import type { WriteIntent } from '../editable/surface-write';
	import type { ContentWrite } from '../../../action-contracts';
	import type { CommandRun } from '../../../schema/block-commands';
	import { nodeAt, emptyParagraph } from '../../../tree-operations';
	import { type CommandId } from '../../../schema/commands';
	import { copyBlockToClipboard } from '../../../browser/clipboard';

	const ELECTRIC_INDENT_UNIT = '\t';

	let { node, index, myPath = [] }: { node: NodeView; index: number; myPath?: number[] } = $props();

	const wiring = wireSurfaceContexts();
	const {
		blockEdit,
		focusActions,
		caretMemory,
		caretWriter,
		getDoc,
		getEditorRoot,
		activePlugins,
		reading,
		scrollOwner,
		controller
	} = wiring.deps;
	const { menuPresence, drafts } = wiring.services;
	const { onRunCode, codeMenuItems } = wiring.policies;
	const presentationMode = $derived(reading.mode());
	const readOnly = $derived(presentationMode === 'reading');
	// The fence lines show where the mode paints the focused block's markers; every write over a
	// range asks `editSpan` with it.
	const fenceLinesShown = $derived(paintsFocusedMarkers(presentationMode));
	let el: HTMLDivElement | undefined = $state();
	let pendingCursorOffset = $state<number | null>(null);
	let pendingSelection = $state<{ anchor: number; focus: number } | null>(null);
	let lastRenderedRaw = '';

	const backend = createSurfaceBackend({ getEl: () => el ?? null, caretWriter });

	const editableSurface = createEditableSurface({
		...wiring.deps,
		getEl: () => el ?? null,
		backend,
		landCaret: (offset, clamp) => backend.setRaw(asRawOffset(offset), { clamp }),
		// A caret arriving from outside lands on the body in every mode, by a column or a placed
		// offset; only a click or an arrow inside the block reaches a fence line the mode paints.
		columnWindow: () => bodyWindow(node),
		clampLanding: (offset) => clampCaretToBody(node, offset),
		getNode: () => node,
		getMyPath: () => myPath,
		getIndex: () => index,
		requestCaret: (at) => {
			pendingCursorOffset = at;
		},
		getFocusOffset: backend.getFocusOffset,
		getTextLen: () => plainTextOf(el).length,
		readBack: (caret) => ({ text: plainTextOf(el), caret }),
		repaint: paintCode,
		handleKeydown: onKeyDown,
		handleBeforeInput: onBeforeInput,
		deleteAtCaret: deleteCodeAt,
		unitContext: codeUnitContext,
		commandTarget: () => keyTarget,
		handleDeclinedDelete: (e) => void guardFenceRangedEdit(e),
		removeSelection: (range) => removeRange(range, 'selection-removal') ?? false
	});
	export const afterSelectionRemoved = editableSurface.afterSelectionRemoved;

	const crossBlock = editableSurface.crossBlock;
	const sharedCtx = editableSurface.sharedCtx;

	// ── BlockComponent interface ────────────────────────────────────────

	export const editable = true;
	export const focusable = true;

	export const focus = editableSurface.surface.focus;
	export const parkCaret = editableSurface.surface.parkCaret;
	export const focusAtColumn = editableSurface.surface.focusAtColumn;
	export const getCursorOffset = editableSurface.surface.getCursorOffset;
	export const getSelectedText = editableSurface.surface.getSelectedText;
	export const setSelection = editableSurface.surface.setSelection;
	export const measurePartialRects = editableSurface.surface.measurePartialRects;
	export const caretBounds = editableSurface.surface.caretBounds;
	export const stopFrom = editableSurface.surface.stopFrom;
	export const typeText = editableSurface.surface.typeText;
	export const holdInsertion = editableSurface.caret.holdInsertion;

	// ── Render pipeline ───────────────────────────────────────────────────────

	function getDisplayText(): string {
		return trimTrailingLineEnding(node.raw);
	}

	/** Writes edited display text; the surface's write records the undo caret, keeps the block's
	 *  line ending and puts the caret back at `caretAfter` as stored. */
	function writeCode(
		text: string,
		caretAfter: number,
		source: string,
		intent: WriteIntent = 'typed'
	): ContentWrite {
		// A cut is a command, so it is an undo step of its own.
		const history = intent === 'command' ? 'entry' : 'join-typing';
		return editableSurface.writeText({
			text,
			caretAfter,
			intent,
			history,
			mode: 'authored',
			source
		});
	}

	/** Selects `range` after its write, moved by however far the fence rule moved its start, running
	 *  the way the selection `before` it ran. */
	function selectAfter(written: ContentWrite, range: RawRange, before: RawRange): void {
		if (!written.admitted || !written.keepsCaret) return;
		const start = written.caret;
		const end = range.end + written.caret - range.start;
		const ran = anchoredEnds(before, backend.getFocusOffset());
		pendingSelection =
			ran.anchor === before.start ? { anchor: start, focus: end } : { anchor: end, focus: start };
	}

	/** An edit made on the way out of the block: the caret goes to the next block, not back here. */
	function writeExitEdit(text: string, caretAfter: number): void {
		void editableSurface.writeText({
			text,
			caretAfter,
			intent: 'typed',
			history: 'join-typing',
			mode: 'authored',
			source: 'fence-exit',
			leavesCaret: true
		});
	}

	const view = createCodeView({
		visibleBand: () => scrollOwner.visibleBand(),
		selectionEnds: () => {
			const range = backend.getRawSelection();
			const caret = range ? null : backend.getRaw();
			return range ? [range.start, range.end] : caret === null ? [] : [caret];
		}
	});
	function paintCode(): void {
		if (!el) return;
		const parts = codeBlockParts(node);
		const tokens = colours.colours(parts.body, parts.language);
		view.drawCodeBlock(el, parts, tokens, node.raw !== lastRenderedRaw);
		// The marker-hiding CSS and the caret traversal read this attribute; the side gutter does
		// not, since an empty fence gets one either way.
		el.toggleAttribute(CONTENT_EMPTY_ATTR, holdsOnlyMarkerChrome(el));
		lastRenderedRaw = node.raw;
	}

	// Tokens arrived after the block painted plain. A composition's commit repaints on its own.
	const painter = createTokenSource(() => activePlugins, repaintWhenReady);
	function repaintWhenReady(): void {
		if (!el?.isConnected || !isStillCode() || editableSurface.composing()) return;
		backend.repaintKeepingSelection(paintCode);
	}

	// Keys typed in a burst past the budget drew moved colours; the exact ones land as it ends, after
	// the flush of whatever write ended it.
	const colours = createCodeColours({
		tokens: painter,
		inBurst: () => controller.typingBurstOpen(),
		now: () => performance.now()
	});
	$effect(() =>
		controller.onTypingBurstEnd(() => {
			if (colours.stale()) void rendered().then(() => colours.stale() && repaintWhenReady());
		})
	);

	$effect(() => {
		if (!el) return;
		if (node.raw === lastRenderedRaw && pendingCursorOffset === null && pendingSelection === null)
			return;

		paintCode();

		// Restore only while this block holds focus: an edit reparsing into several blocks moves
		// the caret to the split-off sibling. The pending fields clear either way.
		if (pendingSelection !== null) {
			consumePendingRestore(el, pendingSelection, (range) =>
				caretWriter.selectRawRange(el!, range.anchor, range.focus)
			);
			pendingSelection = null;
			pendingCursorOffset = null;
		} else if (pendingCursorOffset !== null) {
			consumePendingRestore(el, pendingCursorOffset, (offset) =>
				backend.setRaw(asRawOffset(offset), { clamp: 'exact' })
			);
			pendingCursorOffset = null;
		}
	});

	useParkFocusOnUnmount(() => el ?? null, getEditorRoot);

	// Colours follow what the editor shows as a scroll, a height round or a resize moves it; a
	// composition's runs stay as the IME left them.
	$effect(() => {
		const port = scrollOwner.port();
		if (!port || !el) return;
		const follow = () => {
			if (!el?.isConnected || !isStillCode() || editableSurface.composing()) return;
			view.followViewport(backend.repaintKeepingSelection);
		};
		const stopScroll = port.subscribe(follow);
		const stopRounds = wiring.services.scrollOwner.onRoundClosed(follow);
		const stopResize = observeResize(el, follow);
		window.addEventListener('resize', follow, { passive: true });
		return () => {
			stopScroll();
			stopRounds();
			stopResize();
			window.removeEventListener('resize', follow);
		};
	});

	// A commit can turn this block into another kind (a `math` info string makes a math fence),
	// and a step deferred past that commit then has no code block left to act on.
	const isStillCode = () => node.kind === 'fencedCode';

	// ── The side gutter ───────────────────────────────────────────────────────

	// The side gutter stands in for fence markers the mode does not draw, so source mode never gets
	// one. An empty fence gets it too, dimmed markers and all: the picker is how a language is set.
	const showRail = $derived(hidesMarkers(presentationMode));
	const infoString = $derived(metadataOf(node, 'fencedCode').info);

	/** The fence body alone, which is what a host runs or a copy writes, never the opener
	 *  and closer lines, which are this block's syntax rather than its content. */
	function bodyText(): string {
		return sliceFencedCode(node).body;
	}

	function runRequest(): CodeRunRequest {
		return {
			code: bodyText(),
			info: infoString,
			language: fenceLanguage(infoString),
			path: myPath
		};
	}

	/** Completes a fence with no body line on every arrival, and offers an empty fence with no
	 *  language its picker on first focus: an insert command's block mounts after that commit. */
	let autoOpenLanguage = $state(false);
	let languageOffered = false;
	function onSurfaceFocus(): void {
		if (readOnly || !showRail) return;
		const firstFocus = !languageOffered;
		languageOffered = true;
		// A caret that stepped into an existing fence is passing through, and a picker would trap
		// it; a click or an insert command is the user authoring, and a removal's landing is an edit.
		const steppedIn = metadataOf(node, 'fencedCode').closed && caretMemory.arrivedByKey();
		const offerLanguage =
			firstFocus &&
			!caretMemory.arrivedByRemoval() &&
			infoString === '' &&
			isBlankText(bodyText()) &&
			!steppedIn;
		// Deferred past the commit's own caret placement, which focuses this block a second time
		// and would blur a picker opened on the first. A bare fence is completed before it opens.
		void rendered().then(async () => {
			if (!isStillCode()) return;
			const completion = bareFenceCompletion();
			if (completion) await completeOnArrival(completion);
			if (offerLanguage) autoOpenLanguage = true;
		});
	}

	// No key brought the caret here, so the completion records it the way a command does.
	const completeOnArrival = editableSurface.command((completion: BareFenceCompletion) =>
		writeCode(completion.text, completion.caretAfter, 'complete-fence', 'repair')
	);

	interface BareFenceCompletion {
		text: string;
		caretAfter: number;
	}

	/** A fence with no body line has nowhere for a caret, so it is written as opener, one empty
	 *  body line and closer, with the caret on that line. Null when the fence has a body. */
	function bareFenceCompletion(): BareFenceCompletion | null {
		if (!el) return null;
		const meta = metadataOf(node, 'fencedCode');
		const slice = sliceFencedCode(node);
		const text = getDisplayText();
		const ending = editableSurface.lineEnding();
		if (!meta.closed) {
			if (!isBlankText(slice.body)) return null;
			const closer = meta.fenceMarker.repeat(meta.fenceLength);
			return { text: text + ending + ending + closer, caretAfter: text.length + ending.length };
		}
		if (slice.body !== '') return null;
		const openerLength = slice.openerLine.length;
		return {
			text: text.slice(0, openerLength) + ending + text.slice(openerLength),
			caretAfter: openerLength
		};
	}

	// A refused write reports nothing copied.
	const copyBody = (): Promise<boolean> => copyBlockToClipboard({ text: bodyText() });

	// What the language chip writes: the opener's info string, through the surface's write so the
	// fence rule runs over it, kept apart so no typing on either side joins its undo entry.
	function commitLanguage(info: string): void {
		// Unchanged or refused bytes close the field without writing. The field starts from the
		// trimmed info, so comparing fence bytes alone would let a bare Enter respell padding.
		if (info === infoString) {
			returnCaretToBody();
			return;
		}
		const display = getDisplayText();
		const written = writeFenceInfo(display, info, fenceShapeOf(node));
		const bodyStart = clampCaretToBody(node, 0);
		if (written !== null && written !== display) {
			void editableSurface.writeText({
				text: written,
				caretAfter: bodyStart,
				intent: 'command',
				history: 'entry',
				mode: 'authored',
				source: 'language',
				// The caret is in the language field, so undo returns it to the body start.
				sessionAnchor: bodyStart
			});
		}
		returnCaretToBody();
	}

	/** Puts the caret at the body start after the side gutter closes; not `focus(0)`, which on an
	 *  unclosed fence sits before the backticks. */
	function returnCaretToBody(): void {
		// The caret goes through the pending field the render effect reads: a bare `focus()` after
		// a render races the commit's re-render, which replaces every child and loses the caret.
		el?.focus({ preventScroll: true });
		void rendered().then(() => {
			if (!isStillCode()) return;
			// Read the body after the commit lands: a new language lengthens the opener, so an
			// offset taken before the commit would put the caret inside the info string.
			const at = bodyWindow(node).start;
			pendingCursorOffset = at;
			focus(at);
		});
	}

	// ── Event handlers ────────────────────────────────────────────────────────

	const onInput = editableSurface.onInput;
	const onCompositionEnd = editableSurface.onCompositionEnd;

	// An IME deletes the selection as it starts composing, and its `insertCompositionText` is not
	// cancelable, so with the fence lines hidden the block deletes the body part itself first.
	function onCompositionStart(): void {
		const sel = backend.getRawSelection();
		editableSurface.onCompositionStart();
		if (!sel || sel.start === sel.end || fenceLinesShown) return;
		const span = editSpan(node, sel, fenceLinesShown);
		const edit = span && computeRangedEdit(getDisplayText(), span, '');
		const caret = edit ? edit.newCursor : clampCaretToBody(node, sel.start);
		// Synchronous, since the IME composes at wherever the caret is once this handler returns.
		if (edit) void writeCode(edit.newText, caret, 'composition-delete');
		else setSelection(caret, caret);
	}

	function onBeforeInput(e: InputEvent): void {
		// A delete the editor decides is `deleteCodeAt`'s, and the fence check sees it only if declined.
		if (!decidedDelete(e) && guardFenceRangedEdit(e)) return;
		const read = readInput(e);
		// A soft keyboard's line break, with no keydown, is the Shift+Enter command; an IME emitting
		// one mid-composition writes nothing.
		if (read.kind === 'break' && !read.paragraph && !editableSurface.composing() && el) {
			e.preventDefault();
			// Input, not a key, so it asks for the selection's removal itself.
			editableSurface.afterSelectionRemoved(() => runCommand('code.softBreak'));
			return;
		}
		if (editableSurface.composing() || read.kind !== 'insert' || !el) return;
		const data = e.data;
		if (!data || data.length !== 1) return;

		const text = getDisplayText();
		const rawSelection = backend.getRawSelection();
		// A wrap is the one range edit that reaches here; with the fence lines hidden it wraps the body.
		const selOffsets = rawSelection && editSpan(node, rawSelection, fenceLinesShown);
		const offset = selOffsets ? selOffsets.start : (backend.getRaw() ?? 0);

		const meta = metadataOf(node, 'fencedCode');
		const collapsed = !selOffsets || selOffsets.start === selOffsets.end;
		const typedExit = collapsed
			? computeTypedFenceExit({ text, offset, meta, typed: data })
			: { kind: 'none' as const };
		if (typedExit.kind === 'exitWithEdit') {
			e.preventDefault();
			writeExitEdit(typedExit.newText, offset);
			exitDownward();
			return;
		}

		// A marker run is syntax, not code: a backtick typed onto one widens the fence instead.
		if (collapsed && !isInBody(offset)) return;
		const result = computeAutoPair({
			text,
			selection: selOffsets ?? { start: offset, end: offset },
			typed: data,
			unclosedBacktickFence: meta.closed === false && meta.fenceMarker === '`'
		});
		if (!result) return;

		e.preventDefault();
		if (result.kind === 'skip') {
			backend.setRaw(asRawOffset(result.caretOffset), { clamp: 'exact' });
			return;
		}
		if (result.kind === 'wrap') {
			// Both endpoints sit inside the body, so whatever is inserted ahead of the
			// wrap's start moves its end by the same amount.
			const written = writeCode(result.newText, result.selection.start, 'auto-pair');
			selectAfter(written, result.selection, rawSelection ?? result.selection);
		} else {
			void writeCode(result.newText, result.caretOffset, 'auto-pair');
		}
	}

	// ── Fence-crossing edits ──────────────────────────────────────────────────

	/** The one check for every browser edit that rewrites a range here. With the fence lines
	 *  hidden, the block writes the edit over its `editSpan` itself. */
	function guardFenceRangedEdit(e: InputEvent): boolean {
		if (editableSurface.composing() || !el || fenceLinesShown) return false;
		const range = pendingEditRange(e);
		if (!range) return false;
		const span = editSpan(node, range, fenceLinesShown);
		if (wrapsBody(e, range, span)) return false;
		// Chromium's own replace of a range opening on a highlighted token also removes the hidden
		// opener. Its delete of a line's last character takes the hidden fence line beside it too.
		if (spanKeepsRange(range, span) && !replacesRange(e, range) && !deletes(e)) return false;

		e.preventDefault();
		if (!span) return true;
		const insert = rangedEditInsertion(e, span);
		const edit = insert === null ? null : computeRangedEdit(getDisplayText(), span, insert);
		if (edit) void writeCode(edit.newText, edit.newCursor, 'fence-ranged-edit');
		return true;
	}

	function isInBody(offset: number): boolean {
		const body = bodyWindow(node);
		return offset >= body.start && offset <= body.end;
	}

	// A cut's or a drag's own delete belongs to the clipboard or drop handler.
	function deletes(e: InputEvent): boolean {
		return isDeleteInput(e) && !isMoveDelete(e);
	}

	function replacesRange(e: InputEvent, range: RawRange): boolean {
		const kind = readInput(e).kind;
		return (kind === 'insert' || kind === 'replace') && range.start !== range.end;
	}

	/** A bracket or quote typed over a range wraps it (the auto-pair path), unless the range
	 *  holds no body at all. */
	function wrapsBody(e: InputEvent, range: RawRange, span: RawRange | null): boolean {
		if (readInput(e).kind !== 'insert' || e.data?.length !== 1 || range.start === range.end) {
			return false;
		}
		return getCloserFor(e.data) !== null && span !== null;
	}

	/** The browser's target wins, since a word delete at a collapsed caret reports the word. */
	function pendingEditRange(e: InputEvent): RawRange | null {
		const target = targetRange(e);
		if (target) return backend.rawRangeOf(target);
		const selected = backend.getRawSelection();
		if (selected) return selected;
		const caret = backend.getRaw();
		return caret === null ? null : { start: caret, end: caret };
	}

	/** The text an input type writes over its span, or null to refuse it. A `dataTransfer`
	 *  payload is refused, since it would skip the paste transforms (G4.11). */
	function rangedEditInsertion(e: InputEvent, span: RawRange): string | null {
		const read = readInput(e);
		if (read.kind === 'delete') return '';
		if (read.kind === 'insert') return e.data ?? '';
		if (read.kind !== 'break') return null;
		// The keydown path auto-indents (computeCodeEnter 'normal'), and a mobile or IME
		// insertParagraph is the same gesture arriving without a keydown.
		const indent = read.paragraph ? getLineLeadingWhitespace(getDisplayText(), span.start) : '';
		return editableSurface.lineEnding() + indent;
	}

	async function onKeyDown(e: KeyboardEvent): Promise<void> {
		if (!el) return;

		if ((await handleSharedKeydown(e, sharedCtx)) || editableSurface.isDetached()) return;

		if (wiring.dispatchChord(e, keyTarget)) return;
	}

	// ── Commands ────────────────────────────────────────────────────────

	export const runCommand = editableSurface.command(
		(id: CommandId, _arg?: unknown, run: CommandRun = { afterRemoval: false }): boolean => {
			switch (id) {
				case 'code.newline':
					return codeNewline(run);
				case 'code.softBreak':
					return writeLineBreak('soft');
				case 'code.indent':
					shiftSelection('indent');
					return true;
				case 'code.dedent':
					shiftSelection('dedent');
					return true;
				case 'code.backspace':
					return codeBackspace();
				case 'code.delete':
					return codeDelete();
				default:
					return false;
			}
		}
	);

	const keyTarget = {
		get kind() {
			return node.kind;
		},
		runCommand,
		getPath: () => myPath,
		afterSelectionRemoved
	};

	function codeBackspace(): boolean {
		if (!el || backend.getRawSelection() !== null) return false;
		const offset = backend.getRaw() ?? 0;
		// Offset 0 always leaves the block; so does the body start, where a native Backspace would
		// delete the opener's terminating `\n`. Any other Backspace is `deleteCodeAt`'s.
		const leaves =
			offset === 0 || classifyFenceBoundary({ node, offset, forward: false }).kind === 'exitPrev';
		if (!leaves) return false;
		// At the top of an empty fence the key can only mean the block, so it goes; a fence with a
		// body keeps the step-out, since one keypress must never take code with it.
		if (isBlankText(bodyText())) void blockEdit.deleteBlock(index, 'Backspace');
		else focusActions.moveFocus(index - 1, 'end');
		return true;
	}

	/** A collapsed delete at `caret`: an empty pair goes whole on Backspace, and anything else takes
	 *  what the delete rule names, kept to the body while the fence lines hide. */
	function deleteCodeAt(caret: number, intent: DeleteIntent): DeleteAnswer {
		const text = getDisplayText();
		// Both halves, so the auto-closed companion isn't stranded; a caret inside a backtick fence
		// run reads as a pair, so the pair rule declines there.
		const pairSpan = { start: caret - 1, end: caret + 1 };
		if (
			intent.unit === 'character' &&
			intent.direction === 'backward' &&
			isBetweenEmptyPair(text, caret) &&
			!crossesFenceBoundary(node, pairSpan)
		) {
			void writeCode(text.slice(0, caret - 1) + text.slice(caret + 1), caret - 1, 'pair-delete');
			return 'taken';
		}
		const context = codeUnitContext(caret);
		if (!context) return 'declined';
		const unit = deleteExtent(intent, context);
		const span = unit && editSpan(node, unit, fenceLinesShown);
		const edit = span && computeRangedEdit(text, span, '');
		if (!edit) return 'at-edge';
		void writeCode(edit.newText, edit.newCursor, 'delete');
		return 'taken';
	}

	/** What the code body's delete and its caret keys read at `caret`: the whole raw text, fences
	 *  included, which a write clamps off the lines the mode hides. */
	function codeUnitContext(caret: number): DeleteContext | null {
		if (!el) return null;
		return unitContextAt({
			el,
			text: getDisplayText(),
			caret,
			bounds: null,
			lineRead: caretWriter
		});
	}

	function codeDelete(): boolean {
		if (!el || backend.getRawSelection() !== null) return false;
		const offset = backend.getRaw() ?? 0;
		if (classifyFenceBoundary({ node, offset, forward: true }).kind === 'exitNext') {
			// The root's forward asymmetry (past-end appends a paragraph) would strand a
			// spurious block here, so suppress the append; no-op at the true doc end.
			focusActions.moveFocus(index + 1, 'start', { append: false });
			return true;
		}
		return false;
	}

	// The browser's insertParagraph adds <div>/<br> elements that don't affect
	// textContent, so the CST never sees the edit; Enter goes through the CST instead.
	function codeNewline(run: CommandRun): boolean {
		if (!el) return false;
		// The completion and the exits answer Enter on an empty line, and a removal's empty line
		// isn't one: a break over a selection only breaks.
		if (!run.afterRemoval && (completeBareFence() || exitFence())) return true;
		return writeLineBreak('normal');
	}

	function completeBareFence(): boolean {
		// Source mode paints the markers and never completes a bare fence on focus, so Enter is
		// where it happens there; the marker-hiding modes did it as the caret arrived.
		const completion = bareFenceCompletion();
		if (!completion) return false;
		void writeCode(completion.text, completion.caretAfter, 'complete-fence');
		if (infoString === '' && !readOnly && !languageOffered) {
			languageOffered = true;
			void rendered().then(() => {
				autoOpenLanguage = true;
			});
		}
		return true;
	}

	function exitFence(): boolean {
		// Read live: a command dispatched from another block arrives with no input event here.
		const offset = backend.getRaw() ?? 0;
		const text = getDisplayText();
		const meta = metadataOf(node, 'fencedCode');
		const exit = computeFenceExit({ text, offset, meta });
		if (exit.kind === 'closeAndExit') {
			closeUnclosedFenceAndDescend(exit.newText, offset);
			return true;
		}
		if (exit.kind !== 'none') {
			if (exit.kind === 'exitWithEdit') writeExitEdit(exit.newText, offset);
			exitDownward();
			return true;
		}
		return false;
	}

	/** A line break at the caret, clamped out of the fence lines. A selection is already gone: the
	 *  command dispatch removes it for Enter, and the soft break asks for its removal. */
	function writeLineBreak(mode: 'normal' | 'soft'): boolean {
		const text = getDisplayText();
		const at = clampEnterOffsetToBody(node, backend.getRaw() ?? 0);
		const ending = editableSurface.lineEnding();
		// Electric indent: between an empty bracket pair, expand into three lines with an
		// extra indent on the middle. Quote pairs stay inline.
		if (mode === 'normal' && isBetweenEmptyBracketPair(text, at)) {
			const indent = getLineLeadingWhitespace(text, at);
			const inner = indent + ELECTRIC_INDENT_UNIT;
			const newText = text.slice(0, at) + ending + inner + ending + indent + text.slice(at);
			void writeCode(newText, at + ending.length + inner.length, 'enter');
			return true;
		}
		const selection = { start: at, end: at };
		const enter = computeCodeEnter({ display: text, selection, mode, ending });
		void writeCode(enter.newText, enter.newCursor, mode === 'normal' ? 'enter' : 'soft-break');
		return true;
	}

	// Leaving a closed fence with Enter stays inside the fence's own container (the next sibling,
	// or a new paragraph there), so a nested last child keeps the caret inside.
	function exitDownward(): void {
		const container = myPath.length > 1 ? nodeAt(getDoc(), myPath.slice(0, -1)) : null;
		const isNestedLastChild = !!container?.children && index === container.children.length - 1;
		if (isNestedLastChild) blockEdit.descendToBody(index);
		else focusActions.moveFocus(index + 1, 'start');
	}

	// Leaving an unclosed fence downward writes its closer, which stops a save and reload from
	// absorbing the blocks below into it. Closer and new paragraph land as one commit.
	function closeUnclosedFenceAndDescend(closedDisplay: string, caretBefore: number): void {
		const meta = metadataOf(node, 'fencedCode');
		const lineEnding = editableSurface.lineEnding();
		const closedFence: CstNode = {
			kind: 'fencedCode',
			leadingTrivia: '',
			raw: closedDisplay + lineEnding,
			metadata: { ...meta, closed: true }
		};
		// The paragraph's own line takes the ending the closer above got; the commit's fix-up
		// gives it the blank line above.
		const paragraphBelow = emptyParagraph('', lineEnding);
		void blockEdit.replaceBlock(
			index,
			[closedFence, paragraphBelow],
			{ replacementIndex: 1, offset: 0 },
			{ snapshotOffset: caretBefore }
		);
	}

	void ({
		editable,
		focusable,
		focus,
		parkCaret,
		getCursorOffset,
		focusAtColumn,
		preparePaste,
		runCommand,
		afterSelectionRemoved
	} satisfies BlockComponent);

	function currentRange(): { start: number; end: number } {
		if (!el) return { start: 0, end: 0 };
		const sel = backend.getRawSelection();
		if (sel) return sel;
		const cursor = backend.getRaw() ?? 0;
		return { start: cursor, end: cursor };
	}

	// `el` is checked only because `currentRange()` reads the DOM selection through it.
	function shiftSelection(direction: 'indent' | 'dedent'): void {
		if (!el) return;
		const before = currentRange();
		const result = shiftCodeLines(node, before, direction);
		if (!result) return;
		const written = writeCode(result.text, result.selection.start, 'indent');
		// Both endpoints sit inside the body, so an escalation inserting at the opener
		// run moves them by the same delta.
		if (result.selection.start !== result.selection.end)
			selectAfter(written, result.selection, before);
	}

	// ── Pointer + clipboard ─────────────────────────────────────────────

	function onPointerDown(e: PointerEvent): void {
		void crossBlock.handlePointerDown(e);
	}

	function removeRange(range: RawRange, source: string): ContentWrite | null {
		const span = editSpan(node, range, fenceLinesShown);
		const edit = span && computeRangedEdit(getDisplayText(), span, '');
		return edit && writeCode(edit.newText, edit.newCursor, source, 'command');
	}

	const clipboard = editableSurface.clipboard({
		removeRange: (range: RawRange) => void removeRange(range, 'cut'),
		// A paste is refused where typing is.
		pasteRange: (selection) => editSpan(node, selection ?? { start: 0, end: 0 }, fenceLinesShown)
	});
	const { onCopy, onCut } = clipboard;

	export function preparePaste() {
		return clipboard.preparePaste();
	}
</script>

<div
	bind:this={el}
	class="code-block"
	contenteditable={readOnly ? 'false' : 'true'}
	{...editableSurface.attributes(null)}
	spellcheck="false"
	oninput={onInput}
	onfocus={onSurfaceFocus}
	onkeydown={editableSurface.onKeyDown}
	onbeforeinput={editableSurface.onBeforeInput}
	oncopy={onCopy}
	oncut={onCut}
	onpointerdown={onPointerDown}
	oncompositionstart={onCompositionStart}
	oncompositionend={onCompositionEnd}
></div>
<!-- Beside the editable element, never inside it: the render effect replaces that element's
	children on every commit, and the offset traversal would count the gutter's text. -->
{#if showRail}
	<CodeBlockRail
		info={infoString}
		activation={activePlugins}
		editable={!readOnly}
		autoOpen={autoOpenLanguage}
		onCommit={commitLanguage}
		onCancel={(returnCaret) => returnCaret && returnCaretToBody()}
		onRun={onRunCode() ? () => onRunCode()?.(runRequest()) : undefined}
		onCopy={copyBody}
		menuItems={codeMenuItems() ? () => codeMenuItems()?.(runRequest()) ?? [] : undefined}
		{menuPresence}
		openDraft={(spec) => drafts.open(spec, myPath)}
	/>
{/if}

<style>
	/* A recessed slab rather than an outlined field: the fill carries the block and the
	   border only closes its edge, so a page of prose reads code as a surface it sits on. */
	.code-block {
		width: 100%;
		outline: none;
		padding: 14px 16px;
		font-family: var(--font-code, ui-monospace, monospace);
		font-size: 0.9em;
		line-height: 1.55;
		background: var(--color-bg-secondary);
		border: 1px solid transparent;
		border-radius: var(--radius-surface, 8px);
		color: inherit;
		white-space: pre;
		overflow-x: auto;
		overflow-y: hidden;
		tab-size: 4;
		box-sizing: border-box;
		min-height: 1.4em;
		transition: border-color 120ms ease-out;
	}

	/* The caret is the primary focus signal inside the box; the border only warms, so a
	   click into code does not flash a heavy ring across the page. */
	/* Focus lives in the gutter's search field while the picker is open, outside this element,
	   so the block would otherwise drop its focused look mid-interaction. */
	.code-block:focus,
	.code-block:has(~ :global(.code-rail-open)) {
		border-color: var(--color-border);
	}

	@media (prefers-reduced-motion: reduce) {
		.code-block {
			transition: none;
		}
	}
</style>
