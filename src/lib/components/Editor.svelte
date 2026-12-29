<script lang="ts">
	/**
	 * The editor component: it owns one document's syntax tree, its undo history and the plugins
	 * it runs, renders the tree as blocks, and hands the block components the services they reach
	 * through context. A host's handle and a plugin's `Editor` are both this component's exports.
	 *
	 * Most of the work lives in plain modules (`editor-actions/`, `editor-root/`, `selection/`);
	 * this file builds each one with getters over its own reactive state, so read it as wiring in
	 * build order. A dependency named further down is reached through an arrow, which runs only
	 * once the component has mounted.
	 */
	import { setContext, onMount, onDestroy, untrack } from 'svelte';
	import { rendered } from '../rendered';
	import '../styles/editor.css';
	import { CURSOR_END, type BlockComponent } from '../block-component';
	import type { AnyBlockKind, Document } from '../core/nodes';
	import type { EditorProps } from './editor-component-props';
	import type { EditorInstance, EditorDiagnostics, InsertMarkdownOptions } from '../editor-props';
	import type { Draft } from '../schema/drafts';
	import { onPluginEvent, type Events, type PluginEventReads } from '../editor-events';
	import type { Change } from '../core/change';
	import {
		BLOCK_EDIT_KEY,
		CONTAINER_EDIT_KEY,
		EDITOR_DOC_KEY,
		EDITOR_POLICIES_KEY,
		EDITOR_SERVICES_KEY,
		FOCUS_KEY,
		HISTORY_KEY,
		type DocumentGetter,
		type EditorDoc,
		type EditorPolicies,
		type EditorServices
	} from '../editor-keys';
	import type { ImageCrossOrigin, ResolveImageUrl, ResolveLinkUrl } from '../host-hooks';
	import { createCaretMemory } from '../caret/caret-memory';
	import { createCaretWriter } from '../browser/caret-writer';
	import { createDrawnCaret } from '../caret/drawn-caret.svelte';
	import { clippedBetween } from '../caret/drawn-caret-measure';
	import { createCompositionTracker } from '../browser/composition';
	import { caretBoxOf, caretRectAtRaw } from '../browser/visual-lines';
	import { docPathFrom } from '../core/coordinate-spaces';
	import { endsInProse } from '../schema/page-role';
	import { changesBetween } from '../tree-operations/byte-changes';
	import { createAutoPairRecord } from './blocks/text/auto-pair-record';
	import { createScrollOwner } from '../windowing/scroll-owner';
	import { createScrollHostResolution } from './editor-root/scroll-host';
	import { installSelectionDrop, type DropCaretRect } from '../selection/selection-drop';
	import { dragsAsRange, installRangeDrag, paintedRangeAt } from '../selection/range-drag';
	import { countDragPaint } from '../browser/point';
	import type { PasteContext } from '../selection/cross-block/range-paste';
	import type { GapCaretPosition } from '../selection/gap-caret';
	import { createContentVersion } from '../editor-actions/commit/content-version.svelte';
	import { createCurrentSource } from '../editor-actions/commit/current-source';
	import { useRootWindowing } from '../windowing/use-container-windowing.svelte';
	import { createListTree } from '../windowing/list-tree';
	import { createLayoutState } from '../windowing/layout-state.svelte';
	import { refSlotsOver, replaceRefs } from '../block-lists/child-refs';
	import { componentAt, type ChildList } from '../block-lists/child-list';
	import { createSelectionState } from '../selection/selection-state.svelte';
	import { coverRange, rangeCoverage, readsIn, wholeEnds } from '../selection/range-coverage';
	import {
		documentBytes,
		holdBlock,
		holdSpan,
		rangePaint,
		type BlockSpan
	} from '../selection/range-bytes';
	import { createKeptStarts } from '../editor-actions/commit/kept-starts';
	import { followChanges, type FollowWrites } from '../editor-actions/commit/edit-changes';
	import { createFollowedBytes } from '../editor-actions/commit/followed-bytes';
	import { findSurfacePathForElement } from '../selection/path-lookup';
	import { createSelectionDescription } from '../selection/selection-description';
	import { EDITOR_LABEL, blockAccessibleName } from '../a11y-strings';
	import TailInsert from './TailInsert.svelte';
	import BlockMenu from './menu/BlockMenu.svelte';
	import { createMenuPresence } from './menu/menu-presence.svelte';
	import { createReadingFocus } from './editor-root/reading-focus.svelte';
	import { createDraftRegistry } from '../editor-actions/commit/draft-registry.svelte';
	import { createShownSourceState } from './blocks/text/shown-source.svelte';
	import { createDocumentStamps } from '../editor-actions/commit/document-stamp';
	import { failWrite, startsAlone, writeOpen } from '../editor-actions/commit/reading-write-gate';
	import { createPluginAsking } from '../schema/plugin-asking';
	import { createRemoteWrites, createWriteHolds } from '../editor-actions/commit/remote-write';
	import { idsHolding } from '../windowing/child-ids';
	import { isCollapsed, selectionsEqual, type EditorSelection } from '../selection/primitives';
	import { widgetSpanAt } from './blocks/text/widget-adjacency';
	import { assignIds } from '../block-id';
	import { createDocumentSwap, initDocument } from './editor-root/document-swap';
	import { blockTypeIn } from './editor-root/headless-grammar';
	import { blockNodeAt } from '../tree-operations/node-primitives';
	import { defaultLinkActivation } from '../core/url-policy';
	import { bindActivationClick, createPressTracker, PLAIN_CLICK } from '../activation-click';
	import { createLinkReferences } from './link-references.svelte';
	import type { LinkReferenceResolver } from '../core/inline/scan/definitions';
	import { createUndoManager } from '../undo/manager';
	import { createSharingState } from '../tree-operations/sharing';
	import {
		createEditorEvents,
		commandError,
		emitBlockedLinkError,
		emitCommitError,
		type EditorError
	} from '../editor-events';
	import { createEditorActions, type EditorActionsDeps } from '../editor-actions';
	import { createReorderAction } from '../editor-actions/reorder-action';
	import { createSearchReplace } from '../editor-actions/search-replace';
	import { createSearchState, type SearchState } from '../search/search-state.svelte';
	import { createDecorationEngine } from '../decorations/decoration-state.svelte';
	import { createMarkActivation } from '../decorations/mark-activation';
	import { paintedMarkRects, passPointerThrough } from '../decorations/mark-interactions';
	import { createEditorRects } from '../editor-rects';
	import { createEditorView } from '../editor-view';
	import { observeResize } from '../windowing/observe-resize';
	import { createCaretLanding } from '../selection/caret-landing';
	import { createHeldRangeInput } from '../editor-actions/whole-block-focus-surface.svelte';
	import { installReorderDrag } from '../editor-actions/reorder-drag';
	import { createPasteCoordinator } from '../editor-actions/paste-coordinator';
	import { createOperationsLog } from '../debug/operations-log';
	import { createEditorDiagnostics } from '../debug/editor-diagnostics';
	import { readNativeSelection } from '../browser/selection-read';
	import { rangeHolder } from '../selection/held-selection';
	import { readCurrentSelection, readDomPoint } from '../selection/native-bridge';
	import { createCaretRestore, type CaretRestoreDeps } from '../selection/caret-restore';
	import { createRoundTripRestore } from '../selection/round-trip-restore';
	import { createCrossBlockHandlers } from '../selection/cross-block/dispatch';
	import { createCrossBlockCommands } from '../selection/cross-block/format-toggle';
	import { normalizeKeybindingOverrides } from '../schema/keybinding-overrides';
	import { createEditorRootKeydown } from './editor-root/keydown';
	import { createEditorRootClipboard } from './editor-root/clipboard';
	import { createRootPaste } from './editor-root/paste';
	import { scriptedClip } from '../browser/clipboard';
	import { createModeFlip } from './editor-root/mode-flip';
	import { aroundRender } from '../around-render.svelte';
	import { createFocusAttribution } from './editor-root/focus.svelte';
	import { createRootGestures } from './editor-root/gestures';
	import {
		createRootMenus,
		UNOPENED_ROWS,
		type BlockMenuModel,
		type OpenRows
	} from './editor-root/menus';
	import type { MarkAt } from '../decorations/paint';
	import { createSelectionActions } from './editor-root/selection-actions';
	import type { SelectionAction } from '../schema/selection-action';
	import { createFocusedSurface } from './editor-root/focused-surface';
	import type { EditorTestSurface } from './editor-root/test-surface';
	import {
		installHeaderSlotCompensation,
		installTypeScaleProbe,
		installViewportHeightWatcher,
		installWidthWatcher
	} from './editor-root/geometry';
	import { createSelectionAnnouncer } from '../selection/selection-announcer';
	import { createKindCue } from './kind-cue.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { createTextMoves } from './overlays/text-moves';
	import { createLayoutTrack } from './overlays/layout-track';
	import {
		installEditorFocusAnnouncer,
		installModActiveTracker,
		installPressTracker,
		installRevealAnchorRelease,
		installSelectionChangeBridge,
		installUndoStepEnd,
		onRoot,
		removeAll
	} from './editor-root/listeners';
	import { createRootEffect } from './editor-root/root-effect.svelte';
	import { collectReservedChords } from '../schema/reserved-chords';
	import { createKeyClaims } from './editor-root/key-claims';
	import { createContainerChords } from '../editor-actions/container-chords';
	import { opensLinkCard } from './link-card/opens-card';
	import { portalInto } from './portal';
	import {
		registerEditor,
		unregisterEditor,
		markEditorInteracted,
		releaseInteractedEditor,
		isFormField
	} from '../active-editor';
	import {
		canRunCommandById,
		dispatchKeyCommand,
		isCommandActiveById,
		runCommandById,
		type CommandDispatchContext
	} from '../schema/block-commands';
	import type { AnyCommandId } from '../schema/command-id';
	import { resolveNudgeUnit } from '../tree-operations/reorder-unit';
	import type { PluginsProp } from '../schema/plugin-unit';
	import { createEditorActivation } from '../schema/plugin-activation';
	import {
		createEditorContributions,
		type CommandErrorReport,
		type PlacingBlocks
	} from '../schema/editor-contributions';
	import { drawnControlsOf } from '../schema/drawing';
	import type { Command } from '../schema/plugin-command';
	import type { CaretMenu } from '../schema/caret-menu';
	import {
		installPluginList,
		reportWords,
		type BlockType,
		type ImportPlace,
		type ImportTicket,
		type InstalledPlugin,
		type PluginError,
		type PluginList
	} from '../schema/plugin-unit';
	import { nodeOfBlock, type Block, type Doc } from '../schema/doc-view';
	import { createPaintSources } from '../decorations/plugin-paint.svelte';
	import { createDocumentRead } from '../editor-actions/commit/document-read';
	import { measured } from '../tree-operations/top-level-starts';
	import { placingPaths } from '../selection/placing-blocks';
	import { serialize } from '../core/serializer';
	import { createEditorPluginContexts, mintEditorId } from '../schema/plugin-editor-context';
	import { insertRows } from '../schema/insert-catalogue';
	import { isWholeBlockUnit } from '../schema/whole-block-unit';
	import { createEditorGrammar } from '../schema/editor-grammar';
	import { installOwnSyntax, readsAlike } from '../schema/own-syntax';
	import type { Reading } from '../schema/reading';
	import { hidesDelimitersAtCaret, modeOf, type PresentationMode } from '../presentation-mode';
	import { selectionOf, selectionTarget } from '../editor-actions/commit/plugin-selection';
	import type { Selection, SelectionInput } from '../schema/selection-read';
	import type { NodeView } from '../core/node-views';
	import BlockList from './BlockList.svelte';
	import SearchBar from './SearchBar.svelte';
	import SelectionToolbar from './menu/SelectionToolbar.svelte';
	import type { MenuClipboard } from './menu/clipboard-actions';
	import { blockRangeClipboard } from '../selection/range-clipboard';
	import ImageOverlayHost from './image/ImageOverlayHost.svelte';
	import SelectionGapFill from './overlays/SelectionGapFill.svelte';
	import SelectionHandles from './overlays/SelectionHandles.svelte';
	import { coarsePointer, finePointer, watchPressKind } from '../selection/pointer-gesture';
	import LinkCardHost from './link-card/LinkCardHost.svelte';
	import InlineMenuHost from './menu/InlineMenuHost.svelte';
	import { createInlineMenuState } from '../inline-menu/inline-menu-state.svelte';
	import { createInlineRangeCommit } from '../editor-actions/inline-range-commit';
	import { createLinkCardState, linkCardGates } from './link-card/link-card-state.svelte';
	import { runStartupInvariantChecks } from '../invariants/install';
	import { assertInvariant, devChecksOn, devWarn } from '@voithos-labs/aragonite/dev-checks';
	import { checkMarkerCssParity } from '../invariants/marker-css-parity';
	import { checkHostColorsResolve } from '../invariants/theme-stylesheet';
	import { registerEditorBuiltIns } from './editor-built-ins';
	import { blockBoxElAt, blockContentElAt, type BlockElLookup } from '../caret/block-el-lookup';

	/* -------------------------------------------------------------------------- */
	/*                      Setup, props and the plugin list                      */
	/* -------------------------------------------------------------------------- */

	registerEditorBuiltIns();
	runStartupInvariantChecks();

	let {
		source,
		resolveImageUrl,
		imageCrossOrigin,
		resolveLinkUrl,
		imageLoadPolicy = 'auto',
		onLinkActivate,
		onPasteImage,
		onRunCode,
		codeMenuItems,
		header,
		blockDragHandles = true,
		spellcheck = true,
		placeholder,
		searchBar = true,
		searchBarAnchor,
		selectionToolbar = true,
		keybindings,
		theme = 'dark',
		presentationMode = 'source',
		linkClick = 'modifier',
		caret = 'auto',
		scrollMode = 'self',
		plugins,
		onError,
		syntax,
		..._unlisted
	}: EditorProps = $props();
	// Every option is named above: an option missing from that list fails to compile here.
	void ({} satisfies { [K in keyof typeof _unlisted]-?: never });

	// Read once: `scrollMode` is fixed at mount, and a live read would join windowing's hottest path.
	// svelte-ignore state_referenced_locally
	const hostScroll = scrollMode === 'host';

	const { getScrollHost, getClipBounds } = createScrollHostResolution({
		get editorEl() {
			return editorEl;
		},
		hostScroll
	});

	// Mount-time errors reach `onError` at once, and the `error` event once the editor has mounted.
	const heldErrors: [PluginError, EditorError][] = [];
	let errorsOpen = false;
	// What a `use` in flight has to report, said once its list is settled, so no handler finds it
	// half changed.
	let afterUse: UseFailure[] | null = null;
	function reportPluginError(error: PluginError, command?: CommandErrorReport): void {
		if (afterUse) return void afterUse.push(error);
		onError?.(error);
		const said: EditorError = command
			? commandError(command)
			: { origin: 'subscriber', error: error.cause, context: { plugin: error.plugin } };
		if (errorsOpen) emitPluginError(error, said);
		else heldErrors.push([error, said]);
	}
	function emitPluginError(error: PluginError, said: EditorError): void {
		const heard = events.emit('error', said);
		// A dev build says so once when nothing hears it; production stays silent.
		if (devChecksOn && !heard && !onError) {
			devWarn('plugin-error', `${reportWords(error)}; nothing heard it: pass onError`, error.cause);
		}
	}

	// Read before the first parse of `source`; `use` changes them, a new prop value doesn't.
	// svelte-ignore state_referenced_locally
	let pluginEntries: PluginsProp = plugins ?? [];
	// Commands reach their plugin's scoped editor, which exists once the plugin contexts below do.
	// Shut while the editor asks a plugin for an answer mid-gesture: every call that writes is refused.
	const asking = createPluginAsking();
	const contributions = createEditorContributions({
		asking,
		editorFor: (plugin) => pluginContexts.scoped(plugin),
		report: reportPluginError,
		blocksAround: (kinds) => placingBlocks(kinds),
		blockOf: (node, path) => documentRead.blockOf(node, path),
		controlsOf: (block) => {
			const path = documentRead.pathOf(block);
			return path ? drawnControlsOf(getBlockBoxByPath([...path])) : undefined;
		},
		pastedReader: (clip) => {
			const of = measured(clip);
			return createDocumentRead({
				getDoc: () => clip,
				measured: () => of,
				typeOf: blockTypeOf,
				reading,
				version: () => 0,
				source: () => serialize(clip)
			});
		}
	});
	const installList = (values: PluginList, previous?: readonly InstalledPlugin[]) =>
		contributions.read(installPluginList(values, reportPluginError, previous));
	const firstUnits = installList(pluginEntries);
	let units = $state.raw<readonly InstalledPlugin[]>(firstUnits);
	// The block types and inline constructs a list's plugins contribute, held until it stops running.
	const installOwn = (kept: readonly InstalledPlugin[]) =>
		installOwnSyntax(kept, reportPluginError);
	let ownBlocks = installOwn(firstUnits);
	onDestroy(() => ownBlocks.release());

	// The editor runs exactly the plugins it lists, with any one of them needs ahead of it.
	const runningNames = (kept: readonly InstalledPlugin[]) => kept.map((unit) => unit.name);
	const activePlugins = createEditorActivation(runningNames(firstUnits), contributions);
	let pluginNames = $state<readonly string[]>(activePlugins.names);

	// The one place the prose surfaces' `spellcheck` attribute is decided: the host's prop, off
	// while a running plugin checks spelling itself.
	const browserSpellcheck = $derived.by(() => {
		if (devChecksOn) warnSpellcheckOption(spellcheck);
		return spellcheck && !units.some((unit) => unit.contribution.checksSpelling);
	});
	let spellcheckWarned = false;
	// `{ spellcheck }` shorthand in a plain-JS host hands the option the plugin, which reads as on.
	function warnSpellcheckOption(value: unknown): void {
		if (typeof value === 'boolean' || spellcheckWarned) return;
		spellcheckWarned = true;
		devWarn(
			'spellcheck-option',
			'the spellcheck option takes true or false; list the spellcheck plugin in `plugins` instead'
		);
	}

	// Compiled again when `use` changes the list: an entry naming a block type or a command by value
	// reads its qualified name once the editor runs its plugin.
	const overridesMap = $derived((void units, normalizeKeybindingOverrides(keybindings)));

	// The one mode every reader reports, and the one place effective and requested could differ.
	const effectiveMode = $derived(presentationMode);
	// Set only while a mode switch commits the outgoing mode's pending edits, so they land in the
	// mode they were typed in.
	let outgoingMode = $state<PresentationMode | null>(null);
	// Replace is an edit, so reading mode never offers it (the commit refuses the write anyway).
	const canReplace = $derived(effectiveMode !== 'reading');

	const resolveImageUrlImpl: ResolveImageUrl = (u) => (resolveImageUrl ? resolveImageUrl(u) : u);
	const imageCrossOriginImpl: ImageCrossOrigin = (u) => imageCrossOrigin?.(u) ?? null;
	const resolveLinkUrlImpl: ResolveLinkUrl = (u) => (resolveLinkUrl ? resolveLinkUrl(u) : u);
	const activateLink = (url: string, event: MouseEvent) =>
		onLinkActivate
			? onLinkActivate(url, event)
			: defaultLinkActivation(url, event, (blocked) => emitBlockedLinkError(events, blocked));

	/* -------------------------------------------------------------------------- */
	/*                        Document and selection state                        */
	/* -------------------------------------------------------------------------- */

	// svelte-ignore state_referenced_locally
	const editorGrammar = createEditorGrammar({
		plugins: activePlugins,
		syntax,
		blocks: () => ownBlocks.blocks,
		inlines: () => ownBlocks.inlines
	});

	// Plain state, not $derived: structural edits write `doc` and `blockIds` directly.
	// svelte-ignore state_referenced_locally
	const initial = initDocument(source ?? '', editorGrammar);
	let doc: Document = $state(initial.doc);
	// svelte-ignore state_referenced_locally
	let plainIds: readonly string[] = assignIds(doc.children);
	// Deep, not `$state.raw`: with it raw, Chromium read a 392k-block `$state` list 3x slower.
	let blockIds = $state<readonly string[]>(plainIds);
	// The actions and each undo entry share the plain array; neither list is written in place.
	const setIds = (ids: readonly string[]) => (blockIds = plainIds = ids);
	// Read only while the prop is set; a boolean, so a block added to a longer document leaves the
	// policy, and every block's answer, as it was.
	const singleBlock = $derived(doc.children.length === 1);
	const placeholderPolicy = $derived(
		placeholder === undefined ? null : { hint: placeholder, singleBlock }
	);
	// Bumped by every path that writes bytes; inline widgets derive on it directly.
	const contentVersion = createContentVersion();
	const holds = createWriteHolds();
	const starts = createKeptStarts(
		() => doc,
		contentVersion.bump,
		// Read when a record is found stale, long after `events` is made below.
		(error) => emitCommitError(events, { error })
	);
	const currentSource = createCurrentSource({
		version: contentVersion.read,
		doc: () => doc,
		saved: starts.saved,
		unannounced: starts.unannounced
	});
	const bytes = documentBytes({
		version: contentVersion.read,
		doc: () => doc,
		source: starts.source,
		measured: starts.read,
		vouch: starts.vouch,
		hold: (range) => drafts.edit(undefined, range)
	});
	const linkReferences = createLinkReferences(initial);
	/** This editor's one reading context, shared by the block components (through context) and
	 *  the action bundles (through their deps), so a post-commit rebuild reaches both. */
	const reading: Reading = {
		grammar: editorGrammar,
		get resolver(): LinkReferenceResolver {
			return linkReferences.resolver;
		},
		get resolverSignature(): string {
			return linkReferences.signature;
		},
		get resolverEpoch(): number {
			return linkReferences.epoch;
		},
		mode: () => outgoingMode ?? effectiveMode,
		hidesDelimitersAtCaret: () => hidesDelimitersAtCaret(outgoingMode ?? effectiveMode)
	};
	// Every press in the editor, so a click on any route can tell it ended a drag.
	const presses = createPressTracker();
	const activationClick = bindActivationClick(reading.mode, () => linkClick, presses);
	// The pointer cursor on links shows where a plain click follows them.
	const plainClickFollows = $derived(activationClick(PLAIN_CLICK));
	// The root list's child component refs, plain rather than `$state` (see `refSlotsOver`).
	const blockRefs: (BlockComponent | undefined)[] = [];
	const blockRefSlots = refSlotsOver(blockRefs);
	let editorEl: HTMLDivElement | undefined = $state();
	const rootEffect = createRootEffect(() => editorEl);
	// The root as plugins and the handle read it: kept past unmount, when `bind:this` clears `editorEl`.
	let rootElement = $state.raw<HTMLDivElement>()!;
	rootEffect((root) => void (rootElement = root));
	// Whether the last press here was a finger: what decides the selection handles and the toolbar's side.
	let fingerPress = $state(coarsePointer());
	rootEffect((root) => watchPressKind(root, (finger) => (fingerPress = finger)));
	// A portaled search bar inside a themed host skips the theme class, whose defaults would
	// shadow the host's tokens.
	const inThemedScope = $derived(!!editorEl?.closest('.aragonite-editor-theme'));
	let headerEl: HTMLDivElement | undefined = $state();
	let overlayLayerEl: HTMLDivElement | undefined = $state();
	let findBarEl: HTMLDivElement | undefined = $state();
	let typeScaleProbeEl: HTMLDivElement | undefined = $state();
	let widthProbeEl: HTMLDivElement | undefined = $state();
	const undoManager = createUndoManager({
		doc: () => doc,
		version: contentVersion.read,
		text: starts.source
	});
	const sharing = createSharingState();
	// Each change to what the memory answers repaints the drawn caret's look; it's built below.
	const caretMemory = createCaretMemory({ onChange: () => drawnCaret.request() });
	const autoPairs = createAutoPairRecord();
	const operationsLog = createOperationsLog();
	const events = createEditorEvents();
	// Counts announced selection changes and keys, so the handle's `selection` reads again after one.
	let selectionMoves = $state(0);
	// getSelection is function-hoisted below, so every read here is a fresh snapshot.
	const selectionAnnouncer = createSelectionAnnouncer({
		read: () => getSelection(),
		emit: (selection) => {
			selectionMoves++;
			events.emit('selectionChange', selection);
		}
	});
	const selectionState = createSelectionState({
		onChange: ({ placementOnly }) => {
			if (placementOnly) selectionAnnouncer.announceIfMoved();
			else selectionAnnouncer.announce();
		},
		getDoc: () => doc,
		// Read off the live document, since a widget's own commits move its end byte.
		widgetSpan: (target) => widgetSpanAt(doc, target, reading),
		holdSpan: (span) => holdBytes(span)
	});
	const composition = createCompositionTracker();
	// `scrollOwner` is built further down; the drawn caret watches sizes only after init.
	const drawnCaret = createDrawnCaret({
		getRoot: () => editorEl ?? null,
		caretMode: () => caret,
		isReading: () => effectiveMode === 'reading',
		selection: selectionState,
		watchSize: (el, onResize) => scrollOwner.watchSize(el, onResize),
		composition,
		finePointer: finePointer()
	});
	// Reading mode has no caret; one the editor asks for there marks where leaving puts it.
	const caretWriter = createCaretWriter(drawnCaret.request, (el, raw) => {
		if (reading.mode() !== 'reading') return false;
		readingFocus.notePoint(el, raw);
		return true;
	});

	// With no live range this reads no document bytes, so a keystroke at a caret costs nothing here.
	const coverage = $derived.by(() => {
		const { anchor, focus } = selectionState;
		if (!selectionState.isCustomRendered || !anchor || !focus) return null;
		// Until the range follows a commit that moved its table, nothing paints.
		if (!readsIn(doc, anchor) || !readsIn(doc, focus)) return null;
		return rangeCoverage(doc, coverRange(doc, anchor, focus));
	});
	// Per content version too: the layout is read again only after the bytes change.
	const paint = $derived(coverage && rangePaint(doc, coverage, bytes.layout()));
	// While it is painted, every point read looks through the paint (`browser/point.ts`).
	$effect(() =>
		editorEl && paint && dragsAsRange(paint.coverage) ? countDragPaint(editorEl) : undefined
	);

	let selectionDescription = $derived(
		selectionState.ownsRange && selectionState.anchor && selectionState.focus
			? createSelectionDescription({ anchor: selectionState.anchor, focus: selectionState.focus })
			: ''
	);

	// The edit live region, its own: sharing `selectionDescription`'s would drop a move's
	// announcement. Only the undo controller speaks here, from a commit that wrote.
	let editAnnouncement = $state('');
	const announceEdit = async (message: string) => {
		// Clear first: Svelte skips the DOM write on a ===-equal assignment, which drops
		// the second of two identical announcements.
		editAnnouncement = '';
		await rendered();
		editAnnouncement = message;
	};

	// One element each for the whole editor, so dragging costs nothing per mounted block.
	let reorderGhost = $state<{ clientX: number; clientY: number; label: string } | null>(null);
	let reorderLine = $state<{ left: number; top: number; width: number; height?: number } | null>(
		null
	);
	let dropCaret = $state<DropCaretRect | null>(null);
	// Keyed by the box's path, so a drag over one box redraws no other.
	const dragSlots = new SvelteMap<string, number>();
	const imports = new SvelteMap<ImportTicket, () => GapCaretPosition | null>();

	$effect(() => {
		const dispose = events.on('edit', (e) => {
			operationsLog.record({
				op: e.op,
				path: e.path,
				detail: ('detail' in e ? e.detail : undefined) ?? {}
			});
		});
		return () => dispose();
	});

	// Off the content version, since a swap changes bytes with no `edit`; waiting for the render
	// keeps the find bar's rescan off a half-applied tree.
	let notifiedVersion = contentVersion.read();
	$effect(() => {
		const version = contentVersion.read();
		if (version === notifiedVersion) return; // the mount run announces nothing
		notifiedVersion = version;
		void rendered().then(() => {
			searchState.documentChanged();
		});
	});

	/* -------------------------------------------------------------------------- */
	/*                                   Menus                                    */
	/* -------------------------------------------------------------------------- */

	/* ------------------------------- Open menus ------------------------------- */

	const menuPresence = createMenuPresence({ isReading: () => effectiveMode === 'reading' });
	// Emits on open/close transitions only, so a subscriber's first event is a real menu.
	let menuWasOpen = false;
	$effect(() => {
		const open = menuPresence.isOpen;
		if (open === menuWasOpen) return;
		menuWasOpen = open;
		events.emit('menuChange', open);
	});
	const readingFocus = createReadingFocus({
		isReading: () => effectiveMode === 'reading',
		isInView: (path) => scrollOwner.isInView(path),
		getBlockElByPath: (path) => getBlockElByPath(path),
		isHostChrome,
		clearSelection: () => caretWriter.clear()
	});

	/** Whether `node` is in the host's header or a view overlay; every "is this editor content"
	 *  check asks here. Focus tracking uses `contains` instead, since both count as the editor. */
	function isHostChrome(node: Node | null): boolean {
		return !!node && (!!headerEl?.contains(node) || !!overlayLayerEl?.contains(node));
	}

	function isFindBar(node: Node | null): boolean {
		return !!node && !!findBarEl?.contains(node);
	}

	/* ------------------------------- Block menu ------------------------------- */

	// The right-click menu: a block's own actions, or on prose the clipboard rows and the "Insert
	// block" flyout; a table cell opens its own menu instead.
	let blockMenu = $state<BlockMenuModel | null>(null);

	/* ------------------------------- Link card -------------------------------- */

	// The caret snapshot and entry checks live on the link card state so no entry path skips
	// them. Each refuses a range across blocks; a click also refuses a selection, which create needs.
	const holdBytes = (span: BlockSpan) => holdSpan(bytes, span);
	const linkCard = createLinkCardState(
		linkCardGates(selectionState, () => linkCardCaret.saveCurrent(), holdBytes)
	);

	/* -------------------------------------------------------------------------- */
	/*                 Drafts, shown source and the document swap                 */
	/* -------------------------------------------------------------------------- */

	const stamps = createDocumentStamps();
	// Work still in flight at the unmount stops there: its write is refused at the write gate, its
	// report reaches no handler, and its caret landing reads no more of the tree.
	onDestroy(() => {
		stamps.end();
		events.end();
		caretLanding.noteTreeSwap();
	});
	// Apart from the menus, so a shown source fires no `menuChange`.
	const drafts = createDraftRegistry({
		asking,
		stamps,
		starts,
		events,
		holds,
		doc: () => doc,
		measured: starts.read,
		source: bytes.source,
		isReading: () => reading.mode() === 'reading',
		isOn: (plugin) => activePlugins.isActive(plugin),
		grammar: editorGrammar,
		// Built below; a draft commits post-init.
		writes: () => ({
			commitSource: controller.commitSource,
			undoStep: (seed, run) => controller.undoStep(seed, run),
			insert: (md, below, asksRewrites) =>
				rootPaste.paste(scriptedClip(md, asksRewrites), { below })
		})
	});
	const shownSource = createShownSourceState();

	const documentSwap = createDocumentSwap({
		grammar: editorGrammar,
		currentSource: currentSource.readUnchecked,
		doc: () => doc,
		// Built below; a swap runs post-init, so the closures read past the TDZ.
		flushDebouncedCheckpoint: () => controller.flushDebouncedCheckpoint(),
		noteTreeSwap: () => caretLanding.noteTreeSwap(),
		adoptDocument: (next) => {
			doc = next;
			setIds(assignIds(doc.children));
		},
		starts,
		holds,
		clearBlockRefs: () => {
			blockRefs.length = 0;
		},
		get layout() {
			return layout;
		},
		undoManager,
		caretMemory,
		menus: menuPresence,
		view: { takePins: () => editorView.takePins() },
		stamps,
		drafts,
		// Built below; a swap runs post-init.
		markHover: { end: () => decorationEngine.markHover.end() },
		selection: selectionState,
		adoptLinkReferences: linkReferences.adopt,
		events
	});

	// The mount parsed `source` already, so the first run swaps only for a write made since.
	// svelte-ignore state_referenced_locally
	let parsedAtMount: string | undefined = source ?? '';
	$effect(() => {
		const next = source;
		const unchangedSinceMount = next === parsedAtMount;
		parsedAtMount = undefined;
		// An absent source means the host has no new document to show, never an empty one.
		if (unchangedSinceMount || next === undefined) return;
		// Untracked so typing never re-runs it: `docs/design/editor.md` § Reactive state plumbing.
		untrack(() => documentSwap.swapTo(next));
	});

	/* -------------------------------------------------------------------------- */
	/*                              The root element                              */
	/* -------------------------------------------------------------------------- */

	/* ------------------------- Hidden-run class check ------------------------- */

	// Once per mode change, so the getComputedStyle cost stays off the keystroke path.
	rootEffect((root) => {
		void effectiveMode;
		assertInvariant('marker-css-parity', () => checkMarkerCssParity(root));
	});

	/* ----------------------------- Root listeners ----------------------------- */

	// On the resolved scroll container, not the root: in host mode the user scrolls outside the
	// editor, and that scroll must release the block held in place.
	rootEffect(() => {
		const target = getScrollHost();
		if (!target) return;
		return removeAll(
			installRevealAnchorRelease(target, scrollOwner.release),
			onRoot(target, 'scroll', scrollOwner.scrolled, { passive: true })
		);
	});

	rootEffect((root) => {
		// focusout bubbles, so reset only when focus leaves the editor's content: for somewhere
		// outside it, or for the host's header, which holds no caret of the editor's.
		return onRoot(root, 'focusout', (e: FocusEvent) => {
			const next = e.relatedTarget as Node | null;
			if (next && root.contains(next) && !isHostChrome(next)) return;
			caretMemory.forget();
		});
	});

	// Its own effect, since it needs no root and would otherwise re-install on every root change.
	$effect(() =>
		onRoot(document, 'visibilitychange', () => {
			if (document.visibilityState === 'hidden') {
				caretMemory.forget();
			}
		})
	);

	rootEffect((root) => installUndoStepEnd(root, () => controller.endUndoStep()));

	// A chord that reaches <body> goes to one editor: the only one, or the last one interacted with.
	rootEffect((root) => {
		registerEditor(root);
		const removeMark = onRoot(root, 'focusin', () => markEditorInteracted(root));
		return () => {
			removeMark();
			releaseInteractedEditor(root);
			unregisterEditor(root);
		};
	});

	/* ------------------- Block element and component lookup ------------------- */

	const getBlockElByPath: BlockElLookup = (path) =>
		editorEl ? blockContentElAt(editorEl, path) : null;
	const getBlockBoxByPath: BlockElLookup = (path) =>
		editorEl ? blockBoxElAt(editorEl, path) : null;

	// The root list as a descent reads it; the window's calls go through arrows because
	// `topWindowing` is declared further down.
	const rootList: ChildList = {
		count: () => doc.children.length,
		refs: blockRefSlots,
		windowing: {
			revealChild: (index) => topWindowing.revealChild(index),
			isInWindow: (index) => topWindowing.isInWindow(index)
		}
	};

	// The component already mounted at `path`, mounting nothing; shared by the rect API and the
	// test hooks.
	function getBlockComponent(path: number[]): BlockComponent | null {
		return componentAt(rootList, path);
	}

	/* -------------------------------------------------------------------------- */
	/*                        Action bundles and contexts                         */
	/* -------------------------------------------------------------------------- */

	/* ----------------------------- Action bundles ----------------------------- */

	const scrollOwner = createScrollOwner({
		getScrollHost,
		editorCorrects: ownsScrollCorrection,
		getBlockBoxByPath,
		getEditorRoot: () => editorEl ?? null,
		isHostScroll: () => hostScroll,
		getClipBounds
	});

	// Text typed there goes over the range through the root's handlers, built further down.
	const heldRangeInput = createHeldRangeInput({
		isReading: () => reading.mode() === 'reading',
		holdsRange: () => selectionState.ownsRange,
		heldBox: () => (selectionState.focus ? getBlockBoxByPath(selectionState.focus.path) : null),
		getLabel: () => {
			const node = selectionState.focus && blockNodeAt(doc, selectionState.focus.path);
			return node ? blockAccessibleName(node) : EDITOR_LABEL;
		},
		insert: (text) => editorCrossBlock.textOver(text),
		enterAfter: () => {
			const target = focusedSurface.commandTarget();
			return target && dispatchKeyCommand('Enter', target, commands);
		},
		composition
	});
	rootEffect((root) => heldRangeInput.mountIn(root));

	const caretLanding = createCaretLanding({
		getDoc: () => doc,
		root: rootList,
		selectionState,
		caretWriter,
		caretMemory,
		getBlockElByPath,
		getBlockBoxByPath,
		getEditorRoot: () => editorEl ?? null,
		focusInText: () => {
			const at = document.activeElement;
			return !!editorEl?.contains(at) && !isHostChrome(at) && !isFormField(at);
		},
		heldRangeInput,
		scroll: scrollOwner,
		reading
	});

	const editorActionsDeps: EditorActionsDeps = {
		get doc() {
			return doc;
		},
		get blockIds() {
			return plainIds;
		},
		get blockRefs() {
			return blockRefs;
		},
		blockRefSlots,
		setDoc: (v) => {
			doc = v;
		},
		starts,
		holds,
		bytes,
		refreshDefinitions: (replaced) => linkReferences.refresh(doc, replaced),
		setBlockIds: setIds,
		setBlockRefs: (v) => replaceRefs(blockRefs, v),
		undoManager,
		sharing,
		caretMemory,
		selectionState,
		caretWriter,
		getBlockElByPath,
		caretLanding,
		events,
		reading,
		stamps,
		drafts
	};
	const { blockEdit, focus, history, containerEdit, controller } = createEditorActions(
		editorActionsDeps,
		announceEdit
	);

	// A getter, so block components read the live doc rather than the one they mounted with.
	const getDoc: DocumentGetter = () => doc;

	const decorationEngine = createDecorationEngine({
		getDoc,
		blockSources: () => blockSources,
		landClick: (event) =>
			passPointerThrough(event, () => placeCaretAtPoint(event.clientX, event.clientY))
	});
	const documentRead = createDocumentRead({
		getDoc,
		measured: starts.read,
		typeOf: blockTypeOf,
		reading,
		version: () => untrack(contentVersion.read),
		// The tree's text, vouched, never the kept record: `doc.text` is what a host saves.
		source: currentSource.readUnchecked,
		follow: starts.follow
	});

	const piecesVersion = () => (contentVersion.read(), linkReferences.epoch);
	const paints = createPaintSources({
		// Read again whenever `use` changes the list.
		paints: () => (void pluginNames, contributions.paints),
		blockOf: documentRead.blockOf,
		blockAt: (path) => {
			const node = blockNodeAt(doc, path);
			return node ? documentRead.blockOf(node, path) : null;
		},
		rectsOf: (dec) => paintedMarkRects(dec, getBlockComponent),
		report: reportPluginError,
		keys: documentRead.keys,
		piecesVersion
	});
	const paintSources = $derived(paints.list);
	// The find bar's highlights come first while it's open.
	const blockSources = $derived.by(() => {
		const highlights = searchState.highlights;
		return highlights ? [highlights, ...paintSources] : paintSources;
	});

	function repaintPlugin(plugin: string | null, blocks?: readonly Block[]): void {
		paints.repaint(
			plugin,
			blocks?.flatMap((block) => nodeOfBlock(block) ?? [])
		);
	}

	function blockTypeOf(kind: AnyBlockKind): BlockType<unknown> {
		return blockTypeIn(units, kind);
	}
	const markActivation = createMarkActivation({
		caret: () => {
			const focus = getSelection()?.focus;
			if (!focus?.cellCoordinate) return focus ? { path: focus.path, offset: focus.offset } : null;
			// A caret in a cell is a point in cell space; the table knows the offset inside the cell.
			const inCell = getBlockComponent(focus.path)?.getCursorPosition?.();
			return inCell ? { path: [...focus.path, ...inCell.path], offset: inCell.offset } : null;
		},
		marksForPath: (path) => {
			const node = blockNodeAt(doc, path);
			return node ? decorationEngine.paintOf(node, path).marks : [];
		},
		paintedRects: (dec) => paintedMarkRects(dec, getBlockComponent),
		caretRect: () => rects.caretRect()
	});

	const rects = createEditorRects({
		getBlockBoxByPath,
		getBlockElByPath,
		getBlockComponent,
		revealPath: (path) => caretLanding.mount(path, { openCollapsed: true }),
		getEditorRoot: () => editorEl ?? null,
		scroll: scrollOwner,
		ownsRange: () => selectionState.ownsRange,
		holdsWidget: () => selectionState.widget !== null,
		// A form field's caret, a plugin's textarea too, is drawn by the browser where nothing measures it.
		caretInDocument: () => getSelection() !== null && !isFormField(document.activeElement),
		caretBoxOf,
		caretRectAtRaw,
		readSelection: readNativeSelection
	});

	const textMoves = createTextMoves();
	const layoutTrack = createLayoutTrack({
		root: () => editorEl ?? null,
		list: () => editorEl?.querySelector(':scope > .block-list') ?? null,
		widthProbe: () => widthProbeEl ?? null,
		events,
		textMoves
	});

	const followWrites: FollowWrites = (heard) =>
		followChanges({ starts, doc: getDoc, after: bytes.source }, heard);
	const editorView = createEditorView({
		rects,
		read: documentRead,
		root: () => editorEl ?? null,
		layer: () => overlayLayerEl ?? null,
		caretTargetAt: (root, x, y) => rootGestures.caretTargetAtPoint(root, x, y),
		scrolledOut(path, box, of) {
			const el = of === 'text' ? getBlockElByPath([...path]) : getBlockBoxByPath([...path]);
			const inner = of === 'text' ? el : el?.parentElement;
			return !!inner && !!editorEl && clippedBetween(inner, editorEl, box);
		},
		standsWhole(path) {
			const node = blockNodeAt(doc, [...path]);
			return !!node && isWholeBlockUnit(node);
		},
		track: layoutTrack.track,
		trackHost: layoutTrack.trackHost,
		moved: () => layoutTrack.moved(),
		bytes: createFollowedBytes(followWrites),
		report: (error) => events.emit('error', { origin: 'subscriber', error })
	});
	onDestroy(editorView.dispose);
	rootEffect(() => {
		editorView.begin();
		layoutTrack.begin();
	});

	const editorId = mintEditorId();
	/** The id a plugin's `Editor.id` reads, the same value. */
	export const id = editorId;

	// The typed-trigger menus (`#tag`, `[[link`); a pick commits as one undo step, like the
	// link card's edits.
	const inlineRange = createInlineRangeCommit({ deps: editorActionsDeps, controller });
	const inlineMenu = createInlineMenuState({
		asking,
		getDoc,
		measured: starts.read,
		getSelection,
		getMode: reading.mode,
		events,
		report: reportPluginError,
		editorId,
		reading,
		commitRange: (path, start, end, bytes, caretAfter) =>
			inlineRange.commitInlineRange(path, start, end, bytes, caretAfter, { landCaret: true }),
		undoStep: (path, offset, run) => controller.undoStep({ path: docPathFrom(path), offset }, run),
		showsSource: shownSource.holds,
		editorFor: (plugin) => pluginContexts.scoped(plugin),
		pickDraft: (plugin, watch) => drafts.edit(plugin, watch),
		hold: holdBytes,
		endBurst: () => controller.flushDebouncedCheckpoint()
	});
	inlineMenu.setMenus(contributions.menus);
	$effect(() => () => inlineMenu.dispose());

	const pluginContexts = createEditorPluginContexts({
		editorId,
		// Plugin code runs from the first flush on, once the root is bound.
		element: () => rootElement,
		events,
		getPresentationMode: reading.mode,
		getTheme: () => theme,
		activation: activePlugins,
		// Called at use, never here: these read state declared further down this component.
		runCommand: (command, arg) => run(command, arg),
		canRunCommand: (command, arg) => can(command, arg),
		claims: (event) => claimsChord(event),
		openMenu: (menu, query) => openMenu(menu, query),
		openRows: (action, range, anchor, pointer) => openRows(action, range, anchor, pointer),
		doc: () => documentRead.doc(),
		selection: () => pluginSelection(),
		select: (input) => select(input),
		view: editorView,
		pluginEvents: () => pluginEvents,
		blockAt: (at) => blockAt(at),
		canImportImages: () => rootPaste.canImportImages(),
		importImages: (files, place) => importImages(files, place),
		repaint: (plugin, blocks) => repaintPlugin(plugin, blocks),
		edit: (plugin) => drafts.edit(plugin),
		units: () => units,
		pluginNames: () => pluginNames,
		report: reportPluginError
	});

	// onMount, not $effect: plugin callbacks read reactive state, and an effect would tear
	// every subscription down on the first structural edit.
	onMount(() => {
		const root = editorEl;
		if (root) assertInvariant('host-colors-resolve', () => checkHostColorsResolve(root));
		errorsOpen = true;
		for (const [error, said] of heldErrors.splice(0)) emitPluginError(error, said);
		pluginContexts.attachAll();
		return () => pluginContexts.dispose();
	});

	// Aborted on unmount; document-level listeners observe it to cancel mid-operation work.
	const lifetimeController = new AbortController();
	$effect(() => () => {
		// Cancels the typing batch's pause timer, which would outlive the editor.
		controller.flushDebouncedCheckpoint();
		// Drops the hover's page scroll listener, which a pointer resting here would keep.
		decorationEngine.markHover.leave();
		lifetimeController.abort();
	});

	// Per-instance so two editors on one page never leak load failures into each
	// other's broken-state recompute.
	const brokenImageUrls = new Set<string>();

	const pasteCoordinator = createPasteCoordinator(editorActionsDeps, controller);

	// The find bar, the link card and a mode switch put their saved selection back through here.
	const roundTripRestore = createRoundTripRestore({
		selection: selectionState,
		landing: caretLanding,
		getBlockElByPath
	});

	// The document caret while the search bar, the link card or an image's alt field holds focus;
	// one each, so a card opened over the search bar cannot overwrite the caret the bar restores.
	const caretRestoreDeps: CaretRestoreDeps = {
		getEditorEl: () => editorEl ?? null,
		// Reading mode keeps no caret, so the block it focused stands in for one.
		read: () => {
			const selection = getSelection();
			const reading = !selection && effectiveMode === 'reading' ? readingFocus.focusCaret() : null;
			return selection ?? (reading && caretAt(reading.path, reading.offset));
		},
		restore: (selection) => roundTripRestore(selection, { reveal: 'into-view' })
	};
	const searchCaret = createCaretRestore(caretRestoreDeps);
	const linkCardCaret = createCaretRestore(caretRestoreDeps);
	const imageFieldCaret = createCaretRestore(caretRestoreDeps);

	const searchReplace = createSearchReplace(editorActionsDeps, controller);
	// Find stays live in reading mode; replace is an edit and does nothing here.
	const searchState = createSearchState({
		getDoc,
		getDocumentGeneration: documentSwap.generation,
		follow: starts.follow,
		replace: searchReplace,
		// The public scroll call holds the match in place, so a late image decode cannot move it.
		reveal: (m) => rects.scrollTo(m.path, { at: m }),
		onClose: () => void searchCaret.restore()
	});
	// One fire per flush that changed what the find bar shows; a regex scan or a replace fires once
	// it lands.
	let lastSearchKey = searchState.viewKey();
	$effect(() => {
		const key = searchState.viewKey();
		if (key === null || key === lastSearchKey) return;
		lastSearchKey = key;
		events.emit('searchChange', undefined);
	});
	// Lives here, not in SearchBar, so the root Ctrl+H and the bar's replace toggle share it.
	let replaceExpanded = $state(false);

	const reorder = createReorderAction(editorActionsDeps, controller);

	// Cleared first like the reorder announcement, so two headings in a row announce twice.
	let kindAnnouncement = $state('');
	const kindCue = createKindCue({
		getDoc,
		getPresentationMode: reading.mode,
		announce: async (label) => {
			kindAnnouncement = '';
			await rendered();
			kindAnnouncement = label;
		}
	});

	/* --------------------------- Context provision ---------------------------- */

	const crossBlockCommands = createCrossBlockCommands({
		selection: selectionState,
		getDoc,
		controller,
		reading,
		getContentVersion: contentVersion.read,
		// Read at call time: the root's range handlers are made below, from this router's context.
		afterRemoval: {
			canRun: (id) => editorCrossBlock.afterRemoval.canRun(id),
			run: (id, arg) => editorCrossBlock.afterRemoval.run(id, arg)
		}
	});

	// Every chord and `runCommand` dispatches against this one context, so all share one history,
	// mode, overrides, range handling and error channel.
	const commands: CommandDispatchContext = {
		history,
		activation: activePlugins,
		getPresentationMode: reading.mode,
		ownsRange: () => selectionState.ownsRange,
		rangeInOneBlock: () => selectionState.rangeInOneBlock,
		holdsRange: () => rangeHolder(selectionState) !== null,
		crossBlockCommands,
		markActivation,
		undoStack: undoManager,
		keybindingOverrides: () => overridesMap,
		reorder
	};

	// One context key per bundle so a container re-provides only what it overrides; history
	// has a single provider (G1.4).
	setContext(BLOCK_EDIT_KEY, blockEdit);
	setContext(FOCUS_KEY, focus);
	setContext(HISTORY_KEY, history);
	setContext(CONTAINER_EDIT_KEY, containerEdit);

	const containerChords = createContainerChords({
		commands,
		getBlockComponent,
		selection: selectionState,
		getDoc,
		bytes,
		reading
	});

	// Read at a row's press, when both halves exist.
	const menuClipboard: MenuClipboard = {
		take: () => rootClipboard.takeForMenu(),
		pasteTarget: () => rootPaste.aim(),
		copyOf: (path, range) => blockRangeClipboard(bytes, path, range, reading)
	};

	setContext(EDITOR_SERVICES_KEY, {
		events,
		decorations: decorationEngine,
		read: documentRead,
		selection: selectionState,
		rangeCoverage: () => coverage,
		rangePaint: () => paint,
		search: searchState,
		caretMemory,
		caretWriter,
		heldRangeInput,
		presses,
		finger: () => fingerPress,
		drawnCaret,
		composition,
		autoPairs,
		scrollOwner,
		linkCard,
		inlineMenuCombobox: inlineMenu.comboboxFor,
		controller,
		caretLanding,
		rootFocus: focus,
		pasteCoordinator,
		reorder,
		grammar: editorGrammar,
		activePlugins,
		rects,
		commands,
		menuPresence,
		menuClipboard,
		drafts,
		holdSpan: holdBytes,
		shownSource,
		stamps,
		kindCue,
		textMoves,
		readingFocus,
		containerChords,
		dragSlot: (path) => dragSlots.get(path.join()) ?? null,
		importsIn: (path) => rootPaste.importsIn(path)
	} satisfies EditorServices);

	setContext(EDITOR_POLICIES_KEY, {
		resolveImageUrl: resolveImageUrlImpl,
		imageCrossOrigin: imageCrossOriginImpl,
		resolveLinkUrl: resolveLinkUrlImpl,
		imageLoadPolicy: () => imageLoadPolicy,
		// Reading mode turns the drag handles off through the prop's own getter.
		blockDragHandles: () => blockDragHandles && effectiveMode !== 'reading',
		placeholder: () => placeholderPolicy,
		theme: () => theme,
		activationClick,
		onRunCode: () => onRunCode,
		codeMenuItems: () => codeMenuItems,
		browserSpellcheck: () => browserSpellcheck,
		brokenImageUrls
	} satisfies EditorPolicies);

	/* -------------------------------------------------------------------------- */
	/*                        Root DOM, gestures and input                        */
	/* -------------------------------------------------------------------------- */

	/* ---------------------------- Root DOM effects ---------------------------- */

	// `beforeFlip` runs while the outgoing mode still owns the DOM, `afterFlip` once every block
	// has re-rendered; the caret is carried across.
	const modeFlip = createModeFlip({
		get editorEl() {
			return editorEl;
		},
		get mode() {
			return reading.mode();
		},
		selection: selectionState,
		getSelection,
		announceSelection: selectionAnnouncer.announce,
		getBlockElByPath,
		isHostChrome,
		caretWriter,
		takeReadingCaret: readingFocus.takeExitCaret,
		caretMemory,
		// Built below; a mode switch runs after init, so the getter reads past the TDZ.
		get layout() {
			return layout;
		},
		menus: menuPresence,
		drafts,
		events,
		restoreCaret: (path, offset) => roundTripRestore(caretAt(path, offset), { reveal: 'mount' }),
		holdOutgoingMode: (mode) => {
			outgoingMode = mode;
		},
		textMoves
	});
	aroundRender(() => effectiveMode, modeFlip.beforeFlip, modeFlip.afterFlip);
	rootEffect((root) => readingFocus.install(root));

	/* ----------------------------- Root gestures ------------------------------ */

	const rootGestures = createRootGestures({
		getDoc,
		selection: selectionState,
		caretWriter,
		caretMemory,
		getBlockElByPath,
		heldRangeInput,
		getBlockComponent,
		land: caretLanding.land,
		pickClicked: caretLanding.pickClicked,
		getScrollHost,
		getLifetime: () => lifetimeController.signal,
		isHostChrome,
		activateLink,
		activationClick,
		presses,
		linkCard,
		reading,
		readingFocus
	});
	// What a paste and a drop read and commit through.
	const pasteContext: PasteContext = {
		bytes,
		reading,
		controller,
		selection: selectionState,
		getDoc,
		activePlugins,
		pasteCoordinator,
		caretLanding
	};
	rootEffect((root) => {
		return removeAll(
			rootGestures.install(root),
			installSelectionDrop({
				editorRoot: root,
				paste: pasteContext,
				events,
				setDropCaret: (rect) => (dropCaret = rect),
				isReadOnly: () => effectiveMode === 'reading',
				paintedRangeAt: (target) => paintedRangeAt(target, coverage),
				dropPointAt: (x, y) => rootGestures.dropPointAt(root, x, y),
				pasteEntry: rootPaste,
				setDragSlot(at) {
					dragSlots.clear();
					if (at) dragSlots.set(at.path.join(), at.slot);
				}
			}),
			installRangeDrag({
				editorRoot: root,
				planCaretAt: (x, y) => rootGestures.planCaretAtPoint(root, x, y)
			})
		);
	});

	const selectionActions = createSelectionActions({
		asking,
		actions: () => contributions.selectionActions,
		editorFor: (plugin) => pluginContexts.scoped(plugin),
		measured: starts.read,
		source: bytes.source,
		// A range with a cell at either end offers no rows: the actions read text, not a grid.
		selection: () => {
			const at = getSelection();
			if (!at || at.anchor.cellCoordinate || at.focus.cellCoordinate) return null;
			const now = pluginSelection();
			return now && { from: now.from, to: now.to };
		},
		hasRange: () => {
			const selection = getSelection();
			return !!selection && !isCollapsed(selection);
		},
		editable: () => reading.mode() !== 'reading',
		rangeRects: (path, start, end) => rects.rangeRects(path, start, end),
		edit: () => drafts.edit(),
		report: reportPluginError
	});

	// A menu told it closed, unless the next one is the same menu redrawn.
	function swapMenu(next: BlockMenuModel | null): void {
		const was = blockMenu;
		blockMenu = next;
		if (was && was.closed !== next?.closed) was.closed?.();
	}

	const rootMenus = createRootMenus({
		get editorEl() {
			return editorEl;
		},
		finger: () => fingerPress,
		get mode() {
			return reading.mode();
		},
		getDoc,
		isHostChrome,
		blockEdit,
		placeMenuCaret: (x: number, y: number) =>
			editorEl ? rootGestures.placeMenuCaret(editorEl, x, y) : false,
		rangeAtContextPress: () => (editorEl ? rootGestures.rangeAtContextPress(editorEl) : false),
		selection: selectionState,
		insertBelow: async (md) => (await drafts.edit().insertBelow(md).commit()).ok,
		clipboard: menuClipboard,
		openDraft: (spec, path) => drafts.open(spec, path),
		bytes,
		inserts: () => inserts,
		activation: activePlugins,
		reading,
		stamps,
		// The row does what Mod+K does at the caret the right-click just placed.
		canEditLinkAtCaret: () => isCommandActive('link.openCard'),
		editLinkAtCaret: () => void runCommand('link.openCard'),
		setMenu: swapMenu,
		currentMenu: () => blockMenu,
		actions: selectionActions,
		blockTypes: contributions,
		move: {
			can: (path, dir) => resolveNudgeUnit(getDoc(), [...path], dir) !== null,
			run: (path, dir) =>
				void runCommandById(
					dir < 0 ? 'block.moveUp' : 'block.moveDown',
					undefined,
					focusedSurface.targetAt([...path]),
					commands
				)
		}
	});

	// Announced for plugins that paint their own colors and cannot see a theme change in CSS.
	// svelte-ignore state_referenced_locally
	let lastTheme = theme;
	$effect(() => {
		const next = theme;
		if (next === lastTheme) return;
		lastTheme = next;
		events.emit('themeChange', next);
		// A host's styles can key on the theme attribute and change the text's metrics.
		textMoves.movedEverywhere();
	});

	// Hides the native caret and highlight while the overlay paints; keyed on the overlay's own
	// test, so a range it does not paint keeps the native one.
	rootEffect((root) => {
		if (selectionState.isCustomRendered) {
			root.setAttribute('data-painted-range', '');
		} else {
			root.removeAttribute('data-painted-range');
		}
	});

	rootEffect((root) =>
		removeAll(installModActiveTracker(root), installPressTracker(root, presses))
	);

	// A delegated handle-drag on the root, torn down on unmount via the lifetime signal.
	rootEffect((root) => {
		const handle = installReorderDrag({
			editorRoot: root,
			getScrollHost,
			moveReorderUnit: reorder.moveReorderUnit,
			holdBlock: (path) => holdBlock(bytes, path),
			getDoc,
			reading,
			overlay: {
				setGhost: (g) => (reorderGhost = g),
				setLine: (l) => (reorderLine = l)
			},
			lifetimeSignal: lifetimeController.signal
		});
		return () => handle.dispose();
	});

	rootEffect((root) => composition.install(root));

	rootEffect((root) => {
		return installSelectionChangeBridge({
			root,
			isHostChrome,
			announceIfMoved: selectionAnnouncer.announceIfMoved,
			keyArrived: () => selectionMoves++,
			selection: selectionState,
			isReading: () => reading.mode() === 'reading',
			caretWriter,
			composition,
			heldRangeInput
		});
	});

	rootEffect((root) => {
		return installEditorFocusAnnouncer({
			root,
			announce: selectionAnnouncer.announce,
			focus: (focused) => events.emit('focusChange', focused)
		});
	});

	/* ---------------------- Editor-root keydown routing ----------------------- */
	// Handles keys for a caret whose block unmounted, when focus has dropped to <body>.
	const editorCrossBlock = createCrossBlockHandlers({
		getEl: () => editorEl ?? null,
		getMyPath: () => selectionState.focus?.path ?? [],
		caretBounds: () => null,
		selection: selectionState,
		caretWriter,
		standInCaret: readingFocus.focusCaret,
		getDoc,
		getBlockElByPath,
		caretLanding,
		rootFocus: focus,
		getEditorRoot: () => editorEl ?? null,
		heldRangeInput,
		getScrollHost,
		scroll: scrollOwner,
		getEditorLifetime: () => lifetimeController.signal,
		caretMemory,
		blockEdit,
		controller,
		reading,
		bytes,
		commands,
		pasteCoordinator,
		activePlugins,
		events,
		kindCue
	});

	// Every handler checks for this instance: the document listener sees every editor's keys,
	// and one Ctrl+Z must not revert two editors.
	const rootKeydown = createEditorRootKeydown({
		get searchBarEnabled() {
			return searchBar;
		},
		get canReplace() {
			return canReplace;
		},
		get ownsRange() {
			return selectionState.ownsRange;
		},
		search: searchState,
		commands,
		crossBlock: editorCrossBlock,
		isHostChrome,
		isFindBar,
		heldRangeInput,
		saveSearchCaret: searchCaret.saveCurrent,
		setReplaceExpanded: (expanded) => (replaceExpanded = expanded),
		takeContainerChord: (e) => {
			if (!containerChords.mayTake(e)) return;
			const focus = keyClaims.readKeyFocus(e);
			if ((focus.at === 'control' || focus.at === 'field') && focus.path) {
				containerChords.take(e, focus.path);
			}
		}
	});

	rootEffect((root) => {
		return removeAll(
			onRoot(root.ownerDocument, 'keydown', (e: KeyboardEvent) => {
				if (!heldRangeInput.takesKey(e)) rootKeydown.handleKeyDown(e, root);
			}),
			onRoot(root.ownerDocument, 'keyup', rootKeydown.handleKeyUp)
		);
	});

	/* ---------------------------- The paste entry ----------------------------- */
	const rootPaste = createRootPaste({
		asking,
		get editorEl() {
			return editorEl;
		},
		selection: selectionState,
		liveSelection: () => readCurrentSelection(selectionState, blockRefs),
		keepCaret: (run) => caretLanding.still(run),
		followWrites,
		context: pasteContext,
		holdRange: editorCrossBlock.holdRange,
		pasteOverRange: editorCrossBlock.pasteOverRange,
		insertParagraph: (boundary, text) => blockEdit.insertParagraph(boundary, text),
		getBlockComponent,
		getBlockElByPath,
		plainPaste: rootKeydown.plainPaste,
		onPasteImage: () => onPasteImage,
		events,
		isHostChrome,
		stamps,
		imports
	});

	/* --------------------- Editor-root clipboard routing ---------------------- */
	// Copy and cut that no block handled: an engine aims them at <body> or a block element when the
	// selection's end has no text position. Every paste arrives here.
	const rootClipboard = createEditorRootClipboard({
		selection: selectionState,
		getDoc,
		crossBlock: editorCrossBlock,
		getBlockComponent,
		isHostChrome
	});

	rootEffect((root) => {
		const doc = root.ownerDocument;
		return removeAll(
			onRoot(doc, 'copy', (e: ClipboardEvent) => rootClipboard.handleCopy(e, root)),
			onRoot(doc, 'cut', (e: ClipboardEvent) => rootClipboard.handleCut(e, root)),
			onRoot(doc, 'paste', (e: ClipboardEvent) => rootPaste.onPasteEvent(e, root))
		);
	});

	/* -------------------------------------------------------------------------- */
	/*                            Layout and windowing                            */
	/* -------------------------------------------------------------------------- */

	/* ---------------------------- Height estimates ---------------------------- */

	const layout = createLayoutState();
	const heightOracle = layout.heightOracle;

	/* -------------------------- Resize invalidation --------------------------- */

	// A zero-tall element, not the root: in host mode the root's height follows the blocks the
	// rebuild changes, and a watched box resized mid-delivery is a ResizeObserver loop error.
	$effect(() => {
		if (!widthProbeEl) return;
		return installWidthWatcher(widthProbeEl, layout.rebuildForNewGeometry);
	});

	// The scroll container's height sets how many blocks mount.
	rootEffect(() => {
		const target = getScrollHost();
		if (!target) return;
		return installViewportHeightWatcher(target, layout.noteViewportHeight);
	});

	/* ------------------------------- Type scale ------------------------------- */

	// A font-size change throws every height estimate off, and no other box reports it.
	$effect(() => {
		if (!typeScaleProbeEl) return;
		return installTypeScaleProbe(typeScaleProbeEl, {
			getScale: layout.typeScale,
			onScale: layout.setTypeScale
		});
	});

	/* ----------------------- Header height compensation ----------------------- */

	$effect(() => {
		const el = headerEl;
		if (!el || !editorEl || !rootScroll) return;
		return installHeaderSlotCompensation({
			el,
			port: scrollOwner.port,
			compensate: rootScroll.compensate
		});
	});

	// Its size moves every block and no box the track watches; its first report covers a header
	// that came late, and one that goes reports on the way out.
	$effect(() => {
		if (!headerEl) return;
		const stop = observeResize(headerEl, () => layoutTrack.moved('resize'));
		return () => {
			stop();
			layoutTrack.moved();
		};
	});

	/* --------------------------- Focus attribution ---------------------------- */

	const focusAttribution = createFocusAttribution({
		get mode() {
			return reading.mode();
		},
		textMoves
	});
	$effect(() => {
		void effectiveMode;
		focusAttribution.applyForMode();
	});
	rootEffect((root) => focusAttribution.install(root));
	rootEffect((root) => textMoves.install(root));
	// At the frame, since every key beside a picture reloads the picture and reports here.
	rootEffect((root) => textMoves.watch(root, drawnCaret.repaintAtFrame));

	/* -------------------------- Top-level windowing --------------------------- */

	const listTree = createListTree({
		getScrollTop: () => scrollOwner.port()?.scrollTop() ?? null,
		getViewportHeight: () => scrollOwner.port()?.viewportHeight() ?? 0
	});

	// Set after the windowing signals it holds exist; the windowing hook below reads it back.
	setContext(EDITOR_DOC_KEY, {
		doc: getDoc,
		contentVersion: contentVersion.read,
		piecesVersion,
		reading,
		bytes,
		scopedEditor: (name: string) => pluginContexts.editor(name),
		lifetime: lifetimeController.signal,
		editorRoot: () => editorEl ?? null,
		scrollHost: getScrollHost,
		scrollport: scrollOwner.port,
		blockElLookup: getBlockElByPath,
		focusedIds: focusAttribution.trackFocusedIds,
		heightOracle,
		followWrites: starts.follow,
		listTree,
		widthVersion: layout.widthVersion,
		viewportHeightVersion: layout.viewportHeightVersion
	} satisfies EditorDoc);

	// The inner `.block-list`, not `editorEl`: it scrolls with content, so its top maps scrollTop
	// into list coordinates.
	const { windowing: topWindowing, scroll: rootScroll } = useRootWindowing({
		getChildren: () => doc.children,
		getChildIds: () => blockIds,
		getListEl: () => editorEl?.querySelector(':scope > .block-list') ?? null
	});

	// Plain `let`: the scroll correction reads it mid-measure, where the derived would force a
	// layout read (VR-4). It lags one flush when windowing toggles.
	let rootWindowingActive = false;
	$effect(() => {
		rootWindowingActive = topWindowing.window.active;
	});

	// Whether the editor corrects scroll on a height change; in host mode without windowing the
	// browser's scroll anchoring does it instead.
	function ownsScrollCorrection(): boolean {
		return !hostScroll || rootWindowingActive;
	}

	/* -------------------------------------------------------------------------- */
	/*                                 Public API                                 */
	/* -------------------------------------------------------------------------- */

	// The kind alone, never the node, so a host holds no handle into the tree.
	export function getBlockKindAt(path: number[]): AnyBlockKind | null {
		return blockNodeAt(doc, path)?.kind ?? null;
	}

	/** A snapshot of the current selection with copied paths, or null when nothing is focused.
	 *  Reading mode has no caret, so a collapsed one the browser holds for a moment reads as null. */
	function getSelection(): EditorSelection | null {
		const selection = readCurrentSelection(selectionState, blockRefs);
		if (!selection || reading.mode() !== 'reading') return selection;
		return !selection.focus.cellCoordinate && isCollapsed(selection) ? null : selection;
	}

	/** The blocks a block type's command runs on with none given, and over a selection across blocks
	 *  the step their runs share. */
	function placingBlocks(kinds: ReadonlySet<string>): PlacingBlocks {
		const selection = getSelection();
		if (!selection) return { blocks: [] };
		const { paths, across } = placingPaths(doc, selection, kinds);
		const blocks = paths.map((at) => documentRead.blockOf(blockNodeAt(doc, at)!, at));
		if (!across) return { blocks };
		// The selection the step opened over comes back once its writes land, as Mod+B's does.
		const step = (run: () => void) => {
			const { path, offset } = selection.focus;
			void controller
				.undoStep({ path: docPathFrom(path), offset }, async () => run())
				.then(() => caretLanding.restore(selection));
		};
		return { blocks, step };
	}

	function caretAt(path: number[], offset = 0): EditorSelection {
		return { anchor: { path, offset }, focus: { path, offset } };
	}

	// Read off the placed selection, not the requested one: a caret aimed into a hidden body lands
	// on its title row. Reading mode places none, so the block that took focus answers there.
	function focusInView(): boolean {
		const focus = getSelection()?.focus;
		if (focus) return scrollOwner.isInView(selectionState.cellLandingFor(focus).path);
		const active = effectiveMode === 'reading' ? document.activeElement : null;
		const path = active && findSurfacePathForElement(active);
		return !!path && scrollOwner.isInView(path);
	}

	/** True only if the selection was placed and its focus block is in view; a programmatic
	 *  scroll before it finishes makes it false, a user scroll does not. */
	async function setSelection(selection: EditorSelection): Promise<boolean> {
		if (asking.refuses('select')) return false;
		return (await caretLanding.restore(selection)) === 'applied' && focusInView();
	}

	function landInText(): boolean {
		const index = doc.children.length - 1;
		if (index < 0 || !endsInProse(doc.children[index], reading)) return false;
		void caretLanding.land({ path: docPathFrom([index]), offset: CURSOR_END });
		return true;
	}

	// The caret search a click on empty space runs, minus the event checks a host has done.
	function placeCaretAtPoint(x: number, y: number): boolean {
		return editorEl ? rootGestures.placeCaretAtPoint(editorEl, x, y) : false;
	}

	// The entry points below only find the focused editable; the rules live in the editable.
	const focusedSurface = createFocusedSurface({
		get editorEl() {
			return editorEl;
		},
		selection: selectionState,
		getDoc,
		getBlockComponent
	});

	export function edit(): Draft {
		return drafts.edit();
	}

	const remoteWrites = createRemoteWrites({
		controller,
		holds,
		events,
		source: bytes.source,
		composition,
		composing: composingBytes
	});

	// The top-level block holding the composition, found by id: a path read off the page lags a write
	// that renumbered it in this turn. Where none can be told, the whole document.
	function composingBytes(): { from: number; to: number } | null {
		const host = composition.host();
		if (!host && !composition.live()) return null;
		const top = host && idsHolding(host)?.at(-1);
		const block = top ? bytes.layout().block([plainIds.indexOf(top)]) : undefined;
		return block ? { from: block.from, to: block.to } : { from: 0, to: bytes.source().length };
	}

	export function applyChanges(changes: readonly Change[], options?: { origin?: unknown }): void {
		remoteWrites.apply(changes, options?.origin);
	}

	export async function insertMarkdown(
		md: string,
		options?: InsertMarkdownOptions
	): Promise<boolean> {
		const draft = drafts.edit().insertAsPaste(md, options?.placement === 'below');
		return (await draft.commit()).ok;
	}

	function runCommand(commandId: string, arg?: unknown): boolean {
		if (asking.refuses('run')) return false;
		if (!startsAlone({ starts, events, holds })) return false;
		return runCommandById(commandId as AnyCommandId, arg, focusedSurface.commandTarget(), commands);
	}

	// Asks through `runCommand`'s own dispatch, so a toolbar greys out exactly what a click refuses.
	function canRunCommand(commandId: string): boolean {
		return canRunCommandById(commandId as AnyCommandId, focusedSurface.commandTarget(), commands);
	}

	// The focused editable reports its toggle state from the bytes the toggle would rewrite.
	export function isCommandActive(commandId: string): boolean {
		return isCommandActiveById(commandId as AnyCommandId, focusedSurface.commandTarget(), commands);
	}

	export function getSearch(): SearchState {
		return searchState;
	}

	// Recomposed per call: the registries are process-global and not reactive.
	export function reservedChords(): ReadonlySet<string> {
		return collectReservedChords({
			searchBar,
			keybindings: overridesMap,
			activation: activePlugins
		});
	}

	const keyClaims = createKeyClaims({
		root: () => editorEl,
		searchBarEnabled: () => searchBar,
		searchOpen: () => searchState.isOpen,
		menusTakeKeys: () => menuPresence.takesKeys,
		menuTakesEscape: () => menuPresence.takesEscape,
		inlineMenu,
		opensLinkCard: (e) => opensLinkCard(e, linkCard, getDoc(), commands),
		containerChords,
		selection: selectionState,
		getDoc,
		bytes,
		reading,
		commands,
		isHostChrome,
		isFindBar,
		heldRangeInput
	});

	function claimsChord(event: KeyboardEvent): boolean {
		return keyClaims.claims(event);
	}

	/* -------------------------------------------------------------------------- */
	/*                The editor object a plugin's setup also gets                */
	/* -------------------------------------------------------------------------- */

	const pluginList = $derived(pluginNames);
	const mode = $derived(modeOf(effectiveMode));
	const themeName = $derived(theme);
	// Read again whenever `use` changes the list.
	const inserts = $derived.by(() => (void pluginNames, insertRows(activePlugins)));
	// A new `Doc` at each write; the read keeps one per version.
	const currentDoc = $derived.by(() => (void contentVersion.read(), documentRead.doc()));
	const currentSelection = $derived.by(
		() => (void contentVersion.read(), void selectionMoves, pluginSelection())
	);
	const canImportImages = $derived(rootPaste.canImportImages());
	export {
		pluginList as plugins,
		mode,
		themeName as theme,
		inserts,
		currentDoc as doc,
		currentSelection as selection,
		canImportImages,
		rootElement as element
	};

	const pluginEvents: PluginEventReads = {
		edit: (event) => documentRead.editInfo(event),
		selection: () => pluginSelection(),
		doc: () => documentRead.doc(),
		listenForEdits: () => documentRead.listenForEdits()
	};

	export function on<K extends keyof Events>(
		event: K,
		listen: (payload: Events[K]) => void
	): () => void {
		return onPluginEvent(events, pluginEvents, event, listen);
	}

	const selectionReads = {
		byteOf: (path: readonly number[], offset: number) => documentRead.byteOf(path, offset),
		leafAt: (at: number) => documentRead.leafAt(at),
		blockOf: (node: NodeView, path: readonly number[]) => documentRead.blockOf(node, path),
		pathOf: (block: Block) => documentRead.pathOf(block),
		nodeAt: (path: readonly number[]) => blockNodeAt(doc, path),
		wholeEnds: ({ anchor, focus }: EditorSelection) => wholeEnds(doc, anchor, focus)
	};
	let selectionRead: {
		version: number;
		at: EditorSelection | null;
		read: Selection | null;
	} | null = null;

	// One object until the next write or selection change.
	function pluginSelection(): Selection | null {
		const at = getSelection();
		const version = untrack(contentVersion.read);
		if (selectionRead?.version !== version || !selectionsEqual(selectionRead.at, at)) {
			selectionRead = { version, at, read: selectionOf(selectionReads, at) };
		}
		return selectionRead.read;
	}

	export function select(input: SelectionInput): Promise<boolean> {
		const target = selectionTarget(selectionReads, input);
		return target ? setSelection(target) : Promise.resolve(false);
	}

	export const view = editorView.view;

	export function load(text: string): Doc {
		documentSwap.load(text);
		return documentRead.doc();
	}

	// A local write the prop's next change replaces.
	export function setMode(next: PresentationMode): void {
		presentationMode = next;
	}

	export function setTheme(next: string): void {
		theme = next;
	}

	// A command value runs by the id this editor gave it; one this editor doesn't run, nowhere.
	const commandIdOf = (command: Command<unknown, never> | string) =>
		typeof command === 'string' ? command : contributions.command(command)?.id;

	export function run(command: Command<unknown, never> | string, arg?: unknown): boolean {
		const id = commandIdOf(command);
		return id !== undefined && runCommand(id, arg);
	}

	export function can(command: Command<unknown, never> | string, arg?: unknown): boolean {
		const id = commandIdOf(command);
		return (
			id !== undefined &&
			canRunCommandById(id as AnyCommandId, focusedSurface.commandTarget(), commands, arg)
		);
	}

	export function claims(event: KeyboardEvent): boolean {
		return claimsChord(event);
	}

	export function openMenu<R>(menu: CaretMenu<R>, query?: string): boolean {
		if (asking.refuses('openMenu')) return false;
		// It types the menu's trigger, a write.
		if (!startsAlone({ starts, events, holds })) return false;
		return inlineMenu.openMenu(menu as CaretMenu<unknown>, query);
	}

	export function blockAt(at: number): Block | null {
		return documentRead.blockAt(at);
	}

	export function repaint(blocks?: readonly Block[]): void {
		repaintPlugin(null, blocks);
	}

	export function importImages(files: readonly File[], place: ImportPlace): ImportTicket {
		return rootPaste.importImages(files, documentRead.pathOf(place.into), place.slot);
	}

	export function openRows(
		action: SelectionAction,
		range: { readonly from: number; readonly to: number },
		anchor: DOMRect | { readonly x: number; readonly y: number } | MarkAt,
		pointer?: (inside: boolean) => void
	): OpenRows {
		if (asking.refuses('openRows')) return UNOPENED_ROWS;
		const group = selectionActions.over(action, { from: range.from, to: range.to });
		if (!group) return UNOPENED_ROWS;
		const point = rowsPoint('rects' in anchor ? anchor.anchor : anchor);
		// Pinned to the block holding the range, so the rows follow it through a scroll.
		const path = documentRead.pathAt(group.captured.range.from);
		const block = (path && getBlockElByPath(path)) ?? editorEl ?? document.body;
		// Rows a resting pointer opened leave the caret its keys; anything else was asked for.
		const hovered = 'rects' in anchor && anchor.handler === 'hover';
		return rootMenus.openGroup(group, point, block, { takesKeys: !hovered, pointer });
	}

	// Just under a rect, clear of a mark drawn along its bottom edge.
	function rowsPoint(anchor: DOMRect | { readonly x: number; readonly y: number }) {
		return 'bottom' in anchor
			? { x: anchor.left, y: anchor.bottom + 4 }
			: { x: anchor.x, y: anchor.y };
	}

	/** The plugins the editor runs: the list as written, its plugin values with their definitions
	 *  read, the block types they hold, and the names turned on. */
	interface RunningList {
		entries: typeof pluginEntries;
		units: readonly InstalledPlugin[];
		blocks: typeof ownBlocks;
		names: readonly string[];
	}

	/** Makes `list` the one the editor runs; its definitions are read already. */
	function runList(list: RunningList): void {
		pluginEntries = list.entries;
		units = list.units;
		ownBlocks = list.blocks;
		inlineMenu.setMenus(contributions.menus);
		activePlugins.set(list.names);
		pluginNames = activePlugins.names;
	}

	/** A plugin's own throw, or one naming no plugin: the re-read's, or a `use` refused. */
	type UseFailure = PluginError | { cause: unknown };

	const hearFailure = (said: UseFailure) =>
		'plugin' in said ? reportPluginError(said) : emitCommitError(events, { error: said.cause });

	/** Installs `entries` (block types to `held`), detaches what leaves `was` into `detached`, runs
	 *  the new list, reads the document again where it reads differently, attaches what joins. */
	function changeList(
		entries: PluginsProp,
		was: RunningList,
		detached: string[],
		held: (blocks: typeof ownBlocks) => void
	): UseFailure | null {
		const kept = installList(entries, was.units);
		// A list that reads the text as the last one did keeps the tree, the selection and its types.
		const rereads = !readsAlike(was.units, kept);
		// Both lists' block types are held until the call lands, so one in both keeps its facts.
		const blocks = rereads ? installOwn(kept) : was.blocks;
		held(blocks);
		const names = runningNames(kept);
		// A plugin listed again with other options starts over on them.
		const replaced = (name: string) =>
			was.units.find((u) => u.name === name)?.contribution !==
			kept.find((u) => u.name === name)?.contribution;
		const leaving = was.names.filter((name) => !names.includes(name) || replaced(name));
		const joining = names.filter((name) => !was.names.includes(name) || replaced(name));
		// Before the new list runs: a plugin cleans up still turned on, so what it writes lands.
		for (const name of leaving) {
			detached.push(name);
			pluginContexts.detach(name);
		}
		runList({ entries, units: kept, blocks, names });
		try {
			if (rereads) documentSwap.reparse();
		} catch (cause) {
			return { cause };
		}
		return pluginContexts.attach(joining);
	}

	/** Turns plugins on and off, reading the document again where the new list reads it otherwise.
	 *  A call that fails part way leaves the editor running the list it ran and says so on `error`. */
	export function use(next: PluginsProp): void {
		// Started from a plugin's `setup` or cleanup while the list changes: refused as a write inside a
		// write is. A dev build throws into that plugin, whose report says it; production says it after.
		if (afterUse) {
			const error = new Error('aragonite: `use` called while the plugin list is changing');
			if (devChecksOn) throw error;
			return void afterUse.push({ cause: error });
		}
		// Before the list changes: the re-read below is a write, refused inside another.
		if (writeOpen({ starts, events })) return;
		const was: RunningList = {
			entries: pluginEntries,
			units,
			blocks: ownBlocks,
			names: activePlugins.names
		};
		const tree = doc;
		const entries = next;
		let failure = null as UseFailure | null;
		const waiting: UseFailure[] = [];
		// One selection change for the whole call, announced once the list is settled.
		selectionState.batch(() => {
			afterUse = waiting;
			try {
				let blocks: typeof ownBlocks | null = null;
				// Until the new list is installed, every report waiting is its install's.
				let installSaid = Infinity;
				const detached: string[] = [];
				try {
					failure = changeList(entries, was, detached, (held) => {
						blocks = held;
						installSaid = waiting.length;
					});
				} catch (cause) {
					failure = { cause };
				}
				const own = blocks as typeof ownBlocks | null;
				if (!failure) return void (own !== was.blocks && was.blocks.release());
				// A list that never ran left nothing out, so what its install said is dropped.
				waiting.splice(0, installSaid);
				contributions.read(was.units);
				runList(was);
				if (own !== was.blocks) own?.release();
				try {
					if (doc !== tree) documentSwap.reparse();
				} catch (cause) {
					waiting.push({ cause });
				}
				pluginContexts.attachAgain(detached);
			} finally {
				// Settled before the batch announces, so a handler of that selection change may `use`.
				afterUse = null;
			}
		});
		waiting.forEach(hearFailure);
		if (!failure) return;
		// Last: a dev build throws the re-read's failure back to the caller.
		if ('plugin' in failure) reportPluginError(failure);
		else failWrite({ events }, failure.cause);
	}

	// The text checked against the tree, for a bug report and the test surface.
	const checkedText = currentSource.read;
	const diagnostics = createEditorDiagnostics({
		getSelection,
		getSource: checkedText,
		operationsLog,
		recorder: {
			root: () => editorEl ?? null,
			contentVersion: contentVersion.read,
			presentationMode: () => effectiveMode,
			caret: () => caret,
			rawPoint: (node, offset) => (editorEl ? readDomPoint(editorEl, node, offset) : null)
		}
	});
	onDestroy(diagnostics.dispose);

	export function getDiagnostics(): EditorDiagnostics {
		return diagnostics;
	}

	// Compile-time conformance: the published handle can't drift from the exports.
	void ({
		id,
		getBlockKindAt,
		edit,
		applyChanges,
		insertMarkdown,
		isCommandActive,
		getSearch,
		getDiagnostics,
		reservedChords,
		use,
		get plugins() {
			return pluginList;
		},
		get mode() {
			return mode;
		},
		get theme() {
			return themeName;
		},
		get inserts() {
			return inserts;
		},
		get doc() {
			return documentRead.doc();
		},
		get selection() {
			return pluginSelection();
		},
		get canImportImages() {
			return canImportImages;
		},
		get element() {
			return rootElement;
		},
		view,
		load,
		setMode,
		setTheme,
		on,
		run,
		can,
		claims,
		openMenu,
		openRows,
		blockAt,
		select,
		repaint,
		importImages
	} satisfies EditorInstance);

	/* -------------------------------------------------------------------------- */
	/*                              Test-only hooks                               */
	/* -------------------------------------------------------------------------- */

	export const __test: EditorTestSurface = {
		getDocument: () => doc,
		getGrammar: () => editorGrammar,
		getContentVersion: contentVersion.read,
		getBlockComponent,
		getUndoStack: () => undoManager.getStacks(),
		getOperationsLog: () => operationsLog,
		ownsRange: () => selectionState.ownsRange,
		recordsWrites: () => drafts.watching(),
		getGapCaret: () => selectionState.gapCaret,
		getKeyFocus: (e) => keyClaims.readKeyFocus(e),
		getDecorationEngine: () => decorationEngine,
		getHeightOracle: () => heightOracle,
		getBlockIds: () => plainIds,
		getMeasuredIds: () => heightOracle.measuredIds(),
		getListTree: () => listTree,
		getWidthVersion: layout.widthVersion,
		setBlockRefSlot: blockRefSlots.set,
		getDrawnCaret: () => drawnCaret,
		getCaretWriter: () => caretWriter,
		spliceSource: (source, caret, op) =>
			controller.commitSource({
				changes: changesBetween(bytes.source(), source),
				caret,
				op,
				snapshot: { path: docPathFrom([0]), offset: 0 }
			}),
		byteOf: (path, offset) => bytes.layout().byteOf(path, offset),
		keptSource: bytes.source,
		readSource: checkedText,
		getPathSelection: getSelection,
		setPathSelection: setSelection,
		placeCaretAtPoint,
		getEventChannel: () => events,
		getEditorRects: () => rects
	};
</script>

<!-- tabindex="-1": an unmounted block hands focus here rather than to <body>, and the root
	stays out of the tab order. -->
<div
	class="editor"
	data-editor-theme={theme}
	data-scroll-mode={hostScroll ? 'host' : undefined}
	data-windowing={topWindowing.window.active ? 'active' : undefined}
	data-presentation={effectiveMode === 'source' ? undefined : effectiveMode}
	data-plain-click-follows={plainClickFollows ? '' : undefined}
	bind:this={editorEl}
	tabindex="-1"
	role="group"
	aria-label={EDITOR_LABEL}
	oncontextmenu={rootMenus.onRootContextMenu}
	onpointermove={decorationEngine.markHover.move}
	onpointerleave={decorationEngine.markHover.leave}
>
	{#if searchBar}
		<!-- A zero-height sticky anchor; portaled out, it brings the editor's token scope instead,
		     since custom properties resolve by DOM ancestry. -->
		<div
			class:search-anchor={!searchBarAnchor}
			class:aragonite-editor-portal={!!searchBarAnchor}
			class:aragonite-editor-theme={!!searchBarAnchor && inThemedScope}
			data-editor-theme={searchBarAnchor ? theme : undefined}
			bind:this={findBarEl}
			{@attach portalInto(searchBarAnchor)}
		>
			<SearchBar
				replaceExpanded={replaceExpanded && canReplace}
				onToggleReplace={() => (replaceExpanded = canReplace && !replaceExpanded)}
				editorRoot={() => editorEl}
			/>
		</div>
	{/if}
	<!-- One `em` tall and out of flow, so its box reports the root's font size. -->
	<div class="type-scale-probe" bind:this={typeScaleProbeEl} aria-hidden="true"></div>
	<!-- The root's padding box wide and zero tall, so its box reports the root's width only. -->
	<div class="width-probe" bind:this={widthProbeEl} aria-hidden="true"></div>
	{#if header}
		<!-- A sibling of the block list: windowing needs the list as a direct child of the root. -->
		<div class="editor-header" data-host-content bind:this={headerEl}>{@render header()}</div>
	{/if}
	<BlockList
		children={doc.children}
		{blockIds}
		slots={blockRefSlots}
		parentPath={[]}
		window={topWindowing.window}
		reordersFrom={0}
	/>
	<!-- Where `view.overlay` and `view.pin` put a plugin's element: in the scroll content, outside the blocks. -->
	<div class="editor-overlays" data-host-content bind:this={overlayLayerEl}></div>
	<SelectionGapFill getEditorEl={() => editorEl ?? null} />
	{#if effectiveMode !== 'reading'}
		<SelectionHandles finger={() => fingerPress} {getBlockComponent} />
	{/if}
	<!-- A sibling of the block list, like the header. -->
	<TailInsert
		{blockEdit}
		childCount={doc.children.length}
		readOnly={effectiveMode === 'reading'}
		{landInText}
	/>
	{#if blockMenu}
		<BlockMenu
			x={blockMenu.x}
			y={blockMenu.y}
			anchor={blockMenu.anchor}
			items={blockMenu.items}
			label={blockMenu.label}
			onPick={blockMenu.pick}
			onPointer={blockMenu.pointer}
			takesKeys={blockMenu.takesKeys}
			onClose={() => swapMenu(null)}
			{menuPresence}
		/>
	{/if}
	{#if (selectionToolbar || fingerPress) && effectiveMode !== 'reading'}
		<SelectionToolbar
			editor={{
				getSelection,
				getRects: () => rects,
				getBlockKindAt,
				runCommand,
				canRunCommand,
				isCommandActive,
				getEvents: () => events
			}}
			root={editorEl}
			finger={() => fingerPress}
			formatting={() => selectionToolbar}
			clipboard={menuClipboard}
			{menuPresence}
			actions={selectionActions}
		/>
	{/if}
	<ImageOverlayHost
		{inlineRange}
		{events}
		{getDoc}
		getContentVersion={contentVersion.read}
		getEditorEl={() => editorEl ?? null}
		lifetime={lifetimeController.signal}
		{menuPresence}
		holdSpan={holdBytes}
		fieldCaret={imageFieldCaret}
		editorTakesChord={claimsChord}
		track={layoutTrack.track}
	/>
	<LinkCardHost
		card={linkCard}
		{inlineRange}
		{getDoc}
		getEditorEl={() => editorEl ?? null}
		measureRange={rects.rangeRects}
		{activateLink}
		resolveLinkUrl={resolveLinkUrlImpl}
		caretRestore={linkCardCaret}
		{reading}
		{menuPresence}
		{commands}
		track={layoutTrack.track}
	/>
	<InlineMenuHost
		menu={inlineMenu}
		{events}
		{menuPresence}
		getEditorEl={() => editorEl ?? null}
		{getBlockElByPath}
		measureRange={rects.rangeRects}
	/>
	<div class="editor-sr-live" role="status" aria-live="polite">{selectionDescription}</div>
	<div class="editor-sr-live-reorder" role="status" aria-live="polite">{editAnnouncement}</div>
	<div class="editor-sr-live-kind" role="status" aria-live="polite">{kindAnnouncement}</div>
	{#if reorderLine}
		<div
			class="reorder-line"
			style="left:{reorderLine.left}px;top:{reorderLine.top}px;width:{reorderLine.width}px"
			style:height={reorderLine.height && `${reorderLine.height}px`}
		></div>
	{/if}
	{#if dropCaret}
		<div
			class="drop-caret"
			style="left:{dropCaret.left}px;top:{dropCaret.top}px;height:{dropCaret.height}px"
		></div>
	{/if}
	{#if reorderGhost}
		<div class="reorder-ghost" style="left:{reorderGhost.clientX}px;top:{reorderGhost.clientY}px">
			{reorderGhost.label}
		</div>
	{/if}
</div>

<style>
	.editor {
		width: 100%;
		/* Fills a host that has a height, and grows with its content in one that has none. */
		height: 100%;
		flex: 1;
		/* Wider on the left to hold the drag handle's gutter. */
		padding: 1rem 1rem 1rem 1.5rem;
		font-family: var(--font-editor, ui-monospace, monospace);
		/* Every construct sizes in `em` off this. */
		font-size: var(--editor-font-size, 1rem);
		line-height: 1.6;
		/* The host's text color, else the page's own, since the editor paints no background. */
		color: var(--md-page-text);
		min-height: 200px;
		overflow-y: auto;
		/* The editor corrects scroll by hand; browser anchoring would correct twice (VR-2). */
		overflow-anchor: none;
		scrollbar-width: thin;
		scrollbar-color: var(--md-color-border) transparent;
		/* Containing block for the image overlay portal, and for `.width-probe`, whose width is the
		   root's only while this holds. */
		position: relative;
	}

	/* Host scroll: an ancestor scrolls, and without windowing the browser's anchoring holds the
	   position, so it is restored. */
	.editor[data-scroll-mode='host'] {
		overflow-y: visible;
		overflow-anchor: auto;
		min-height: 0;
		height: auto;
		flex: none;
		border: none;
		padding: 0;
	}

	/* With windowing on, the editor corrects scroll itself, so its subtree leaves the host's
	   anchor candidates (VR-2). */
	.editor[data-scroll-mode='host'][data-windowing='active'] {
		overflow-anchor: none;
	}

	/* A zero-height origin at the scroll content's corner, which each overlay is placed from. Root
	   wide, so an overlay sizes to its content rather than to a zero-width box. */
	.editor-overlays {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		z-index: 4;
	}

	/* Out of layout, but never `display: none`, which stops a ResizeObserver reporting. */
	.type-scale-probe,
	.width-probe {
		position: absolute;
		top: 0;
		left: 0;
		visibility: hidden;
		pointer-events: none;
	}

	.type-scale-probe {
		width: 0;
		height: 1em;
	}

	.width-probe {
		right: 0;
		height: 0;
	}

	.search-anchor {
		position: sticky;
		top: 0;
		height: 0;
		z-index: 5;
	}

	/* Sticky would resolve against the host's scroller and float over unrelated page content. */
	.editor[data-scroll-mode='host'] .search-anchor {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
	}

	.editor::-webkit-scrollbar {
		width: 6px;
	}

	.editor::-webkit-scrollbar-track {
		background: transparent;
	}

	.editor::-webkit-scrollbar-thumb {
		background: var(--md-color-ui-muted);
		border-radius: 3px;
	}

	.editor::-webkit-scrollbar-thumb:hover {
		background: var(--md-color-ui-dulled);
	}

	.editor-sr-live,
	.editor-sr-live-reorder,
	.editor-sr-live-kind {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	/* A nested drag stays inside its container, so the container takes a faint wash, not an
	   outline. */
	:global(.reorder-scope) {
		background: var(--reorder-scope-bg, rgba(100, 150, 255, 0.14));
		border-radius: 4px;
		transition: background-color 0.12s ease;
	}

	/* Fixed, since the rects are client coordinates. */
	.reorder-line {
		position: fixed;
		height: 2px;
		background: var(--md-reorder-indicator);
		border-radius: 2px;
		pointer-events: none;
		z-index: 20;
	}

	/* Replaces the browser's drop caret, which goes with the drop the editor cancels. */
	.drop-caret {
		position: fixed;
		width: 1.5px;
		background: var(--md-page-text);
		pointer-events: none;
		z-index: 20;
	}

	.reorder-ghost {
		position: fixed;
		transform: translate(0.75rem, 0.5rem);
		max-width: 16rem;
		padding: 0.15rem 0.5rem;
		font-size: 0.85em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		background: var(--md-reorder-indicator);
		color: #fff;
		border-radius: 4px;
		opacity: 0.9;
		pointer-events: none;
		z-index: 21;
	}
</style>
