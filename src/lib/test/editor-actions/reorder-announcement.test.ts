import { describe, it, expect } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { createBlockListState } from '#lib/block-lists/block-list-state.svelte.js';
import { registerBlockListState } from '#lib/block-lists/state-registry.js';
import { mountEveryBlock } from '#lib/test/harness/editor-actions.js';
import { makeReorderHarness } from './reorder-harness';
import type { RecordedLanding } from '#lib/testing/headless-actions.js';
import { READING_WRITE_TAG } from '#lib/editor-actions/commit/reading-write-gate.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { fixtureReading } from '../harness/fixture-grammar';
import { takeDevWarns } from '../support/warn-gate';

// What a reorder reports, at both levels: the a11y announcement and where the caret goes. A
// move can make two neighbours merge, and the merge changes both the destination and the
// sibling count, neither of which the pre-commit node can answer, since the commit copies it.
// Miss-analysis: onReorder had no test at any level, and the caret index only at the primitive.

/** A reorder in `mode` that records what the edit live region was told. */
function announcingReorder(source: string, mode: PresentationMode) {
	const announced: string[] = [];
	const harness = makeReorderHarness(source, {
		reading: fixtureReading({}, mode),
		announce: (message) => announced.push(message)
	});
	return { harness, announced };
}

/** The leaves the caret landed in, from the position the move reported, and what the landing did. */
const landedIn = (harness: { landings: readonly RecordedLanding[] }) => () =>
	harness.landings.map((landing) => [landing.leafPath, landing.outcome]);

function makeTop(source: string, mode: PresentationMode = 'source') {
	const { harness, announced } = announcingReorder(source, mode);
	mountEveryBlock(harness.deps);
	return { doc: harness.doc, reorder: harness.reorder, announced, landed: landedIn(harness) };
}

function makeContainer(source: string, mode: PresentationMode = 'source') {
	const { harness, announced } = announcingReorder(source, mode);
	const node = () => harness.doc.children[0];
	registerBlockListState(node(), createBlockListState(node));
	mountEveryBlock(harness.deps);
	return { doc: harness.doc, node, reorder: harness.reorder, announced, landed: landedIn(harness) };
}

describe('reorder announcement and landing: document scope', () => {
	it('counts the siblings a fold left, not the ones the move started with', async () => {
		// Moving the heading out from between the two paragraphs joins them.
		const h = makeTop('a\n# h\nb\n');

		await h.reorder.moveReorderUnit([1], 2);

		expect(serialize(h.doc)).toBe('a\nb\n# h\n');
		expect(h.doc.children).toHaveLength(2);
		expect(h.announced).toEqual(['Moved block to position 2 of 2']);
	});

	// The keyboard nudge, the gesture that carries the caret: a drop does not focus what it
	// dropped (`reorder-action.ts`), so only this path can see the ref the caret lands on.
	it('focuses the block the move landed on after the fold above it', async () => {
		const h = makeTop('a\n# h\nb\n');

		await h.reorder.nudgeReorderUnit([1], 1);

		// Index 1 after the merge, where the moved block is now.
		expect(h.landed()).toEqual([[[1], 'placed']]);
	});

	it('reports the plain permutation unchanged', async () => {
		const h = makeTop('a\n\nb\n\nc\n');

		await h.reorder.moveReorderUnit([0], 2);

		expect(serialize(h.doc)).toBe('b\n\nc\n\na\n');
		expect(h.announced).toEqual(['Moved block to position 3 of 3']);
		// A drop is not a request to edit what was dropped: it focuses nothing.
		expect(h.landed()).toEqual([]);
	});
});

describe('reorder announcement and landing: container scope', () => {
	it('counts the body blocks a fold left, not the pre-commit copy of them', async () => {
		const h = makeContainer('> a\n> # h\n> b\n');

		await h.reorder.moveReorderUnit([0, 1], 2);

		expect(serialize(h.doc)).toBe('> a\n> b\n> # h\n');
		expect(h.node().children).toHaveLength(2);
		expect(h.announced).toEqual(['Moved block to position 2 of 2']);
	});

	it('focuses the body block the move landed on', async () => {
		const h = makeContainer('> a\n> # h\n> b\n');

		await h.reorder.nudgeReorderUnit([0, 1], 1);

		expect(h.landed()).toEqual([[[0, 1], 'placed']]);
	});
});

// Miss-analysis: every announcement row moved a unit among its own siblings, so a trade across a
// loose list's runs said nothing and the runs moved together named the block they passed.
describe('reorder announcement: a loose list', () => {
	it("a trade across runs names the item's place in the whole list", async () => {
		const h = makeTop('- a\n\n- b\n\n- c\n');

		await h.reorder.nudgeReorderUnit([1, 0, 0], 1);

		expect(serialize(h.doc)).toBe('- a\n\n- c\n\n- b\n');
		expect(h.announced).toEqual(['Moved block to position 3 of 3']);
	});

	it.each([
		['down', '- a\n\n- b\n\npara\n', [1, 0, 0], 1, 'para\n\n- a\n\n- b\n', 2],
		['up', 'para\n\n- a\n\n- b\n', [1, 0, 0], -1, '- a\n\n- b\n\npara\n', 1]
	] as const)('the runs moved %s together name where the list now starts', async (...row) => {
		const [, source, path, dir, moved, at] = row;
		const h = makeTop(source);

		await h.reorder.nudgeReorderUnit([...path], dir);

		expect(serialize(h.doc)).toBe(moved);
		expect(h.announced).toEqual([`Moved block to position ${at} of 3`]);
	});
});

// Reading mode refuses the move commands first; called anyway, the action must announce no move.
// Miss-analysis: every announcement case wrote; none asked the action about a refused commit.
describe('a reorder the commit refuses', () => {
	it.each([
		['document', () => makeTop('a\n\nb\n', 'reading'), [0]],
		['container', () => makeContainer('> a\n>\n> b\n', 'reading'), [0, 0]]
	] as const)('at %s scope resolves false and announces nothing', async (_, make, from) => {
		const h = make();
		const before = serialize(h.doc);

		const moved = await h.reorder.moveReorderUnit([...from], 1);

		expect(h.announced).toEqual([]);
		expect(moved).toBe(false);
		expect(serialize(h.doc)).toBe(before);
		expect(takeDevWarns().map((w) => w.tag)).toEqual([READING_WRITE_TAG]);
	});
});
