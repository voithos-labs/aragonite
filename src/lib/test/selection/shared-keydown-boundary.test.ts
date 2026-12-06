// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Shift+Arrow boundary detection reads the focus offset, not the anchor, so a forward selection
// anchored mid-block still crosses once the focus reaches the edge.
vi.mock('../../selection/keyboard-extend', () => ({
	extendSidewaysFromCaret: vi.fn(),
	extendLineFromCaret: vi.fn()
}));

import {
	handleSharedKeydown,
	type SharedKeydownContext,
	caretReachableBounds
} from '../../selection/shared-keydown';
import { extendSidewaysFromCaret } from '../../selection/keyboard-extend';
import { parse } from '../../core/parser';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { createCaretMemory } from '#lib/caret/caret-memory.js';
import { commandContext } from '#lib/test/harness/command-context.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';

const toSide = vi.mocked(extendSidewaysFromCaret);
const crossed = (direction: 'backward' | 'forward') =>
	toSide.mock.calls.filter((call) => call[3] === direction).length;

function makeCtx(over: {
	cursorOffset: number | null;
	focusOffset: number | null;
	textLen: number;
}): SharedKeydownContext {
	const doc = parse('a\n\nb\n');
	// Cast only the members this fixture does not stand up, never the whole context, so a new
	// required reader fails to type-check here.
	return {
		caretWriter: testCaretWriter,
		caretLanding: {
			restore: async () => 'applied' as const,
			showSelectionEnd: async () => {},
			mount: async () => null
		},
		getBlockElByPath: () => null,
		// No plugins stood up here, so every installed one is active.
		commands: commandContext(),
		reading: fixtureReading(),
		scroll: { visibleBand: () => null, showRect: () => {}, showPosition: () => {} },
		getEl: () => document.createElement('div'),
		getCursorOffset: () => over.cursorOffset,
		getFocusOffset: () => over.focusOffset,
		// A detached element reads as no presentation root, so the bounds never walk it.
		getTextLen: () => over.textLen,
		caretBounds() {
			const el = this.getEl();
			return el ? caretReachableBounds(this, el) : { start: 0, end: this.getTextLen() };
		},
		getMyPath: () => [1],
		getIndex: () => 1,
		crossBlock: {
			handleKeyDown: async () => false,
			handleBeforeInput: async () => false
		} as unknown as SharedKeydownContext['crossBlock'],
		selection: {
			resetSelectAllCount: () => {}
		} as unknown as SharedKeydownContext['selection'],
		caretMemory: createCaretMemory(),
		history: {} as SharedKeydownContext['history'],
		focus: {} as SharedKeydownContext['focus'],
		getDoc: () => doc,
		unitContext: () => null,
		caretUnits: { beside: () => null, crossed: () => {} }
	};
}

function keydown(key: string): KeyboardEvent {
	return new KeyboardEvent('keydown', { key, shiftKey: true, cancelable: true });
}

beforeEach(() => {
	toSide.mockReset();
});

describe('handleSharedKeydown boundary detection', () => {
	it('Shift+ArrowLeft crosses on the focus offset even when the anchor is mid-block', async () => {
		const ctx = makeCtx({ cursorOffset: 5, focusOffset: 0, textLen: 5 });
		const e = keydown('ArrowLeft');
		expect(await handleSharedKeydown(e, ctx)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
		expect(crossed('backward')).toBe(1);
	});

	it('Shift+ArrowLeft does not cross while the focus is still mid-block', async () => {
		const ctx = makeCtx({ cursorOffset: 0, focusOffset: 3, textLen: 5 });
		const e = keydown('ArrowLeft');
		expect(await handleSharedKeydown(e, ctx)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
		expect(crossed('backward')).toBe(0);
	});

	it('Shift+ArrowRight crosses forward once the focus reaches the block end', async () => {
		const ctx = makeCtx({ cursorOffset: 0, focusOffset: 4, textLen: 4 });
		const e = keydown('ArrowRight');
		expect(await handleSharedKeydown(e, ctx)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
		expect(crossed('forward')).toBe(1);
	});
});
