// @vitest-environment jsdom
// Miss-analysis: no row moved focus between two mounted blocks, so none saw each list hand its
// slice and spacers a fresh window that changed nothing once the window started tracking focus.
import { describe, it, expect, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { fixedOracle, makePara, mountListWindowing } from '../harness/list-windowing.svelte';

const COUNT = 200;
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

function mountWithFocus() {
	let focused = $state<number[] | null>(null);
	const scope = mountListWindowing({
		children: Array.from({ length: COUNT }, (_, i) => makePara(`p${i}\n`)),
		ids: Array.from({ length: COUNT }, (_, i) => `b${i}`),
		oracle: fixedOracle(50),
		listHeight: COUNT * 50,
		getFocusPath: () => focused
	});
	cleanups.push(scope.cleanup);
	return {
		scope,
		focus(path: number[] | null) {
			focused = path;
			flushSync();
		}
	};
}

describe('list windowing: a focus move', () => {
	it('between two mounted blocks hands back the same window', () => {
		const { scope, focus } = mountWithFocus();
		focus([1]);
		const before = scope.windowing.window;
		expect(before.active).toBe(true);
		focus([2]);
		expect(scope.windowing.window).toBe(before);
	});

	it('to a block outside the range still widens it', () => {
		const { scope, focus } = mountWithFocus();
		focus([1]);
		const before = scope.windowing.window;
		focus([60]);
		expect(scope.windowing.window).not.toBe(before);
		expect(scope.windowing.window.end).toBe(61);
	});
});
