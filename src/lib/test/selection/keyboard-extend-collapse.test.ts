// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createSelectionState } from '../../selection/selection-state.svelte';
import { collapseCrossBlock, type RangeKeyContext } from '../../selection/keyboard-extend';
import type { Document } from '../../core/nodes';
import type { SelectionState } from '../../selection/selection-state.svelte';
import { restoreLandingOver } from '../harness/restore-landing';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';

// [0] 2-column table (header + 2 body rows = 6 cells), [1] paragraph.
const doc = parse('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\ntail\n');

function harness() {
	const selection = createSelectionState({ getDoc: () => doc });
	// Mounted with text, so the caret's DOM range resolves and its offset is readable.
	const els = new Map<string, HTMLElement>();
	const getBlockElByPath = vi.fn((path: number[]): HTMLElement | null => {
		const key = path.join('.');
		if (els.has(key)) return els.get(key)!;
		const el = document.createElement('div');
		el.setAttribute('contenteditable', 'true');
		el.append(document.createTextNode('abcdef'));
		document.body.append(el);
		els.set(key, el);
		return el;
	});
	const { landing, revealed } = restoreLandingOver(doc, selection, { getBlockElByPath });
	return { selection, revealed, getBlockElByPath, ctx: rangeKeys(selection, doc, landing) };
}

/** What the collapse reads off a key's context: the selection, the caret writer and the landing. */
function rangeKeys(
	selection: SelectionState,
	of: Document,
	landing: ReturnType<typeof restoreLandingOver>['landing']
): RangeKeyContext {
	return {
		selection,
		caretWriter: testCaretWriter,
		getDoc: () => of,
		caretLanding: landing
	} as unknown as RangeKeyContext;
}

function caretOffset(): number {
	return window.getSelection()?.anchorOffset ?? -1;
}

// Either corner of a table rectangle is a cell index, so collapsing to it resolves that cell, not
// a character offset; the focus goes in bare, so the state must flag it on the way in.
describe('collapseCrossBlock over an intra-table rectangle', () => {
	it('resolves the deep cell path when the collapse target is the focus', async () => {
		const { selection, revealed, getBlockElByPath, ctx } = harness();
		selection.enterCrossBlock(
			{ path: [0], offset: 0, cellCoordinate: true },
			{ path: [0], offset: 4 }
		);

		await collapseCrossBlock(ctx, 'end');

		// Cell 4 of a 2-column table = row 2, col 0.
		expect(revealed.at(-1)).toEqual([0, 2, 0]);
		expect(getBlockElByPath).toHaveBeenCalledWith([0, 2, 0]);
		// The cell's own edge, set natively; the cell's `focus` would skip the collapse steps.
		expect(caretOffset()).toBeGreaterThan(0);
	});

	it('resolves the deep cell path for a backward rectangle collapsed to start', async () => {
		const { selection, revealed, getBlockElByPath, ctx } = harness();
		selection.enterCrossBlock(
			{ path: [0], offset: 5, cellCoordinate: true },
			{ path: [0], offset: 2 }
		);

		await collapseCrossBlock(ctx, 'start');

		expect(revealed.at(-1)).toEqual([0, 1, 0]);
		expect(getBlockElByPath).toHaveBeenCalledWith([0, 1, 0]);
		expect(caretOffset()).toBe(0);
	});

	it('leaves a prose endpoint on its own path', async () => {
		const { selection, revealed, ctx } = harness();
		selection.enterCrossBlock(
			{ path: [0], offset: 0, cellCoordinate: true },
			{ path: [1], offset: 2 }
		);

		await collapseCrossBlock(ctx, 'end');

		expect(revealed.at(-1)).toEqual([1]);
	});
});

// Miss-analysis: every collapse here landed in a mounted open block, so the reveal that opened a
// closed details to reach a hidden endpoint never ran.
describe('collapseCrossBlock past a closed details', () => {
	it('lands on the title row and mounts nothing inside the hidden body', async () => {
		useFixturePlugins([details]);
		const closed = parse('Above\n\n<details>\n<summary>Sum</summary>\n\nHidden\n\n</details>\n');
		const selection = createSelectionState({ getDoc: () => closed });
		const { landing, revealed } = restoreLandingOver(closed, selection);
		selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [1, 1], offset: 6 });

		// A descent into a closed body mounts nothing, which these stub lists don't model.
		const keys = rangeKeys(selection, closed, { ...landing, mount: async () => null });
		await collapseCrossBlock(keys, 'end');

		expect(revealed.at(-1)).toEqual([1, 0]);
		expect(revealed).not.toContainEqual([1, 1]);
	});
});
