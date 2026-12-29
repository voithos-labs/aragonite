<script lang="ts">
	import { imeOwnsInput } from '../../../browser/composition';
	import type { CaretClamp } from '../../../browser/caret-writer';
	import { getContext, onDestroy, untrack } from 'svelte';
	import {
		type AmbientPrefix,
		type BlockComponent,
		type StickyColumnDirection,
		type TitleRowLook
	} from '../../../block-component';
	import { defaultPrefixIndent } from '../marker-prefix';
	import type { DocumentView, NodeView } from '../../../core/node-views';
	import { LIST_CONTEXT_KEY } from '../../../editor-keys';
	import type { IndexedDecoration } from '../../../decorations/buckets';
	import type { ReplaceDecoration, WidgetDecoration } from '../../../decorations/types';
	import { getContentRange, isProseKind, structuralSuffix } from '../../../core/inline';
	import { devWarn } from '@voithos-labs/aragonite/dev-checks';
	import { resolvedInlineContent } from '../../../core/inline/inline-cache';
	import { trimTrailingLineEnding } from '../../../core/lines';
	import { FALLBACK_CONTENT_WIDTH } from '../../../windowing/typography-estimates';
	import { inlineMarkForCommand } from '../../../schema/inline-construct-policy';
	import { demoteEmptyAtxHeading, hardBreakAt, insertLiteralTab, isLeftOf } from './text-keydown';
	import {
		demoteToParagraph,
		headingLevelOf,
		headingWrite,
		type TextEditResult
	} from '../../../tree-operations/heading-level';
	import { holdsHardBreak, tryGetBlockKindDescriptor } from '../../../schema/block-kind-descriptor';
	import { isReservedChromeChild } from '../../../schema/reserved-chrome';
	import { blockNodeAt } from '../../../tree-operations/node-primitives';
	import { readAsOpened } from '../../../schema/opened-reading';
	import { createTextClipboard } from './text-clipboard';
	import { pictureIn } from '../../image/widget-dom';
	import { createInlineCommands } from './inline-commands';
	import { createTypedInput } from './typed-input';
	import { createTextRender } from './text-render';
	import { createWidgetInteraction } from './widget-interaction';
	import type { LandsRestoredCaret } from '../../../selection/restored-caret';
	import { createEdgePolicyDispatch } from './edge-policy-dispatch';
	import { createEdgeStep } from './edge-step';
	import { createEnclosedEdge } from './enclosed-edge';
	import { createTypedPlacement } from './edge-seat';
	import {
		takeBackOpenLine,
		handlePendingBreakKey,
		type PendingBreakKeyDeps
	} from './pending-break-keys';
	import { storedAsAt } from '../../../tree-operations/stored-as';
	import { createCompositionSeat } from './composition-seat';
	import { createConstructReveal } from './construct-reveal';
	import { handleSharedKeydown } from '../../../selection/shared-keydown';
	import { rawSelectionIn, caretOnPendingBreakLine } from '../../../browser/selection-read';
	import { createEditableSurface, consumePendingRestore } from '../editable/editable-surface';
	import { selectionRemover } from '../editable/surface-write';
	import { wireSurfaceContexts, useParkFocusOnUnmount } from '../editable/surface-wiring.svelte';
	import { readContent } from '../../../browser/block-text';
	import { readInput } from '../../../browser/input';
	import { revealsNoMarkers } from '../../../browser/painted';
	import { createSurfaceBackend } from '../editable/surface-backend';
	import { type CommandId } from '../../../schema/commands';
	import type { CommandRun } from '../../../schema/block-commands';
	import { planTypedCompletion } from '../../../editor-actions/enter-completion';
	import {
		perfEnabled,
		recordBlockRender,
		markKeystrokeStart,
		markKeystrokeSettle
	} from '../../../perf/instruments';
	import {
		tracePendingCursorSet,
		tracePendingCursorConsume
	} from '../../../debug/interaction-trace';

	let {
		node,
		index,
		myPath = [],
		blockClass = 'paragraph-block',
		sourceAtCaret = false,
		ambientPrefix = '',
		titleRow = undefined
	}: {
		node: NodeView;
		index: number;
		myPath?: number[];
		blockClass?: string;
		// Shows the block's markers while the caret is in it, in a mode that hides them.
		sourceAtCaret?: boolean;
		ambientPrefix?: AmbientPrefix;
		titleRow?: TitleRowLook;
		// Accepted so the props match `BlockComponentProps`: this block reads the document
		// from its own context, and binding here would shadow the global `document`.
		document?: DocumentView;
	} = $props();

	const ambientPrefixText = $derived(
		typeof ambientPrefix === 'string' ? ambientPrefix : ambientPrefix.text
	);
	// The hanging indent the prefix's marker fills (editor.css): what a prefix that draws itself,
	// such as the task checkbox, declares, or its text's default.
	const ambientIndent = $derived(
		(typeof ambientPrefix === 'string' ? undefined : ambientPrefix.indent) ??
			defaultPrefixIndent(ambientPrefixText)
	);

	const wiring = wireSurfaceContexts();
	const {
		focusActions,
		controller,
		caretMemory,
		caretWriter,
		selection,
		getDoc,
		getEditorRoot,
		events: editorEvents,
		reading
	} = wiring.deps;
	const { grammar } = reading;
	// Made per gesture, never derived: a derived value would subscribe the block to the tree.
	const storedAs = () => storedAsAt(getDoc(), myPath, reading);
	// Present inside a list item, whose ListItemBlock owns Tab-as-indent.
	const listContext = getContext(LIST_CONTEXT_KEY);
	const {
		autoPairs,
		linkCard,
		inlineMenuCombobox,
		decorations: decorationEngine,
		shownSource,
		drawnCaret,
		presses,
		textMoves
	} = wiring.services;
	const ownPairs = autoPairs.forBlock();

	const {
		resolveImageUrl,
		imageCrossOrigin,
		resolveLinkUrl,
		imageLoadPolicy,
		brokenImageUrls: brokenUrlCache,
		theme: getTheme,
		activationClick,
		browserSpellcheck
	} = wiring.policies;
	const readOnly = $derived(reading.mode() === 'reading');
	// Only live mode: the preview modes show the caret's block as its source.
	const hidesName = $derived(!!titleRow?.oneName && reading.mode() === 'live');
	const combobox = $derived(inlineMenuCombobox(myPath));

	// A shared constant keeps an empty decoration list out of the render key.
	const NO_ISLANDS: readonly IndexedDecoration<WidgetDecoration | ReplaceDecoration>[] = [];
	let el: HTMLDivElement | undefined = $state();
	/** Cursor offset to restore after the next $effect render. Null = don't touch cursor. */
	let pendingCursorOffset = $state<number | null>(null);
	// The drawn caret holds the widget edge a click meant under this block's own key, which survives
	// the click-to-keydown gap where Chromium clears the caret beside a non-editable widget.
	const widgetEdgeOwner = {};
	const holdWidgetEdge = (offset: number | null) =>
		drawnCaret.armWidgetEdge(widgetEdgeOwner, offset);

	// The one place a pending cursor is written, tagged so the interaction trace names
	// which gesture set the restore; the render effect reads and clears it.
	function setPendingCursorOffset(offset: number | null, source: string): void {
		tracePendingCursorSet(source, offset);
		pendingCursorOffset = offset;
	}

	const cursor = createSurfaceBackend({
		getEl: () => el ?? null,
		caretWriter,
		getSnapTarget: () => drawnCaret.widgetEdgeFor(widgetEdgeOwner),
		// A block removed with the focus asks as it blurs, too late to read its path.
		holdsWidget: () => selection.widget !== null && selection.widgetIn(myPath) !== null
	});

	const edgeStep = createEdgeStep({
		getEl: () => el ?? null,
		getRaw: () => node.raw,
		getInlines: () => resolvedInlineContent(node, reading),
		// On the line a pending break opened, the caret is at no construct's edge.
		getCaret: () =>
			pendingBreak.at() !== null || cursor.getRawSelection() ? null : cursor.getRaw(),
		isReading: () => readOnly,
		reading,
		caretMemory,
		caretWriter,
		stopMoved: () => enclosedEdge.show()
	});
	const enclosedEdge = createEnclosedEdge({
		getEl: () => el ?? null,
		getNode: () => node,
		getInlines: () => resolvedInlineContent(node, reading),
		getCaret: () => (cursor.getRawSelection() ? null : cursor.getRaw()),
		storedAs,
		reading,
		caretMemory,
		writeText: (write) => writeText(write)
	});
	const typedPlacement = createTypedPlacement({
		getEl: () => el ?? null,
		getNode: () => node,
		reading,
		caretMemory,
		heldSpace: () => editableSurface.heldSpace,
		ownPairs
	});
	// Set on the block's first focus: until then a render has no shown marker to re-apply.
	let caretHasEntered = false;
	// The block as the caret last stood in it: a write can put another here and land the caret elsewhere.
	let caretStoodIn: NodeView | null = null;

	const compositionSeat = createCompositionSeat({
		getNode: () => node,
		getRawSelection: () => cursor.getRawSelection(),
		storedAs
	});

	const editableSurface = createEditableSurface({
		...wiring.deps,
		getEl: () => el ?? null,
		showsSource: () => widgetInteraction.isRevealing(),
		backend: cursor,
		landCaret,
		getNode: () => node,
		getLabel: () => titleRow?.label,
		getMyPath: () => myPath,
		getIndex: () => index,
		requestCaret: (at, { source }) => setPendingCursorOffset(at, source),
		ownPairs,
		getFocusOffset: cursor.getFocusOffset,
		getTextLen: () => caretReach(),
		stepEdge: edgeStep.step,
		inlineUnits: () => edgeDispatch.inlineUnits,
		readBack,
		repaint: () => textRender.render({ forceRebuild: true }),
		compositionSeat,
		placement: typedPlacement,
		getInlines: () => resolvedInlineContent(node, reading),
		inputPrelude: () => {
			markKeystrokeStart();
			holdWidgetEdge(null);
		},
		widgetEdgeOwner,
		handleKeydown: onKeyDown,
		handleBeforeInput: onBeforeInput,
		deleteAtCaret: (caret, intent) =>
			takeBackOpenLine(pendingBreakKeyDeps) ? 'taken' : edgeDispatch.deleteAtCaret(caret, intent),
		deleteBeside: (caret, direction) => edgeDispatch.deleteBeside(caret, direction),
		unitContext: (caret) => edgeDispatch.unitContext(caret),
		inputOverWidget: (e) => widgetInteraction.inputOverSelected(e),
		typedInsert: {
			widgetBeside: (caret) => edgeDispatch.typing.widgetBeside(caret),
			widgetClosesAt: (caret) => edgeDispatch.typing.widgetClosesAt(caret),
			typeAt: (caret, text) => edgeDispatch.typing.typeAt(caret, text)
		},
		commandTarget: () => keyTarget,
		removeSelection: (range) => removeSelection(range)
	});
	const { writeText, blockEdit, pendingBreak } = editableSurface;
	const removeSelection = selectionRemover({
		getNode: () => node,
		storedAs,
		afterSourceCommit: (run) => commands.afterSourceCommit(run),
		showsSource: () => widgetInteraction.isRevealing(),
		writeText
	});
	export const afterSelectionRemoved = editableSurface.afterSelectionRemoved;
	export function openBreak(lines: number): boolean {
		if (!holdsHardBreak(node.kind)) return false;
		setPendingCursorOffset(editableSurface.openBreakAtEnd(lines), 'hard-break');
		return true;
	}

	const crossBlock = editableSurface.crossBlock;
	const sharedCtx = editableSurface.sharedCtx;

	const widgetInteraction = createWidgetInteraction({
		storedAs,
		get node() {
			return node;
		},
		get index() {
			return index;
		},
		get myPath() {
			return myPath;
		},
		getEl: () => el ?? null,
		getEditorContentWidth: () => getEditorRoot()?.clientWidth ?? FALLBACK_CONTENT_WIDTH,
		cursor,
		selection,
		caretWriter,
		blockEdit,
		writeText,
		focusActions,
		setSnapTarget: holdWidgetEdge,
		setPendingCursor: (offset) => setPendingCursorOffset(offset, 'widget'),
		ownsRange: () => selection.ownsRange,
		shownSource,
		renderedWidgets: () => textRender.renderedWidgets(),
		caretMemory,
		pinClickSide: edgeStep.pinClickSide,
		textMoves,
		activationClick,
		commandOf: (e) => wiring.resolveChord(e, node.kind),
		runChord: (chord) => wiring.runChord(chord, keyTarget),
		get reading() {
			return reading;
		}
	});
	onDestroy(widgetInteraction.dispose);

	// After `widgetInteraction`, because a clipboard edit hides a shown source before it
	// touches the CST.
	const clipboardHandlers = createTextClipboard({
		storedAs,
		get node() {
			return node;
		},
		get index() {
			return index;
		},
		get myPath() {
			return myPath;
		},
		surface: editableSurface,
		selection,
		setPendingCursor: (offset) => setPendingCursorOffset(offset, 'clipboard'),
		removeSelection,
		foldRevealBeforeMutation: () => widgetInteraction.foldRevealBeforeMutation(),
		get reading() {
			return reading;
		},
		pictureAt: (sourceStart) => pictureIn(el, sourceStart)
	});

	const commands = createInlineCommands({
		getEl: () => el ?? null,
		get node() {
			return node;
		},
		get index() {
			return index;
		},
		get path() {
			return myPath;
		},
		reading,
		cursor,
		selection,
		widgets: widgetInteraction,
		surface: editableSurface,
		controller,
		linkCard,
		formatText: () => ({ display: getDisplayText(), content: getContentRange(node) }),
		setSelection: (start, end) => setSelection(start, end)
	});

	const typedInput = createTypedInput({
		get node() {
			return node;
		},
		cursor,
		storedAs,
		widgets: widgetInteraction,
		placement: typedPlacement,
		caretMemory,
		hiddenRunAt: edgeStep.hiddenRunAt,
		reading,
		ownPairs,
		writeText,
		text: () => getDisplayText(),
		content: () => getContentRange(node),
		completesLine
	});

	function completesLine(caret: number): boolean {
		return planTypedCompletion(node, caret, grammar, editableSurface.lineEnding()) !== null;
	}

	// Showing markers in preview-inline mode: CSS classes only, no keys intercepted.
	const constructReveal = createConstructReveal({
		get node() {
			return node;
		},
		get reading() {
			return reading;
		},
		getEl: () => el ?? null,
		caretFocus: () => cursor.getFocusOffset(),
		ownsRange: () => selection.ownsRange,
		textMoves,
		caretWriter
	});

	// Every caret-edge key goes through this one dispatch (G4.12); entering a widget stays in
	// `widgetInteraction.enterWidget`.
	const edgeDispatch = createEdgePolicyDispatch({
		get node() {
			return node;
		},
		get index() {
			return index;
		},
		get containerParent() {
			return blockNodeAt(getDoc(), myPath.slice(0, -1));
		},
		get reading() {
			return reading;
		},
		getEl: () => el ?? null,
		storedAs,
		hasIslands: () =>
			decorationEngine ? decorationEngine.paintOf(node, myPath).islands.length > 0 : false,
		getRawSelection: () => cursor.getRawSelection(),
		writeText,
		completeMarker: () => void blockEdit.completeMarker(index),
		setSnapTarget: holdWidgetEdge,
		isRevealing: () => widgetInteraction.isRevealing(),
		enterWidget: (widget, fromTrailingEdge) =>
			widgetInteraction.enterWidget(widget, fromTrailingEdge),
		isReading: () => readOnly,
		caretWriter,
		enclosedEdge
	});

	const textRender = createTextRender({
		get el() {
			return el ?? null;
		},
		get node() {
			return node;
		},
		get ambientPrefix() {
			return ambientPrefix;
		},
		get ambientPrefixText() {
			return ambientPrefixText;
		},
		getDisplayText: () => getDisplayText(),
		pendingBreakLines: () => pendingBreak.lines(),
		resolveImageUrl,
		imageCrossOrigin,
		resolveLinkUrl,
		get imageLoadPolicy() {
			return imageLoadPolicy();
		},
		reading,
		getTheme,
		activationClick,
		ownWidgets: wiring.ownWidgets(
			() => node,
			() => myPath
		),
		get islands() {
			return decorationEngine ? decorationEngine.paintOf(node, myPath).islands : NO_ISLANDS;
		},
		brokenUrlCache,
		reportRenderError: (error) =>
			editorEvents?.emit('error', { origin: 'render', error, context: { path: myPath } }),
		caretWriter,
		shownSource: () => shownSource.rangeIn(myPath, node),
		hidesName: () => hidesName
	});

	$effect(() => () => textRender.dispose());

	// ── BlockComponent interface ────────────────────────────────────────

	export const editable = true;
	export const focusable = true;

	export const focus = editableSurface.surface.focus;
	export const parkCaret = editableSurface.surface.parkCaret;
	export function focusAtColumn(x: number, from: StickyColumnDirection): void {
		editableSurface.surface.focusAtColumn(x, from);
		enclosedEdge.arrivedAtColumn();
	}
	export const getCursorOffset = editableSurface.surface.getCursorOffset;
	export const getSelectedText = editableSurface.surface.getSelectedText;
	export const setSelection = editableSurface.surface.setSelection;
	export const measurePartialRects = editableSurface.surface.measurePartialRects;
	export const typeText = editableSurface.surface.typeText;
	export const holdInsertion = editableSurface.caret.holdInsertion;

	export function isVerticallyTransparent(): boolean {
		return widgetInteraction.isVerticallyTransparent();
	}

	export function enterEdgeWidget(side: 'start' | 'end'): boolean {
		return widgetInteraction.enterEdgeWidget(side);
	}

	export const claimRootClipboard = clipboardHandlers.claimRootClipboard;
	export const preparePaste = clipboardHandlers.preparePaste;

	export const readSnapAtPoint = widgetInteraction.readSnapAtPoint;

	function caretReach(): number {
		return getDisplayText().length;
	}

	export const caretBounds = editableSurface.surface.caretBounds;
	export const stopFrom = editableSurface.surface.stopFrom;

	/** The structural bytes this key gives up before any merge: a declared kind's, in a mode
	 *  that draws none of them. Null everywhere else, and the merge below takes the key. */
	function demoteBeforeMerge(offset: number): TextEditResult | null {
		if (!el || !revealsNoMarkers(el)) return null;
		if (tryGetBlockKindDescriptor(node.kind)?.contentStartBackspace !== 'demote-first') return null;
		return demoteToParagraph(node.raw, getContentRange(node), offset);
	}

	/** At the end of the text's line the break waits for the next insertion to write it; anywhere
	 *  else it writes its bytes now. A title row holds one line, so it takes none. */
	function writeHardBreak(offset: number, run: CommandRun): void {
		const owner = blockNodeAt(getDoc(), myPath.slice(0, -1));
		if (owner && isReservedChromeChild(owner, index)) return;
		const content = getContentRange(node);
		// One line of text gets the line Enter makes instead of a stray backslash.
		if (
			tryGetBlockKindDescriptor(node.kind)?.singleLine ||
			offset < content.start ||
			offset > content.end
		) {
			blockEdit.splitBlock(index, offset, run);
			return;
		}
		// A caret in front of a hidden closer at the end is at the end too: nothing paints past it.
		if (offset >= Math.min(content.end, caretBounds().end)) {
			// Asked of the write gate, so no line opens where its insertion would be refused.
			if (!controller.admitsGesture('hardBreak')) return;
			// The insertion that writes the break starts its own undo entry.
			controller.flushDebouncedCheckpoint();
			setPendingCursorOffset(editableSurface.openBreakAtEnd(1), 'hard-break');
			return;
		}
		const ending = editableSurface.lineEnding();
		const { newRaw, caretOffset } = hardBreakAt(
			node,
			offset,
			owner ?? undefined,
			ending,
			storedAs()
		);
		const write = blockEdit.updateBlockContent(
			index,
			newRaw,
			'authored',
			'entry',
			offset,
			caretOffset
		);
		if (write.admitted) setPendingCursorOffset(write.caret, 'hard-break');
	}

	type SplitCommand = { applies: () => boolean; perform: () => void };

	/** Split so hiding a shown source fits between the halves: `applies` reads only the DOM, and
	 *  `perform` reads `node.raw`, valid only after the source is hidden. */
	function blockCommand(
		id: CommandId,
		arg: unknown,
		offset: number,
		selected: { start: number; end: number } | null,
		run: CommandRun
	): SplitCommand | null {
		const always = (perform: () => void) => ({ applies: () => true, perform });
		switch (id) {
			case 'block.split':
				return always(() => blockEdit.splitBlock(index, offset, run));
			case 'chrome.descendToBody':
				return always(() => blockEdit.descendToBody(index));
			case 'block.hardBreak':
				return always(() => writeHardBreak(offset, run));
			case 'block.insertTab':
				return {
					// Inside a list item Tab is the list's indent, so decline and let it bubble.
					applies: () => !listContext,
					// A literal tab, because the browser default moves focus out of the editor.
					// The key types its own character, so its write is typing's.
					perform: () => {
						const tabbed = insertLiteralTab(getDisplayText(), offset);
						void writeText({
							...tabbed,
							intent: 'typed',
							history: 'join-typing',
							mode: 'authored',
							source: 'insert-tab'
						});
					}
				};
			case 'block.mergePrev':
				return {
					// At or before, not equal: a caret can still be placed at an offset the DOM
					// traversal moves forward, and a strict test would make the key do nothing.
					applies: () => offset <= caretBounds().start && cursor.getRawSelection() === null,
					perform: () => {
						const demoted = demoteBeforeMerge(offset);
						if (!demoted) return void blockEdit.mergeWithPrevious(index);
						const write = blockEdit.updateBlockContent(
							index,
							demoted.newRaw,
							'literal',
							'entry',
							offset,
							demoted.caretOffset
						);
						if (write.admitted) setPendingCursorOffset(write.caret, 'demote');
					}
				};
			case 'block.mergeNext':
				return {
					applies: () => offset >= caretBounds().end && cursor.getRawSelection() === null,
					perform: () => void blockEdit.mergeWithNext(index)
				};
			case 'link.openCard':
				// Consumed whether or not a card opens: `reservedChords()` reports Mod+K as the editor's,
				// and the browser default (Ctrl+K kills a line) would surprise the host.
				return always(() => commands.enterLinkCard(cursor.getRawSelection()));
			case 'heading.cycle':
				return {
					applies: () => true,
					perform: () => {
						const parent = blockNodeAt(getDoc(), myPath.slice(0, -1));
						const cycled = headingWrite(node, parent, index, headingLevelOf(arg), offset);
						if (!cycled) return;
						if (cycled.replacesBlock) {
							const heading = readAsOpened(cycled.newRaw, { grammar, scope: 'fragment' }).children;
							const focus = { replacementIndex: 0, offset: cycled.caretOffset };
							void blockEdit.replaceBlock(index, heading, focus, { snapshotOffset: offset });
							return;
						}
						const write = blockEdit.updateBlockContent(
							index,
							cycled.newRaw,
							'literal',
							'entry',
							offset,
							cycled.caretOffset
						);
						if (write.admitted) setPendingCursorOffset(write.caret, 'heading-cycle');
					}
				};
			default: {
				// The format chords come from the policy table: a construct that declares a mark names
				// the command that toggles it, so a new markable kind needs no branch here.
				const marked = inlineMarkForCommand(id);
				return marked === null
					? null
					: always(() =>
							commands.toggleFormat(marked.kind, selected ?? { start: offset, end: offset })
						);
			}
		}
	}

	export const runCommand = editableSurface.command(
		(id: CommandId, arg?: unknown, run: CommandRun = { afterRemoval: false }): boolean => {
			// Read live: a command dispatched from another block arrives with no input event here.
			const offset = cursor.getRaw() ?? 0;
			const command = blockCommand(id, arg, offset, cursor.getRawSelection(), run);
			if (!command || !command.applies()) return false;
			commands.perform(id, command.perform, offset);
			return true;
		}
	);

	export const afterSourceCommit = commands.afterSourceCommit;
	export const isCommandActive = commands.isCommandActive;
	export const canRunCommand = commands.canRunCommand;

	const keyTarget = {
		get kind() {
			return node.kind;
		},
		runCommand,
		getPath: () => myPath,
		afterSourceCommit,
		afterSelectionRemoved
	};

	function landCaret(offset: number, clamp: CaretClamp): void {
		caretStoodIn = node;
		widgetInteraction.restoreCaret(offset, clamp);
		if (clamp === 'reachable') enclosedEdge.arrived(offset);
	}

	export function landRestoredCaret(offset: number): void {
		landCaret(offset, 'reachable');
	}
	void ({ landRestoredCaret } satisfies LandsRestoredCaret);

	void ({
		editable,
		focusable,
		focus,
		parkCaret,
		getCursorOffset,
		focusAtColumn,
		isVerticallyTransparent,
		enterEdgeWidget,
		claimRootClipboard,
		preparePaste,
		readSnapAtPoint,
		runCommand,
		afterSourceCommit,
		afterSelectionRemoved
	} satisfies BlockComponent);

	// ── Content sync ──────────────────────────────────────────────────────

	function getDisplayText(): string {
		return trimTrailingLineEnding(node.raw);
	}

	$effect(() => {
		if (ambientPrefixText && !isProseKind(node.kind)) {
			devWarn(
				'TextEditableBlock',
				`ambientPrefix is prose-only; non-prose kind ${node.kind} received a non-empty ambient prefix, so the ambient marker will not render correctly`
			);
		}

		const t0 = perfEnabled() ? performance.now() : 0;
		// With a restore pending, the code below overwrites the selection, so the render's
		// own caret capture would be wasted.
		textRender.render({
			forceRebuild: pendingCursorOffset !== null,
			carryCaret: pendingCursorOffset === null
		});
		if (perfEnabled()) recordBlockRender(performance.now() - t0, myPath);

		if (pendingCursorOffset !== null) {
			// Restored only while this block has focus: a commit on blur also sets a pending offset,
			// and restoring it would pull the selection back. Cleared either way.
			const applied = consumePendingRestore(el ?? null, pendingCursorOffset, (offset) =>
				landCaret(offset, 'exact')
			);
			tracePendingCursorConsume(pendingCursorOffset, applied);
			pendingCursorOffset = null;
		}
		// A rebuild makes spans with no marker class, so the shown markers are re-applied before paint.
		// Untracked, so the caret's reads never join this effect's dependencies.
		untrack(() => {
			// It reads the selection, which forces a layout: never in a block the caret has not
			// been in, since a fling mounts many.
			if (editableSurface.composing() || !caretHasEntered) return;
			constructReveal.update(true);
			enclosedEdge.show();
		});
		markKeystrokeSettle();
	});

	useParkFocusOnUnmount(() => el ?? null, getEditorRoot);

	// Only clears: a click's snap and the caret writer set the edge, each where it put the caret.
	function clearSnapTargetIfMoved(root: HTMLElement): void {
		const held = drawnCaret.widgetEdgeFor(widgetEdgeOwner);
		if (held === null) return;
		const live = rawSelectionIn(root);
		// With no range there is nothing to compare the edge against, and this function only clears:
		// the gestures that move the caret elsewhere clear it through their own handlers.
		if (!live) return;
		// A range starting outside the block reads null, which no held edge equals.
		if (live.start !== held) holdWidgetEdge(null);
	}

	// The widget edge is cleared even during composition, since an IME caret move invalidates it;
	// the source and marker updates skip composition as `onInput` does.
	$effect(() => {
		const root = el;
		if (!root) return;
		const handler = () => {
			clearSnapTargetIfMoved(root);
			if (editableSurface.composing()) return;
			// The line goes once the caret leaves it, whatever moved the caret.
			if (pendingBreak.at() !== null && !caretOnPendingBreakLine(root)) pendingBreak.end();
			widgetInteraction.foldRevealIfSelectionEscaped();
			constructReveal.update();
			enclosedEdge.show();
		};
		document.addEventListener('selectionchange', handler);
		return () => document.removeEventListener('selectionchange', handler);
	});

	// ── Event Handlers ──────────────────────────────────────────────────

	const onInput = editableSurface.onInput;

	function readBack(caret: number): { text: string; caret: number } {
		return el ? readContent(el, node.raw, structuralSuffix(node), caret) : { text: '', caret };
	}

	// Built once, not per keydown: every typed character passes both key handlers.
	const pendingBreakKeyDeps: PendingBreakKeyDeps = {
		pendingBreak,
		getCaret: () => (cursor.getRawSelection() ? null : cursor.getRaw()),
		getDisplayText,
		opensBreak: (ev) => wiring.resolveChord(ev, node.kind) === 'block.hardBreak',
		writeText,
		requestCaret: (at) => setPendingCursorOffset(at, 'pending-break')
	};
	async function onKeyDown(e: KeyboardEvent): Promise<void> {
		if (editableSurface.isDetached()) return;

		// Ahead of the shared keymap, which takes ArrowLeft at the text's start to the block above.
		if (handlePendingBreakKey(e, pendingBreakKeyDeps)) return;

		// Shows markers only, before any default runs: fast arrows outrun the async
		// `selectionchange` update, and a step against still-hidden markers skips their bytes.
		constructReveal.prepareForKeydown(e);

		// Escape cancels a shown source back to its rendered form; every other key edits the
		// source in the DOM or reaches the commands below, which hide it before writing.
		if ((await widgetInteraction.handleRevealingKeydown(e)) || editableSurface.isDetached()) return;

		// Before `handleSharedKeydown`: no read answers the caret a selected widget keeps, so the
		// shared ArrowLeft branch would read offset 0.
		if ((await widgetInteraction.handleSelectedWidgetKeydown(e)) || editableSurface.isDetached())
			return;

		if ((await handleSharedKeydown(e, sharedCtx)) || editableSurface.isDetached()) return;

		// Every caret-edge construct goes through this one dispatch, keeping contenteditable
		// from corrupting the atomic bytes each stands for.
		if (edgeDispatch.handleKeydown(e, cursor.getRaw())) return;

		if (wiring.dispatchChord(e, keyTarget)) return;
	}

	function onBeforeInput(e: InputEvent): void {
		if (typedInput(e)) return;
		// A soft keyboard's line break, with no keydown, is the Shift+Enter command; the browser's
		// own would put a bare newline in the DOM, and one mid-composition writes nothing.
		const read = readInput(e);
		if (read.kind === 'break' && !read.paragraph) {
			e.preventDefault();
			if (editableSurface.composing() || imeOwnsInput(e)) return;
			// Input, not a key, so it asks for the selection's removal itself.
			editableSurface.afterSelectionRemoved((afterRemoval) =>
				runCommand('block.hardBreak', undefined, { afterRemoval })
			);
			return;
		}
	}

	/** The browser starts no drag from a non-editable inline widget, so the editor paints the range
	 *  itself from the widget's edge on the press's side. */
	function islandPress(e: PointerEvent): { paintSameBlock: boolean; anchorOffset?: number } {
		if (!el || e.button !== 0 || e.shiftKey) return { paintSameBlock: false };
		const anchorOffset = widgetInteraction.islandDragAnchor(e.clientX, e.clientY);
		if (anchorOffset === null) return { paintSameBlock: false };
		return { paintSameBlock: true, anchorOffset };
	}

	function onPointerDown(e: PointerEvent): void {
		if (crossBlock.handlePointerDown(e, islandPress(e))) return;
		holdWidgetEdge(null);
		// A click on a widget that can show its source is this editor's gesture: cancelling the
		// browser's caret default leaves that code as the only writer of the selection.
		if (widgetInteraction.notePress(e)) e.preventDefault();
	}

	function onBlur(e: FocusEvent): void {
		if (el && e.relatedTarget && el.contains(e.relatedTarget as Node)) return;
		// Save an edit to a shown source before the caret is gone.
		widgetInteraction.commitRevealOnBlur();
		pendingBreak.end();
		holdWidgetEdge(null);
		demoteEmptyHeadingOnBlur();
		syncCaretChrome();
	}

	/** The shown markers follow focus as well as the caret: a click out of the window keeps the
	 *  selection but fires no `selectionchange`. */
	function syncCaretChrome(): void {
		constructReveal.update();
	}

	function onFocus(): void {
		caretHasEntered = true;
		caretStoodIn = node;
		syncCaretChrome();
	}

	function demoteEmptyHeadingOnBlur(): void {
		if (readOnly || node.kind !== 'heading' || editableSurface.isDetached()) return;
		if (!caretStoodIn || !isLeftOf(caretStoodIn, node)) return;
		const demoted = demoteEmptyAtxHeading(node.raw, getContentRange(node));
		if (!demoted) return;
		void writeText({
			text: trimTrailingLineEnding(demoted.newRaw),
			caretAfter: demoted.caretOffset,
			intent: 'repair',
			history: 'join-typing',
			mode: 'literal',
			source: 'demote-on-blur'
		});
	}

	function onClick(e: MouseEvent): void {
		// An inline widget's own handler runs first, and a jump it starts can unmount this
		// block before the click reaches it; nothing below applies to a block that is gone.
		if (!el) return;
		cursor.clampOutOfMarkerPrefix();
		widgetInteraction.snapClickToWidgetEdge({
			click: e,
			clickCount: e.detail,
			// A release that travelled ends a drag rather than a click: showing the source there
			// would unmount the widget the drag just painted a range across.
			moved: presses.travelled(e)
		});
	}
</script>

<!-- Reading mode turns contenteditable off, ruling out every browser edit; the spread's tab stop
	keeps the block focusable for arrow traversal. -->
<div
	bind:this={el}
	class={['text-editable-block', blockClass, titleRow?.className]}
	contenteditable={readOnly ? 'false' : 'true'}
	data-source-at-caret={sourceAtCaret && !hidesName ? '' : undefined}
	data-name-hidden={hidesName ? '' : undefined}
	spellcheck={browserSpellcheck() ? undefined : 'false'}
	{...editableSurface.attributes(combobox)}
	style:--md-prefix-indent={ambientPrefixText ? ambientIndent : null}
	style:text-indent={ambientPrefixText ? 'calc(-1 * var(--md-prefix-indent))' : null}
	style:padding-left={ambientPrefixText ? 'var(--md-prefix-indent)' : null}
	oninput={onInput}
	onkeydown={editableSurface.onKeyDown}
	onbeforeinput={editableSurface.onBeforeInput}
	oncopy={clipboardHandlers.onCopy}
	oncut={clipboardHandlers.onCut}
	onpointerdown={onPointerDown}
	onclick={onClick}
	onblur={onBlur}
	onfocus={onFocus}
	oncompositionstart={editableSurface.onCompositionStart}
	oncompositionend={editableSurface.onCompositionEnd}
></div>

<style>
	.text-editable-block {
		outline: none;
		padding: 2px 0;
		white-space: pre-wrap;
		word-wrap: break-word;
		min-height: 1.4em;
		width: 100%;
	}

	.text-editable-block.heading-1 {
		font-size: var(--md-heading-1-size);
		font-weight: var(--md-heading-weight);
		line-height: 1.2;
	}
	.text-editable-block.heading-2 {
		font-size: var(--md-heading-2-size);
		font-weight: var(--md-heading-weight);
		line-height: 1.3;
	}
	.text-editable-block.heading-3 {
		font-size: var(--md-heading-3-size);
		font-weight: var(--md-heading-weight);
	}
	.text-editable-block.heading-4 {
		font-size: var(--md-heading-4-size);
		font-weight: var(--md-heading-weight);
	}
	.text-editable-block.heading-5 {
		font-size: var(--md-heading-5-size);
		font-weight: var(--md-heading-weight);
	}
	.text-editable-block.heading-6 {
		font-size: var(--md-heading-6-size);
		font-weight: var(--md-heading-weight);
	}

	.text-editable-block.raw-block {
		font-family: var(--font-code, ui-monospace, monospace);
		font-size: 0.9em;
		opacity: 0.85;
	}
</style>
