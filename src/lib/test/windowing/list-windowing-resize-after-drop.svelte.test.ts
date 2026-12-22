// @vitest-environment jsdom
// Miss-analysis: only the resize predicate was tested, so no mounted list resized after a drop.
import { describe, it, expect } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { createLayoutState } from '../../windowing/layout-state.svelte';
import { makePara, mountListWindowing } from '../harness/list-windowing.svelte';

const MEASURED = 100;
const RESIZED = 140;

describe('a resize after the check dropped its cache', () => {
	it('still re-measures the block into the model', async () => {
		const layout = createLayoutState();
		const oracle = layout.heightOracle;
		const { windowing, cleanup, port } = mountListWindowing({
			children: [makePara('p0\n'), makePara('p1\n')],
			ids: ['b0', 'b1'],
			oracle,
			listHeight: 2 * MEASURED
		});

		let height = MEASURED;
		windowing.registerChild('b0', {
			index: 0,
			readHeight: () => height
		});
		// A scroll, so the batch has read the block whichever trigger it keys on.
		await windowing.revealChild(1);
		await rendered();
		expect(oracle.measured('b0')).toBe(MEASURED);

		// The mode switch: every measured height goes, and the mounted block's box then moves with
		// the markers that stopped painting. The observer reports it; the height table must follow.
		layout.forgetMeasuredHeights();
		height = RESIZED;
		windowing.measureChildOnResize('b0', RESIZED);

		await windowing.revealChild(1);
		expect(port.scrollTop()).toBe(RESIZED);
		cleanup();
	});
});
