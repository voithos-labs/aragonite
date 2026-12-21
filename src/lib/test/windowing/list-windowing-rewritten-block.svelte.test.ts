// @vitest-environment jsdom
// Miss-analysis: the rebuild rows kept a surviving id's height and never changed its bytes, so a
// block Replace All rewrote while unmounted kept the height of its old text.
import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import { rendered } from '#lib/rendered.js';
import { createLayoutState } from '../../windowing/layout-state.svelte';
import { makePara, mountListWindowing } from '../harness/list-windowing.svelte';
import { parse } from '../../core/parser';
import type { CstNode } from '../../core/nodes';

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
		await rendered();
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

	it('keeps a height measured for its new bytes once it leaves the window', async () => {
		const layout = createLayoutState();
		const children = $state(Array.from({ length: BLOCKS }, (_, i) => makePara(`p${i}\n`)));
		const ids = $state(Array.from({ length: BLOCKS }, (_, i) => `b${i}`));
		const { windowing, cleanup } = mountListWindowing({
			children,
			ids,
			oracle: layout.heightOracle,
			listHeight: BLOCKS * MEASURED,
			viewportHeight: 300
		});
		let typed = MEASURED;
		const leave = ids.map((id, i) =>
			windowing.registerChild(id, {
				index: i,
				readHeight: () => (i === MOUNTED ? typed : MEASURED)
			})
		);
		await rendered();

		// Typed into while mounted and measured again, then scrolled out of the window.
		children[MOUNTED] = makePara(`p${MOUNTED} typed\n`);
		typed = 2 * MEASURED;
		windowing.measureChildNow(`b${MOUNTED}`);
		leave[MOUNTED]();
		children.push(makePara(`p${BLOCKS}\n`));
		ids.push(`b${BLOCKS}`);
		flushSync();

		expect(windowing.targetTopOf(MOUNTED)!.height).toBe(2 * MEASURED);
		cleanup();
	});

	it('takes an estimate in a container, which finds it by its bytes', async () => {
		const layout = createLayoutState();
		const itemsOf = (rewritten: number) =>
			Array.from(
				{ length: BLOCKS },
				(_, i) => `- p${i}${i === rewritten ? ' rewritten' : ''}
`
			);
		let list: CstNode = parse(itemsOf(-1).join('')).children[0];
		const live = $state({ ids: Array.from({ length: BLOCKS }, (_, i) => `b${i}`) });
		const { windowing, cleanup } = mountListWindowing({
			children: [],
			ids: live.ids,
			oracle: layout.heightOracle,
			listHeight: BLOCKS * MEASURED,
			viewportHeight: 300,
			getChildren: () => list.children!,
			getChildIds: () => live.ids,
			getBytes: () => ({ raw: list.raw, spans: list.childSpans })
		});
		const leave = live.ids.map((id, i) =>
			windowing.registerChild(id, { index: i, readHeight: () => MEASURED })
		);
		await rendered();
		leave[UNMOUNTED]();

		list = parse(itemsOf(UNMOUNTED).join('')).children[0];
		live.ids = [...live.ids];
		flushSync();

		expect(windowing.targetTopOf(UNMOUNTED)!.height).not.toBe(MEASURED);
		expect(windowing.targetTopOf(UNMOUNTED + 1)!.height).toBe(MEASURED);
		cleanup();
	});

	// Miss-analysis: every container row rebuilt on each write, so none measured a child between
	// two builds and then put the container's bytes back.
	it.each([
		['takes a new node', 'replaced'],
		['is written where it stands', 'in place']
	])(
		'takes an estimate in a container when a child measured between builds %s and its bytes go back',
		async (_, how) => {
			const layout = createLayoutState();
			const source = (text: string) =>
				Array.from(
					{ length: BLOCKS },
					(_, i) => `- p${i}${i === UNMOUNTED ? text : ''}
`
				).join('');
			const first: CstNode = parse(source('')).children[0];
			let list = first;
			const live = $state({ ids: Array.from({ length: BLOCKS }, (_, i) => `b${i}`) });
			let typed = MEASURED;
			const { windowing, cleanup } = mountListWindowing({
				children: [],
				ids: live.ids,
				oracle: layout.heightOracle,
				listHeight: BLOCKS * MEASURED,
				viewportHeight: 300,
				getChildren: () => list.children!,
				getChildIds: () => live.ids,
				getBytes: () => ({ raw: list.raw, spans: list.childSpans })
			});
			const leave = live.ids.map((id, i) =>
				windowing.registerChild(id, {
					index: i,
					readHeight: () => (i === UNMOUNTED ? typed : MEASURED)
				})
			);
			await rendered();

			// Rewritten and measured with no rebuild, as a write to a container it already owns is.
			const longer = parse(source(' typed at length')).children[0];
			if (how === 'replaced') list = longer;
			else {
				Object.assign(first.children![UNMOUNTED], longer.children![UNMOUNTED]);
				Object.assign(first, { raw: longer.raw, childSpans: longer.childSpans });
			}
			typed = 3 * MEASURED;
			windowing.measureChildNow(`b${UNMOUNTED}`);
			leave[UNMOUNTED]();
			// An undo puts the bytes the table was built with back, under other nodes.
			list = parse(source('')).children[0];
			live.ids = [...live.ids];
			flushSync();

			expect(windowing.targetTopOf(UNMOUNTED)!.height).not.toBe(3 * MEASURED);
			expect(layout.heightOracle.measured(`b${UNMOUNTED}`)).toBeUndefined();
			cleanup();
		}
	);
});
