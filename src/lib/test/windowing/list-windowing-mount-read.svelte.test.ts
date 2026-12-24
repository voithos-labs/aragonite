// @vitest-environment jsdom
// Miss-analysis: no measure test mounted a block whose content arrives later in the same flush.
import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import { rendered } from '#lib/rendered.js';
import { fixedOracle, makePara, mountListWindowing } from '../harness/list-windowing.svelte';

const ESTIMATE = 10;
const EMPTY_HOST = 50;
const RENDERED = 200;

describe('the batched measure pass reads a host after the flush that mounted it', () => {
	it('records the rendered height, not the empty host the mount flush holds', async () => {
		const children = [makePara('p0\n'), makePara('p1\n'), makePara('p2\n')];
		const applied: number[] = [];
		const { windowing, cleanup, port } = mountListWindowing({
			children,
			ids: ['b0', 'b1', 'b2'],
			oracle: { ...fixedOracle(ESTIMATE), recordMeasured: (_, h) => void applied.push(h) },
			listHeight: 3 * ESTIMATE
		});

		let painted = false;
		// A block registers in one effect and paints its content in a later one of the same flush,
		// as a BlockHost and its block component do.
		const unmount = $effect.root(() => {
			$effect(() => {
				return windowing.registerChild('b0', {
					index: 0,
					readHeight: () => (painted ? RENDERED : EMPTY_HOST)
				});
			});
			$effect(() => {
				painted = true;
			});
		});
		flushSync();
		await rendered();

		expect(applied).toEqual([RENDERED]);
		// The height table is what the spacers read: block 1 now starts below the rendered height.
		await windowing.revealChild(1);
		expect(port.scrollTop()).toBe(RENDERED);

		unmount();
		cleanup();
	});
});
