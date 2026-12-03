// @vitest-environment jsdom
// When the selection channel notifies, and what the editor looks like at that
// moment. Subscribers read the editor back on notify (`getSelection()`), so an
// emission that escapes mid-restore reports a caret the restore is about to move.
import { describe, it, expect, vi } from 'vitest';
import { createSelectionState } from '../../selection/selection-state.svelte';
import { applyCollapsedCaret, applySelectionToDom } from '../../selection/native-bridge';
import { resetForPointerDown } from '../../selection/cross-block/pointer';
import { extendSidewaysFromCaret } from '../../selection/keyboard-extend';
import { makeCaretMemory } from '../harness/editor-actions';
import { restoreTarget } from '../harness/restore-landing';
import { parse } from '../../core/parser';
import type { EditorSelection } from '../../selection/primitives';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { extendCtx } from './extend-walk-env';

interface Emission {
	/** The block the native caret sat in, which is what a subscriber's read-back resolves. */
	caretBlock: number | null;
	ownsRange: boolean;
}

function emissionHarness() {
	document.body.replaceChildren();
	const blocks = ['Alpha one', 'Bravo two'].map((text) => {
		const el = document.createElement('div');
		el.setAttribute('contenteditable', 'true');
		el.tabIndex = 0;
		el.textContent = text;
		document.body.append(el);
		return el;
	});

	const emissions: Emission[] = [];
	const caretBlock = (): number | null => {
		const node = window.getSelection()?.anchorNode ?? null;
		if (!node) return null;
		const index = blocks.findIndex((el) => el.contains(node));
		return index < 0 ? null : index;
	};
	const selectionState = createSelectionState({
		onChange: () =>
			emissions.push({ caretBlock: caretBlock(), ownsRange: selectionState.ownsRange })
	});

	return {
		blocks,
		emissions,
		selectionState,
		parkCaretIn(index: number, offset: number): void {
			blocks[index].focus();
			applyCollapsedCaret(testCaretWriter, blocks[index], { path: [index], offset });
			emissions.length = 0;
		},
		restore(selection: EditorSelection): boolean {
			return applySelectionToDom(
				selection,
				restoreTarget(selectionState, (path) => blocks[path[0]] ?? null)
			);
		}
	};
}

const at = (block: number, offset: number) => ({ path: [block], offset });

describe('the restore path settles before it notifies', () => {
	it('a collapsed restore reports the landed caret, not the outgoing one', () => {
		const h = emissionHarness();
		h.parkCaretIn(0, 3);

		h.restore({ anchor: at(1, 2), focus: at(1, 2) });

		expect(h.emissions).toEqual([{ caretBlock: 1, ownsRange: false }]);
	});

	it('a single-block range restore reports the restored block', () => {
		const h = emissionHarness();
		h.parkCaretIn(0, 3);

		h.restore({ anchor: at(1, 0), focus: at(1, 4) });

		expect(h.emissions).toEqual([{ caretBlock: 1, ownsRange: false }]);
	});

	// The documented exception, pinned so changing it is a visible decision: a collapsed restore
	// whose target resolves but has no element clears state, then fails, reporting the outgoing one.
	it('an unplaced restore still reports the outgoing selection', () => {
		const h = emissionHarness();
		h.parkCaretIn(0, 3);

		const placed = applySelectionToDom(
			{ anchor: at(1, 2), focus: at(1, 2) },
			restoreTarget(h.selectionState, () => null)
		);

		expect(placed).toBe(false);
		expect(h.emissions).toEqual([{ caretBlock: 0, ownsRange: false }]);
	});

	it('a cross-block restore notifies once, with the gap caret already landed', () => {
		const h = emissionHarness();
		h.parkCaretIn(0, 3);

		h.restore({ anchor: at(0, 1), focus: at(1, 2) });

		expect(h.emissions).toEqual([{ caretBlock: 1, ownsRange: true }]);
	});
});

describe('SelectionState.batch', () => {
	function counting() {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });
		return { state, count: () => notifies };
	}

	it('coalesces every mutation in the body into one notify', () => {
		const { state, count } = counting();

		state.batch(() => {
			state.enterCrossBlock(at(0, 0), at(1, 1));
			state.extendFocus(at(2, 2));
			state.incrementSelectAllCount();
		});

		expect(count()).toBe(1);
		expect(state.focus).toEqual({ path: [2], offset: 2 });
	});

	it('notifies nothing when the body mutates nothing', () => {
		const { state, count } = counting();

		state.batch(() => {});

		expect(count()).toBe(0);
	});

	it('notifies once at the outermost exit of nested batches', () => {
		const { state, count } = counting();

		state.batch(() => {
			state.collapse();
			state.batch(() => state.incrementSelectAllCount());
			expect(count()).toBe(0);
		});

		expect(count()).toBe(1);
	});

	// A batch depth that leaks on a throw mutes selection notifications for the editor's whole
	// lifetime, so the flush is in `batch` itself, not at call sites.
	it('flushes and stays usable when the body throws', () => {
		const { state, count } = counting();
		state.setGapCaret({ parentPath: [], index: 1 });

		expect(() =>
			state.batch(() => {
				state.collapse();
				throw new Error('boom');
			})
		).toThrow('boom');
		expect(count()).toBe(2);

		state.setGapCaret({ parentPath: [], index: 1 });
		expect(count()).toBe(3);
	});
});

// Only the restore path is wrapped in a batch, so on every other path a mutator that changed
// nothing must stay silent, or subscribers read back after a gesture that moved no selection.
describe('unbatched entry-path emission counts', () => {
	it('a pointerdown that collapses a cross-block selection notifies once', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });
		state.enterCrossBlock(at(0, 0), at(2, 3));
		notifies = 0;

		resetForPointerDown(state, testCaretWriter, makeCaretMemory(), false);

		// The counter was already 0, so only the clear is a real mutation.
		expect(notifies).toBe(1);
		expect(state.ownsRange).toBe(false);
	});

	it('a pointerdown with no cross-block selection standing notifies nothing', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });

		resetForPointerDown(state, testCaretWriter, makeCaretMemory(), false);

		expect(notifies).toBe(0);
	});

	// The pointerdown reset is the pointer counterpart of `placeCaret`: both must end every
	// editor-owned caret, or a click leaves a phantom gap caret painted beside the new caret.
	it('a pointerdown ends a live gap caret, shift held or not', () => {
		for (const isShift of [false, true]) {
			let notifies = 0;
			const state = createSelectionState({ onChange: () => notifies++ });
			state.setGapCaret({ parentPath: [], index: 1 });
			notifies = 0;

			resetForPointerDown(state, testCaretWriter, makeCaretMemory(), isShift);

			expect(state.gapCaret).toBeNull();
			expect(notifies).toBe(1);
		}
	});

	// Miss-analysis: GH #29; mutators were only tested through callers, where a real change came.
	it('every mutator is silent when it changes nothing', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });

		state.collapse();
		state.clear();
		state.resetSelectAllCount();
		state.clearGapCaret();

		expect(notifies).toBe(0);
	});

	it('a repeated clear notifies once: the first one is the mutation', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });
		state.enterCrossBlock(at(0, 0), at(2, 3));
		state.incrementSelectAllCount();
		notifies = 0;

		state.clear();
		state.clear();

		expect(notifies).toBe(1);
	});

	// The counter is the fourth field `clear` zeroes: checking the endpoints alone would swallow
	// the notification that a Ctrl+A run was reset.
	it('clear notifies for a standing select-all count with no endpoints', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });
		state.incrementSelectAllCount();
		notifies = 0;

		state.clear();

		expect(notifies).toBe(1);
		expect(state.selectAllCount).toBe(0);
	});

	it('collapse notifies for a live gap caret with no endpoints', () => {
		let notifies = 0;
		const state = createSelectionState({ onChange: () => notifies++ });
		state.setGapCaret({ parentPath: [], index: 1 });
		notifies = 0;

		state.collapse();

		expect(notifies).toBe(1);
		expect(state.gapCaret).toBeNull();
	});

	it('a keyboard extend past a block edge notifies twice: the seed, then the reach', async () => {
		const h = emissionHarness();
		h.parkCaretIn(0, 9);
		const doc = parse('Alpha one\n\nBravo two\n');
		const ctx = extendCtx(h.selectionState, doc);

		expect(extendSidewaysFromCaret(ctx, h.blocks[0], [0], 'forward')).toBe(true);
		await vi.waitFor(() => expect(h.selectionState.focus).toEqual({ path: [1], offset: 0 }));

		// enterCrossBlockFromKeyboard seeds a collapsed pair, then extendFocus reaches
		// the next leaf. Two mutations, two emissions, both reporting real state.
		expect(h.emissions).toHaveLength(2);
		expect(h.emissions.map((e) => e.ownsRange)).toEqual([true, true]);
		expect(h.selectionState.focus).toEqual({ path: [1], offset: 0 });
	});
});
