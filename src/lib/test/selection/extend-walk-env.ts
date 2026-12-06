// Anchors the state cross-block up front so a keyboard-extend walk runs without a DOM caret;
// the element argument is only read on cross-block entry. jsdom lays nothing out, so a line key
// finds no line inside a block and steps to the neighbour's edge.

import { createSelectionState } from '../../selection/selection-state.svelte';
import type { Document } from '../../core/nodes';
import type { SelectionState } from '../../selection/selection-state.svelte';
import type { RangeKeyContext } from '../../selection/keyboard-extend';
import { createCaretMemory } from '../../caret/caret-memory';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { headless } from '#lib/testing.js';

export function stateAt(doc: Document, path: number[]) {
	const s = createSelectionState({ getDoc: () => doc });
	s.enterCrossBlock({ path: path.slice(), offset: 0 }, { path: path.slice(), offset: 0 });
	return s;
}

export const el = () => document.createElement('div');

/** The keyboard extend's context over `doc`, with the default grammar in source mode and the test
 *  caret writer; no block publishes stops, so each is one stop whole. */
export function extendCtx(selection: SelectionState, doc: Document): RangeKeyContext {
	headless();
	return {
		selection,
		caretWriter: testCaretWriter,
		getDoc: () => doc,
		reading: { grammar: defaultGrammarView, mode: () => 'source' },
		getBlockElByPath: el,
		caretMemory: createCaretMemory(),
		caretLanding: {
			restore: async () => 'applied',
			showSelectionEnd: async () => {},
			mount: async () => null
		}
	};
}
