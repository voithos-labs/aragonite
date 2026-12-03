// @vitest-environment jsdom
// Miss-analysis: the rebuild rows kept a surviving id's height and never changed its bytes, so a
// block Replace All rewrote while unmounted kept the height of its old text.
import { describe, it, expect } from 'vitest';
import { flushSync, tick } from 'svelte';
import { createLayoutState } from '../../windowing/layout-state.svelte';
import { makePara, mountListWindowing } from '../harness/list-windowing.svelte';

const BLOCKS = 10;
/** Well clear of the one-line prose estimate, so an entry back on an estimate is obvious. */
const MEASURED = 100;
const MOUNTED = 3;
const UNMOUNTED = 7;

describe('a block rewritten under its id', () => {
	it('takes an estimate while unmounted, and keeps its measured height while mounted', async () => {
		const layout = createLayoutState();
		const oracle = layout.heightOracle;
		const children = $state(Array.from({ length: BLOCKS }, (_, i) => makePara(`p${i}\n`)));
		const ids = $state(Array.from({ length: BLOCKS }, (_, i) => `b${i}`));
		const { windowing, cleanup } = mountListWindowing({
			children,
			ids,
			oracle,
			listHeight: BLOCKS * MEASURED,
			viewportHeight: 300
		});
		const leave = ids.map((id, i) =>
			windowing.registerChild(id, { index: i, readHeight: () => MEASURED })
		);
		await tick();
		leave[UNMOUNTED]();
		const height = (i: number) => windowing.targetTopOf(i)!.height;
		expect(height(UNMOUNTED)).toBe(MEASURED);

		children[MOUNTED] = makePara(`p${MOUNTED} rewritten\n`);
		children[UNMOUNTED] = makePara(`p${UNMOUNTED} rewritten\n`);
		// Any structural edit rebuilds the height table.
		children.push(makePara(`p${BLOCKS}\n`));
		ids.push(`b${BLOCKS}`);
		flushSync();

		expect(height(MOUNTED)).toBe(MEASURED);
		expect(height(UNMOUNTED)).not.toBe(MEASURED);
		expect(oracle.measured(`b${UNMOUNTED}`)).toBeUndefined();
		// The next structural edit reads the estimate too, not the dropped height.
		children.push(makePara(`p${BLOCKS + 1}\n`));
		ids.push(`b${BLOCKS + 1}`);
		flushSync();
		expect(height(UNMOUNTED)).not.toBe(MEASURED);
		cleanup();
	});
});
