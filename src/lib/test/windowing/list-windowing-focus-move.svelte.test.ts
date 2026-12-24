// @vitest-environment jsdom
// Miss-analysis: no row moved focus between two mounted blocks, so none saw each list hand its
// slice and spacers a fresh window that changed nothing once the window started tracking focus.
import { describe, it, expect, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import {
	fixedOracle,
	liveChildren,
	makePara,
	mountListWindowing
} from '../harness/list-windowing.svelte';

const COUNT = 200;
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

function mountWithFocus() {
	let focused = $state<readonly string[] | null>(null);
	const list = liveChildren(
		Array.from({ length: COUNT }, (_, i) => makePara(`p${i}\n`)),
		Array.from({ length: COUNT }, (_, i) => `b${i}`)
	);
	const scope = mountListWindowing({
		...list,
		oracle: fixedOracle(50),
		listHeight: COUNT * 50,
		getFocusIds: () => focused
	});
	cleanups.push(scope.cleanup);
	return {
		scope,
		list,
		focus(index: number | null) {
			focused = index === null ? null : [`b${index}`];
			flushSync();
		}
	};
}

describe('list windowing: a focus move', () => {
	it('between two mounted blocks hands back the same window', () => {
		const { scope, focus } = mountWithFocus();
		focus(1);
		const before = scope.windowing.window;
		expect(before.active).toBe(true);
		focus(2);
		expect(scope.windowing.window).toBe(before);
	});

	it('to a block outside the range still widens it', () => {
		const { scope, focus } = mountWithFocus();
		focus(1);
		const before = scope.windowing.window;
		focus(60);
		expect(scope.windowing.window).not.toBe(before);
		expect(scope.windowing.window.end).toBe(61);
	});

	// Miss-analysis: every pin row moved focus or scrolled; none renumbered the focused block, which
	// the pin read off the page a render late and so let unmount.
	it('kept mounted by focus, stays in the window through a change that renumbers it', () => {
		const { scope, list, focus } = mountWithFocus();
		focus(60);
		expect(scope.windowing.window.end).toBe(61);
		list.children.splice(0, 0, makePara('new\n'));
		list.ids.splice(0, 0, 'new');
		flushSync();
		expect(scope.windowing.window.end).toBe(62);
	});
});
