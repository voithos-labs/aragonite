// Driving a typed character against a live cross-block selection through the real dispatch:
// document, undo controller and selection are all real, so the survivor's kind, bytes and caret
// are the tree's own answers rather than a spy's.

import { createCrossBlockHandlers } from '#lib/selection/cross-block/dispatch.js';
import { createPasteCoordinator } from '#lib/editor-actions/paste-coordinator.js';
import { makeTopHarness, type TopHarness } from '#lib/test/harness/editor-actions.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import type { SelectionState } from '#lib/selection/selection-state.svelte.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';
import { fixtureReading } from '../../harness/fixture-grammar';
import { freshBytes } from '../../harness/copied-text';
import type { Reading } from '#lib/schema/reading.js';
import { commandContext } from '../../harness/command-context';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { unmountedRangeInput } from '#lib/test/harness/held-range-input.js';

/** `reading` is the editor's own, which every write reads off the root. */
export function makeEnv(source: string, reading?: Reading) {
	return envOver(makeTopHarness(source, { reading }));
}

/** What the cross-block dispatch reads, over a top-level harness. */
export function envOver(h: TopHarness) {
	return {
		doc: h.doc,
		deps: h.deps,
		events: h.events,
		landings: h.landings,
		selectionState: h.deps.selectionState,
		controller: h.controller,
		blockEdit: h.actions,
		caretMemory: h.deps.caretMemory
	};
}

export interface HandlerOptions {
	/** Instance grammar the dispatch must forward onto its commit contexts. */
	grammar?: GrammarView;
	/** The blocks' DOM, for a dispatch that reads where an input aims. */
	editorRoot?: HTMLElement;
}

export function makeHandlers(
	env: ReturnType<typeof makeEnv>,
	myPath: number[],
	opts: HandlerOptions = {}
) {
	const stubEl = document.createElement('div');
	return createCrossBlockHandlers({
		caretWriter: testCaretWriter,
		standInCaret: () => null,
		getEl: () => stubEl,
		getMyPath: () => myPath,
		caretBounds: () => null,
		selection: env.selectionState,
		getDoc: () => env.doc,
		getBlockElByPath: () => null,
		caretLanding: env.deps.caretLanding,
		rootFocus: { moveFocus: async () => {} },
		getEditorRoot: () => opts.editorRoot ?? null,
		heldRangeInput: unmountedRangeInput,
		getScrollHost: () => null,
		scroll: {
			port: () => null,
			visibleBand: () => null,
			showRect: () => {},
			showPosition: () => {},
			pathAt: () => null
		},
		getEditorLifetime: () => null,
		caretMemory: env.caretMemory,
		blockEdit: env.blockEdit,
		controller: env.controller,
		// The env's own mode, so a reading-mode env's dispatch and commits agree.
		reading: fixtureReading(opts.grammar ? { grammar: opts.grammar } : {}, env.deps.reading.mode()),
		bytes: freshBytes(() => env.doc),
		commands: commandContext({ ownsRange: () => env.selectionState.ownsRange }),
		pasteCoordinator: createPasteCoordinator(env.deps, env.controller),
		activePlugins: noPlugins,
		events: env.events,
		kindCue: { afterTypedWrite: async () => {} }
	});
}

/** A range from the start of `anchor` to `focusOffset` in `focus`. */
export function selectAcross(
	selection: SelectionState,
	anchor: number[],
	focus: number[],
	focusOffset = 0
): void {
	selection.enterCrossBlock({ path: anchor, offset: 0 }, { path: focus, offset: focusOffset });
}

export function makeBeforeInputEvent(typed: string): InputEvent {
	return new (window as unknown as { InputEvent: typeof InputEvent }).InputEvent('beforeinput', {
		inputType: 'insertText',
		data: typed,
		cancelable: true
	});
}
