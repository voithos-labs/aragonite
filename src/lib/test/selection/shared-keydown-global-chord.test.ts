// @vitest-environment jsdom
import { definePlugin } from '#lib/plugin.js';
import { describe, it, expect } from 'vitest';
import {
	handleSharedKeydown,
	type SharedKeydownContext,
	caretReachableBounds
} from '#lib/selection/shared-keydown.js';
import type { CrossBlockHandlers } from '#lib/selection/cross-block/dispatch.js';
import type { FocusActions } from '#lib/action-contracts.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { makeCaretMemory } from '#lib/test/harness/editor-actions.js';
import { command } from '#lib/schema/plugin-command.js';
import type { PluginActivation } from '#lib/schema/plugin-activation.js';
import { valueActivation } from '#lib/test/harness/value-activation.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { freshBytes } from '#lib/test/harness/copied-text.js';
import { parse } from '#lib/core/parser.js';
import { commandContext } from '#lib/test/harness/command-context.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';

// The shared keydown must prevent a plugin-global chord's default yet return false, so the block's
// own `dispatchKeyCommand` still runs it; true would swallow every plugin-global chord.

const noCross: CrossBlockHandlers = {
	handleKeyDown: async () => false,
	handlePointerDown: () => false,
	holdRange: () => null,
	pasteOverRange: async () => false,
	afterRemoval: { canRun: () => false, run: () => false },
	claimsBeforeInput: () => false,
	handleBeforeInput: async () => false,
	textOver: async () => {},
	handleCompositionStart: () => 'declined',
	handleCompositionEnd: () => {},
	performCrossBlockCut: async () => {},
	reading: fixtureReading(),
	bytes: freshBytes(() => parse(''))
};

function makeCtx(activation?: PluginActivation): SharedKeydownContext {
	const el = document.createElement('div');
	return {
		caretWriter: testCaretWriter,
		caretLanding: {
			restore: async () => 'applied' as const,
			showSelectionEnd: async () => {},
			mount: async () => null
		},
		getBlockElByPath: () => null,
		// No plugins stood up here, so every installed one is active.
		commands: commandContext(activation && { activation }),
		reading: fixtureReading(),
		scroll: { visibleBand: () => null, showRect: () => {}, showPosition: () => {} },
		getEl: () => el,
		getCursorOffset: () => 0,
		getFocusOffset: () => null,
		getTextLen: () => 0,
		caretBounds() {
			const el = this.getEl();
			return el ? caretReachableBounds(this, el) : { start: 0, end: this.getTextLen() };
		},
		getMyPath: () => [0],
		getIndex: () => 0,
		crossBlock: noCross,
		selection: createSelectionState(),
		caretMemory: makeCaretMemory(),
		history: { requestUndo() {}, requestRedo() {} } as unknown as SharedKeydownContext['history'],
		focus: {} as FocusActions,
		getDoc: () => ({ kind: 'document', children: [] }) as never,
		unitContext: () => null,
		caretUnits: { beside: () => null, crossed: () => {} }
	};
}

const keydown = (over: KeyboardEventInit): KeyboardEvent =>
	new KeyboardEvent('keydown', { cancelable: true, ...over });

describe('handleSharedKeydown: plugin-global chord deferral', () => {
	it('preventDefaults a plugin-global chord and returns false so the surface dispatch runs', async () => {
		const chord = command({ id: 'chord', title: 'Chord', chord: 'Mod+Shift+7', run: () => {} });
		const demo = definePlugin({
			name: 'demo',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ commands: [chord] })
		});
		const e = keydown({ key: '7', ctrlKey: true, shiftKey: true });

		const handled = await handleSharedKeydown(e, makeCtx(valueActivation([demo])));

		expect(handled).toBe(false);
		expect(e.defaultPrevented).toBe(true);
	});

	it('leaves an unregistered chord alone: the preventDefault is gated on the predicate', async () => {
		const e = keydown({ key: '7', ctrlKey: true, shiftKey: true });

		const handled = await handleSharedKeydown(e, makeCtx());

		expect(handled).toBe(false);
		expect(e.defaultPrevented).toBe(false);
	});

	// A disabled history chord is still swallowed, since its native default edits behind the CST.
	// Miss-analysis: the file pressed plugin-global chords only, never the built-in history ones.
	it.each(['Mod+Z', 'Mod+Y', 'Mod+Shift+Z'])(
		'%s is preventDefaulted and deferred to the block dispatch',
		async (chord) => {
			const shiftKey = chord.includes('Shift');
			const key = chord.endsWith('Z') ? (shiftKey ? 'Z' : 'z') : 'y';
			const e = keydown({ key, ctrlKey: true, shiftKey });

			const handled = await handleSharedKeydown(e, makeCtx());

			expect(handled).toBe(false);
			expect(e.defaultPrevented).toBe(true);
		}
	);
});
