// @vitest-environment jsdom
// Miss-analysis: every windowing suite handed the list its element before the first read, so
// no case built the height table before the element existed, as a nested list's init does.
import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import type { HeightOracle } from '../../windowing/height-estimator';
import { createListWindowing, type ListWindowing } from '../../windowing/list-windowing.svelte';
import { createListTree } from '../../windowing/list-tree';
import { makePara } from '../harness/list-windowing.svelte';
import { stubListEl, stubScrollOwner, stubScrollport } from '../harness/stub-scrollport';

const BLOCKS = 5;
const PORT_WIDTH = 1280;
const LIST_WIDTH = 1183;

/** An estimate that is the width it was asked at, so a height names the width behind it. */
const widthOracle: HeightOracle = {
	estimate: (_node, width) => width,
	measured: () => undefined,
	forgetMeasured: () => {},
	recordMeasured: () => {}
};

describe("a nested list's first heights", () => {
	it('re-estimates at the list element width once the element mounts', async () => {
		const port = stubScrollport({ viewportHeight: 500, contentWidth: PORT_WIDTH });
		const owner = stubScrollOwner(port);
		let listEl = $state<HTMLElement | null>(null);
		let windowing!: ListWindowing;
		const cleanup = $effect.root(() => {
			windowing = createListWindowing({
				oracle: widthOracle,
				getChildren: () => Array.from({ length: BLOCKS }, (_, i) => makePara(`p${i}\n`)),
				getChildIds: () => Array.from({ length: BLOCKS }, (_, i) => `b${i}`),
				getListEl: () => listEl,
				getPort: () => port,
				scroll: {
					beginRound: owner.beginRound,
					roundOpen: owner.roundOpen,
					measureSoon: owner.measureSoon,
					scrollToMount: owner.scrollToMount
				},
				getFocusPath: () => null,
				getWidthVersion: () => 0,
				getViewportHeightVersion: () => 0,
				getParentPath: () => [0, 0],
				overscan: 2,
				pinExtensionCap: 100,
				activateAbovePx: 1000,
				deactivateBelowPx: 800
			});
		});
		// The owner works out a mount scroll through the tree the list joins.
		const tree = createListTree({
			getScrollTop: () => port.scrollTop(),
			getViewportHeight: () => port.viewportHeight(),
			getFocusPath: () => null
		});
		tree.add(windowing.level);
		owner.resolveTargetsWith({
			resolve: tree.resolve,
			holdForRound: tree.holdForRound,
			follow: tree.follow,
			mountTop: tree.mountTop,
			pathAt: tree.pathAt,
			syncScrollTop: () => {}
		});
		flushSync();
		void windowing.window;

		const el = stubListEl(port, BLOCKS * LIST_WIDTH);
		Object.defineProperty(el, 'clientWidth', { value: LIST_WIDTH });
		listEl = el;
		flushSync();

		// The offset of the last block is the sum of the heights above it.
		await windowing.revealChild(BLOCKS - 1);
		expect(port.scrollTop()).toBe((BLOCKS - 1) * LIST_WIDTH);
		cleanup();
	});
});
