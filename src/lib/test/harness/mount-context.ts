// The standard editor context a block component reads when mounted on its own, so a test can
// mount one block without listing everything the root provides, and only this file changes when a
// new required context appears. `overrides` takes a per-key value or part of a group's members.

import { createCompositionTracker } from '#lib/browser/composition.js';
import { vi } from 'vitest';
import {
	BLOCK_EDIT_KEY,
	CONTAINER_EDIT_KEY,
	EDITOR_DOC_KEY,
	EDITOR_POLICIES_KEY,
	EDITOR_SERVICES_KEY,
	FOCUS_KEY,
	HISTORY_KEY,
	type EditorDoc,
	type EditorPolicies,
	type EditorServices
} from '#lib/editor-keys.js';
import type {
	BlockEditActions,
	ContainerEditActions,
	FocusActions
} from '#lib/action-contracts.js';
import type { Document } from '#lib/core/nodes.js';
import type { Editor } from '#lib/schema/plugin-unit.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import type { CommandDispatchContext } from '#lib/schema/block-commands.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { createDecorationEngine } from '#lib/decorations/decoration-state.svelte.js';
import { createDocumentRead } from '#lib/editor-actions/commit/document-read.js';
import { serialize } from '#lib/core/serializer.js';
import {
	createLinkCardState,
	linkCardGates
} from '#lib/components/link-card/link-card-state.svelte.js';
import { createMenuPresence } from '#lib/components/menu/menu-presence.svelte.js';
import { createReadingFocus } from '#lib/components/editor-root/reading-focus.svelte.js';
import { idleDraftRegistry } from './drafts';
import { createShownSourceState } from '#lib/components/blocks/text/shown-source.svelte.js';
import { createDocumentStamps } from '#lib/editor-actions/commit/document-stamp.js';
import { createEditorEvents } from '#lib/editor-events.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { coverRange, rangeCoverage } from '#lib/selection/range-coverage.js';
import { rangePaint } from '#lib/selection/range-bytes.js';
import { documentLayout } from '#lib/range-edit/layout.js';
import { createScrollOwner } from '#lib/windowing/scroll-owner.js';
import { createAutoPairRecord } from '#lib/components/blocks/text/auto-pair-record.js';
import { createHeightOracle } from '#lib/windowing/height-estimator.js';
import { createListTree } from '#lib/windowing/list-tree.js';
import { HEIGHT_ESTIMATES } from '#lib/windowing/typography-estimates.js';
import {
	makeCaretMemory,
	makeStubBlockEdit,
	makeStubContainerEdit,
	makeStubFocus
} from './editor-actions';
import { fixtureGrammar, fixtureReading, fixtureActivation } from './fixture-grammar';
import { freshBytes } from './copied-text';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { createWidgetEdgeHolder, type EditorDrawnCaret } from '#lib/caret/drawn-caret.svelte.js';
import { bindActivationClick, createPressTracker } from '#lib/activation-click.js';
import { createTextMoves } from '#lib/components/overlays/text-moves.js';
import { rangeHolder } from '#lib/selection/held-selection.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { standingHold, unmountedRangeInput } from '#lib/test/harness/held-range-input.js';

interface HistoryStub {
	requestUndo: () => void;
	requestRedo: () => void;
}

export interface MountContextOverrides {
	blockEdit?: BlockEditActions;
	focus?: FocusActions;
	history?: HistoryStub;
	containerEdit?: ContainerEditActions;
	services?: Partial<EditorServices>;
	policies?: Partial<EditorPolicies>;
	/** The presentation mode the block reads, `'source'` unless given. */
	mode?: () => PresentationMode;
	/** Members of the editor's command context, over the stub defaults. */
	commands?: Partial<CommandDispatchContext>;
	/** Overrides one group; the document getter is the `doc` member (`doc: { doc: () => d }`). */
	doc?: Partial<EditorDoc>;
}

/** Draws no caret, but holds the widget edge a click meant the way the editor's drawn caret does. */
function bareDrawnCaret(): EditorDrawnCaret {
	const widgetEdge = createWidgetEdgeHolder(() => {});
	return {
		request: () => {},
		register: () => () => {},
		armWidgetEdge: widgetEdge.arm,
		widgetEdgeFor: widgetEdge.heldFor,
		pulse: () => {}
	};
}

/** A member a bare mount calls gets its empty production factory, since a partial stub breaks
 *  when a component reaches one more member; the rest keep a `{}` cast. */
function stubbedServices(getDoc: () => DocumentView): EditorServices {
	const selection = createSelectionState();
	const stamps = createDocumentStamps();
	return {
		caretWriter: testCaretWriter,
		heldRangeInput: unmountedRangeInput,
		events: createEditorEvents(),
		// Real, not a cast: BlockHost and its overlays call four members of the decorations
		// service during mount, and one with no sources answers all of them honestly.
		decorations: createDecorationEngine({ getDoc }),
		read: createDocumentRead({
			getDoc,
			measured: () => measured(getDoc()),
			typeOf: (kind) => ({ name: kind, label: kind }),
			reading: { grammar: fixtureGrammar, resolver: undefined, resolverSignature: '' },
			version: () => 0,
			source: () => serialize(getDoc())
		}),
		selection,
		rangeCoverage: () => null,
		rangePaint: () => null,
		search: {} as EditorServices['search'],
		caretMemory: makeCaretMemory(),
		drawnCaret: bareDrawnCaret(),
		// Real and uninstalled: no root listens for a dropped composition in a bare mount.
		composition: createCompositionTracker(),
		autoPairs: createAutoPairRecord(),
		// Filled in by `editorMountContext`, which builds it over the document group's scroll host.
		scrollOwner: {} as EditorServices['scrollOwner'],
		// Real: a `link.openCard` keypress asks it to record a target, and the entry rule reads it
		// back. The checks mirror production; a bare mount has no bytes, so a target stays put.
		linkCard: createLinkCardState(linkCardGates(selection, () => {}, standingHold)),
		// A bare mount has no inline menu, so no block is ever a combobox.
		inlineMenuCombobox: () => null,
		// Filled in by `editorMountContext`, which reads the mode off the document group.
		menuPresence: {} as EditorServices['menuPresence'],
		// Filled in by `editorMountContext`, which reads the mode off the document group.
		readingFocus: {} as EditorServices['readingFocus'],
		containerChords: {} as EditorServices['containerChords'],
		dragSlot: () => null,
		importsIn: () => [],
		// A bare mount has no editor root to take a range's copy, and no block to paste into.
		menuClipboard: { take: () => null, pasteTarget: () => null, copyOf: () => null },
		stamps,
		drafts: idleDraftRegistry(stamps),
		holdSpan: standingHold,
		shownSource: createShownSourceState(),
		// The members a format toggle or a compositionend reaches on a bare mount; the rest keep the
		// cast.
		controller: {
			flushDebouncedCheckpoint: () => {},
			undoStep: async (_seed: unknown, run: () => Promise<unknown>) => void (await run()),
			endContinuedBurst: () => {},
			typingBurstOpen: (): boolean => false,
			onTypingBurstEnd: (_listener: () => void) => () => {}
		} as EditorServices['controller'],
		caretLanding: {} as EditorServices['caretLanding'],
		rootFocus: makeStubFocus(),
		pasteCoordinator: {} as EditorServices['pasteCoordinator'],
		reorder: {} as EditorServices['reorder'],
		grammar: fixtureGrammar,
		activePlugins: fixtureActivation,
		rects: {} as EditorServices['rects'],
		// Filled in by `editorMountContext`, which reads the other groups' overrides.
		commands: {} as EditorServices['commands'],
		// A bare mount has no announcer and no host to show a label on.
		kindCue: { afterTypedWrite: async () => {}, labelAt: () => undefined, dismiss: () => {} },
		presses: createPressTracker(),
		finger: () => false,
		textMoves: createTextMoves()
	};
}

function stubbedPolicies(): EditorPolicies {
	return {
		resolveImageUrl: (u) => u,
		imageCrossOrigin: () => null,
		resolveLinkUrl: (u) => u,
		imageLoadPolicy: () => 'auto',
		blockDragHandles: () => false,
		placeholder: () => null,
		theme: () => 'dark',
		activationClick: bindActivationClick(
			() => 'source',
			() => 'modifier',
			createPressTracker()
		),
		onPasteImage: () => undefined,
		onRunCode: () => undefined,
		codeMenuItems: () => undefined,
		browserSpellcheck: () => true,
		brokenImageUrls: new Set<string>()
	};
}

// A block mounted alone draws a plugin's widget, which holds its editor; any use of it throws, so
// a test that needs one mounts an editor instead.
function aloneEditor(plugin: string): Editor {
	return new Proxy({} as Editor, {
		get(_target, member) {
			if (typeof member === 'symbol' || member === 'then') return undefined;
			throw new Error(`a block mounted alone has no editor: plugin '${plugin}' read ${member}`);
		}
	});
}

function stubbedDoc(emptyDoc: Document): EditorDoc {
	// Fresh on every read: with no reactive graph to invalidate a memo, always missing is the only
	// answer that is never stale. A test measuring memo hits supplies its own.
	let version = 0;
	return {
		doc: () => emptyDoc,
		contentVersion: () => ++version,
		piecesVersion: () => version,
		reading: fixtureReading(),
		// Replaced below by one over the document a test hands in.
		bytes: freshBytes(() => emptyDoc),
		scopedEditor: aloneEditor,
		lifetime: new AbortController().signal,
		editorRoot: () => null,
		blockElLookup: () => null,
		focusedPath: () => null,
		// Real, not a cast: a windowed container (list, table) builds its height
		// table during init and would throw on a bare object.
		heightOracle: createHeightOracle({
			lineHeight: HEIGHT_ESTIMATES.proseLineHeight,
			codeLineHeight: HEIGHT_ESTIMATES.codeLineHeight,
			avgCharWidth: HEIGHT_ESTIMATES.avgCharWidth,
			blockChrome: HEIGHT_ESTIMATES.blockChrome,
			imageBlockMinHeight: HEIGHT_ESTIMATES.imageBlockMinHeight
		}),
		// No write reaches a bare mount's tree.
		followWrites: () => () => {},
		// No root list registers in a bare mount, so the tree holds nothing to read.
		listTree: createListTree({
			getScrollTop: () => null,
			getViewportHeight: () => 0,
			getFocusPath: () => null
		}),
		scrollHost: () => null,
		// Replaced by `editorMountContext` with the scroll owner's port.
		scrollport: () => null,
		widthVersion: () => 0,
		viewportHeightVersion: () => 0
	};
}

export function editorMountContext(overrides: MountContextOverrides = {}): Map<symbol, unknown> {
	const emptyDoc: Document = { kind: 'document', prefix: '', children: [], suffix: '' };
	// The document group is assembled first, so services that read the document (decorations)
	// see the override rather than the empty placeholder.
	const policies: EditorPolicies = { ...stubbedPolicies(), ...overrides.policies };
	const docBase = stubbedDoc(emptyDoc);
	// The reading follows the services' grammar and the policies' mode unless a test supplies its
	// own. The grammar is a getter because the services are built from the document below.
	docBase.reading = fixtureReading({
		get grammar() {
			return services.grammar;
		},
		mode: overrides.mode ?? (() => 'source')
	});
	const doc: EditorDoc = { ...docBase, ...overrides.doc };
	if (!overrides.doc?.bytes) doc.bytes = freshBytes(() => doc.doc());
	const services: EditorServices = { ...stubbedServices(doc.doc), ...overrides.services };
	// An editor root given no scroll container is its own, as in production, so geometry a harness
	// stubs on the root is what windowing reads.
	services.scrollOwner =
		overrides.services?.scrollOwner ??
		createScrollOwner({
			getScrollHost: doc.editorRoot,
			editorCorrects: () => true,
			getBlockBoxByPath: doc.blockElLookup,
			getEditorRoot: doc.editorRoot,
			isHostScroll: () => false,
			getClipBounds: () => []
		});
	if (!overrides.doc?.scrollport) doc.scrollport = services.scrollOwner.port;
	// Real: a table or code block opening its menu counts itself in.
	services.menuPresence =
		overrides.services?.menuPresence ??
		createMenuPresence({ isReading: () => doc.reading.mode() === 'reading' });
	// A bare block mount has no container around it to take a chord.
	services.containerChords = overrides.services?.containerChords ?? {
		take: () => false,
		takes: () => false,
		mayTake: () => false
	};
	services.readingFocus =
		overrides.services?.readingFocus ??
		createReadingFocus({
			isReading: () => doc.reading.mode() === 'reading',
			isInView: (path) => services.scrollOwner.isInView(path),
			getBlockElByPath: doc.blockElLookup,
			isHostChrome: () => false,
			clearSelection: () => services.caretWriter.clear()
		});
	// Read off the selection the test handed in, the way the editor derives it.
	services.rangeCoverage =
		overrides.services?.rangeCoverage ??
		(() => {
			const { anchor, focus } = services.selection;
			if (!services.selection.isCustomRendered || !anchor || !focus) return null;
			return rangeCoverage(doc.doc(), coverRange(doc.doc(), anchor, focus));
		});
	services.rangePaint =
		overrides.services?.rangePaint ??
		(() => {
			const coverage = services.rangeCoverage();
			return coverage && rangePaint(doc.doc(), coverage, documentLayout(measured(doc.doc())));
		});
	const history = overrides.history ?? { requestUndo: vi.fn(), requestRedo: vi.fn() };
	// The editor's one command context, read from the groups above so a test's override of the
	// history, the policies or a service reaches every chord the block dispatches.
	services.commands = overrides.services?.commands ?? {
		history,
		activation: services.activePlugins,
		getPresentationMode: () => doc.reading.mode(),
		ownsRange: () => services.selection.ownsRange,
		rangeInOneBlock: () => services.selection.rangeInOneBlock,
		holdsRange: () => rangeHolder(services.selection) !== null,
		// Inert: a bare mount has no cross-block range, so every member answers no.
		crossBlockCommands: { canRun: () => false, run: () => false, isActive: () => false },
		// Inert too: a bare mount activates no decoration.
		markActivation: { canActivate: () => false, activate: () => false },
		// Answers yes, as a mounted editor does once something has been edited.
		undoStack: { canUndo: true, canRedo: true },
		keybindingOverrides: () => ({ global: new Map(), byKind: new Map(), chords: new Set() }),
		reorder: services.reorder,
		...overrides.commands
	};
	return new Map<symbol, unknown>([
		[BLOCK_EDIT_KEY, overrides.blockEdit ?? makeStubBlockEdit()],
		[FOCUS_KEY, overrides.focus ?? makeStubFocus()],
		[HISTORY_KEY, history],
		[CONTAINER_EDIT_KEY, overrides.containerEdit ?? makeStubContainerEdit()],
		[EDITOR_SERVICES_KEY, services],
		[EDITOR_POLICIES_KEY, policies],
		[EDITOR_DOC_KEY, doc]
	]);
}
