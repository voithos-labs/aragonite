/**
 * The context wiring every editable-block component shares: the common `EditableSurfaceDeps`
 * fields, chord dispatch through the editor's command context, and the focus-away teardown.
 * Call it during component init, since it reads `getContext`.
 */

import { getContext, untrack } from 'svelte';
import type { BlockEditActions, FocusActions, HistoryActions } from '../../../action-contracts';
import {
	BLOCK_EDIT_KEY,
	EDITOR_DOC_KEY,
	EDITOR_POLICIES_KEY,
	EDITOR_SERVICES_KEY,
	FOCUS_KEY,
	HISTORY_KEY,
	type EditorDoc,
	type EditorPolicies,
	type EditorServices
} from '../../../editor-keys';
import { eventToChord } from '../../../schema/keybindings';
import { dispatchKeyCommand, type KindCommandTarget } from '../../../schema/block-commands';
import { commandForKey } from '../../../schema/commands';
import type { AnyBlockKind } from '../../../core/nodes';
import type { NodeView } from '../../../core/node-views';
import type { OwnWidgetContext } from '../widget-portal';
import type { KeyWatch } from '../../../schema/doc-view';
import type { AnyCommandId } from '../../../schema/command-id';
import { parkFocusOnEditorRoot } from '../../../selection/native-bridge';
import type { EditableSurfaceDeps } from './editable-surface';

/** The context half of `EditableSurfaceDeps`: the fields every block passes through unchanged. */
export type SharedSurfaceDeps = Pick<
	EditableSurfaceDeps,
	| 'selection'
	| 'caretWriter'
	| 'heldRangeInput'
	| 'drawnCaret'
	| 'composition'
	| 'getDoc'
	| 'getBlockElByPath'
	| 'focusActions'
	| 'caretLanding'
	| 'rootFocus'
	| 'getEditorRoot'
	| 'getScrollHost'
	| 'getEditorLifetime'
	| 'caretMemory'
	| 'blockEdit'
	| 'controller'
	| 'history'
	| 'pasteCoordinator'
	| 'activePlugins'
	| 'events'
	| 'kindCue'
	| 'reading'
	| 'bytes'
	| 'commands'
	| 'placeholder'
	| 'readingFocus'
	| 'scrollOwner'
	| 'containerChords'
>;

export interface SurfaceWiring {
	/** Spread first into `createEditableSurface`; per-block fields follow and may override. */
	deps: SharedSurfaceDeps;
	/** The editor's context groups, read once here so a block reads its own fields off them. */
	services: EditorServices;
	policies: EditorPolicies;
	doc: EditorDoc;
	/** Runs what the keymap binds to `chord` at `target`, for a key nobody pressed. */
	runChord(chord: string, target: KindCommandTarget): boolean;
	/** Resolve a chord at `target` through the editor's command context; consumes a handled event. */
	dispatchChord(e: KeyboardEvent, target: KindCommandTarget): boolean;
	/** The command a keypress names at `kind`, overrides included, without running it. */
	resolveChord(e: KeyboardEvent, kind: AnyBlockKind): AnyCommandId | null;
	/** What an `inline()` widget in the block reads: its plugin's editor, and where a byte of the
	 *  block sits in the document. */
	ownWidgets(node: () => NodeView, path: () => readonly number[]): OwnWidgetContext;
}

export function wireSurfaceContexts(): SurfaceWiring {
	const blockEdit = getContext<BlockEditActions>(BLOCK_EDIT_KEY);
	const focusActions = getContext<FocusActions>(FOCUS_KEY);
	const history = getContext<HistoryActions>(HISTORY_KEY);
	const services = getContext<EditorServices>(EDITOR_SERVICES_KEY);
	const policies = getContext<EditorPolicies>(EDITOR_POLICIES_KEY);
	const doc = getContext<EditorDoc>(EDITOR_DOC_KEY);
	const {
		controller,
		caretLanding,
		rootFocus,
		pasteCoordinator,
		caretMemory,
		caretWriter,
		heldRangeInput,
		drawnCaret,
		composition,
		selection,
		activePlugins,
		events,
		commands,
		kindCue,
		readingFocus,
		scrollOwner,
		containerChords
	} = services;
	const {
		blockElLookup: getBlockElByPath,
		doc: getDoc,
		editorRoot: getEditorRoot,
		scrollHost: getScrollHost,
		lifetime: editorLifetime,
		reading,
		bytes
	} = doc;
	const { placeholder } = policies;

	const deps: SharedSurfaceDeps = {
		selection,
		caretWriter,
		heldRangeInput,
		drawnCaret,
		composition,
		getDoc,
		getBlockElByPath,
		focusActions,
		caretLanding,
		rootFocus,
		getEditorRoot,
		getScrollHost,
		getEditorLifetime: () => editorLifetime ?? null,
		caretMemory,
		blockEdit,
		controller,
		history,
		pasteCoordinator,
		activePlugins,
		events,
		kindCue,
		reading,
		bytes,
		commands,
		placeholder,
		readingFocus,
		scrollOwner,
		containerChords
	};

	const runChord = (chord: string, target: KindCommandTarget): boolean =>
		dispatchKeyCommand(chord, target, commands);

	const dispatchChord = (e: KeyboardEvent, target: KindCommandTarget): boolean => {
		const chord = eventToChord(e);
		if (!chord || !runChord(chord, target)) return false;
		e.preventDefault();
		return true;
	};

	const resolveChord = (e: KeyboardEvent, kind: AnyBlockKind): AnyCommandId | null =>
		commandForKey(e, kind, commands);

	const ownWidgets = (node: () => NodeView, path: () => readonly number[]): OwnWidgetContext => ({
		editorFor: doc.scopedEditor,
		byteAt: (offset) => services.read.blockOf(node(), path()).byteAt(offset),
		keys: (depends, report) => heardWatch(services.read.keys(depends, report), doc.piecesVersion)
	});
	return { deps, services, policies, doc, runChord, dispatchChord, resolveChord, ownWidgets };
}

const heard = new WeakMap<KeyWatch, KeyWatch>();

// A watch whose version a render reads: the render runs again only when an answer moves.
function heardWatch(watch: KeyWatch, changed: () => unknown): KeyWatch {
	let held = heard.get(watch);
	if (held) return held;
	let version = watch.version;
	// A root of its own: made in the first block's render, it would go stale once that block unmounts.
	$effect.root(() => {
		const moved = $derived.by(() => (changed(), untrack(watch.version)));
		version = () => moved;
	});
	heard.set(watch, (held = { version: () => version(), keys: watch.keys }));
	return held;
}

// Windowed out while focused: hand focus to the editor root so the next keystroke
// routes through its document-level listener instead of falling to `<body>`.
export function useParkFocusOnUnmount(
	getEl: () => HTMLElement | null,
	getEditorRoot: () => HTMLElement | null
): void {
	$effect(() => {
		const blockEl = getEl();
		return () => parkFocusOnEditorRoot(blockEl, getEditorRoot());
	});
}
