// Drives `cross-block/keydown.ts` as a unit. Its branches (destructive, command-candidate, extend,
// collapse, document-edge, select-all) are module-private, so the only way in is
// `createCrossBlockKeydown`. The document, undo controller and selection are real, so a
// reading-mode check is proven by the bytes not moving, which a spy cannot do.

import { vi } from 'vitest';
import type { BlockComponent } from '#lib/block-component.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import type { CrossBlockDispatchContext } from '#lib/selection/cross-block/dispatch.js';
import { createCrossBlockKeydown } from '#lib/selection/cross-block/keydown.js';
import { createCrossBlockCommands } from '#lib/selection/cross-block/format-toggle.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { createBlockEditActions } from '#lib/editor-actions/block-edit.js';
import { createPasteCoordinator } from '#lib/editor-actions/paste-coordinator.js';
import { createCaretMemory } from '#lib/caret/caret-memory.js';
import {
	normalizeKeybindingOverrides,
	type KeybindingOverride
} from '#lib/schema/keybinding-overrides.js';
import type { Document } from '#lib/core/nodes.js';
import { serialize } from '#lib/core/serializer.js';
import { makeEditorActionsDeps } from '../../harness/editor-actions';
import {
	fixtureReading,
	fixtureActivation,
	parseFixture as parse
} from '../../harness/fixture-grammar';
import { commandContextWith } from '../../harness/command-context';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { rangeHolder } from '#lib/selection/held-selection.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import { displayLength } from '#lib/core/lines.js';
import { freshBytes } from '../../harness/copied-text';
import { headless } from '#lib/testing.js';

export interface KeydownEnvOptions {
	presentationMode?: PresentationMode;
	/** The component the mount resolves to, the post-delete command dispatch target. */
	revealTo?: BlockComponent | null;
	myPath?: number[];
	/** The consumer's `keybindings` prop, which the caret memory reads a chord through. */
	keybindings?: KeybindingOverride[];
}

export function makeKeydownEnv(source: string | Document, opts: KeydownEnvOptions = {}) {
	headless();
	// One reading for the dispatch and the commits, as the editor hands both the same one.
	const reading = fixtureReading({}, opts.presentationMode);
	const harness = makeEditorActionsDeps(typeof source === 'string' ? parse(source) : source, {
		reading
	});
	const controller = createUndoController(harness.deps);
	const selection = harness.deps.selectionState;
	const caretMemory = createCaretMemory();
	const overrides = normalizeKeybindingOverrides(opts.keybindings);

	// One text surface per path. jsdom lays nothing out, so a line key finds no line inside a block
	// and steps to the neighbour's edge; the column a line keeps is the browser suites'.
	const blockEls = new Map<string, HTMLElement>();
	const getBlockElByPath = (path: number[]): HTMLElement | null => {
		const key = JSON.stringify(path);
		if (!blockEls.has(key)) {
			const el = document.createElement('div');
			el.setAttribute('contenteditable', 'true');
			blockEls.set(key, el);
		}
		return blockEls.get(key)!;
	};

	const revealed: number[][] = [];
	const revealPath = vi.fn(async (path: number[]) => {
		revealed.push(path.slice());
		return opts.revealTo ?? null;
	});
	// What a key that moved an end asks the caret landing for; its own suite covers what it does.
	const showSelectionEnd = vi.fn(async () => {});
	// A stand-in for the caret landing whose every call mounts through `revealPath`, so a test
	// reads each mount in one list.
	const caretLanding: CrossBlockDispatchContext['caretLanding'] = {
		mount: (path) => revealPath([...path]),
		showSelectionEnd,
		async restore(selection) {
			if ('gapCaret' in selection) return 'unplaced';
			await revealPath(selection.focus.path.slice());
			return 'applied';
		},
		async land(pos) {
			await revealPath([...pos.path]);
			return 'placed';
		}
	};

	// The real handler, so a format chord over a range moves the bytes it would move in production.
	const crossBlockCommands = createCrossBlockCommands({
		selection,
		getDoc: () => harness.deps.doc,
		controller,
		reading,
		getContentVersion: harness.contentVersion,
		// The environment drives keys; `run` over a range is the mounted editor's.
		afterRemoval: { canRun: () => false, run: () => false }
	});

	// What a plain vertical key past the document's edge hands on, as a caret's key there does.
	const rootFocus = { moveFocus: vi.fn(async () => {}) };
	const onCommandError = vi.fn();
	const ctx = {
		getEl: () => getBlockElByPath(opts.myPath ?? [0]),
		getMyPath: () => opts.myPath ?? [0],
		// Source mode reaches every offset of the block's text.
		caretBounds: () => {
			const node = blockNodeAt(harness.deps.doc, opts.myPath ?? [0]);
			return { start: 0, end: node ? displayLength(node.raw) : 0 };
		},
		selection,
		caretWriter: testCaretWriter,
		getDoc: () => harness.deps.doc,
		getBlockElByPath,
		getEditorRoot: () => null,
		caretLanding,
		rootFocus,
		caretMemory,
		controller,
		reading,
		events: harness.deps.events,
		blockEdit: createBlockEditActions(harness.deps, controller),
		pasteCoordinator: createPasteCoordinator(harness.deps, controller),
		commands: commandContextWith(overrides, {
			history: { requestUndo: vi.fn(), requestRedo: vi.fn() },
			getPresentationMode: () => opts.presentationMode ?? 'source',
			ownsRange: () => selection.ownsRange,
			rangeInOneBlock: () => selection.rangeInOneBlock,
			holdsRange: () => rangeHolder(selection) !== null,
			crossBlockCommands,
			onCommandError
		}),
		activePlugins: fixtureActivation,
		bytes: freshBytes(() => harness.deps.doc),
		kindCue: { afterTypedWrite: async () => {} }
	} as unknown as CrossBlockDispatchContext;

	return {
		...harness,
		selection,
		caretMemory,
		controller,
		ctx,
		revealed,
		revealPath,
		showSelectionEnd,
		rootFocus,
		crossBlockCommands,
		onCommandError,
		keydown: createCrossBlockKeydown(ctx),
		source: () => serialize(harness.deps.doc)
	};
}

export function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
	return new KeyboardEvent('keydown', { key, cancelable: true, ...init });
}
