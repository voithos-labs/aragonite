// @vitest-environment jsdom
// Miss-analysis (#243): every math mount test ran under one theme, so no cache key ever missed it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { headless } from '#lib/testing.js';
import { latex } from '#packages/latex/src/index.js';
import type { MathRenderer } from '#packages/latex/src/math-renderer.js';
import { destroyMountedEditors, mountEditor } from '#lib/test/harness/mount-editor.svelte.js';

interface RenderCall {
	source: string;
	display: boolean;
	theme: string;
}

let calls: RenderCall[] = [];

// Paints the theme into the formula, the way a renderer with its own colors would.
const themedRenderer: MathRenderer = (source, { display, theme }) => {
	calls.push({ source, display, theme });
	const dom = document.createElement('span');
	dom.textContent = `${theme}:${source}`;
	return { dom };
};

// The block's drawing and the inline widget render in the same flush, in no promised order.
const bySource = (list: RenderCall[]) => [...list].sort((a, b) => a.source.localeCompare(b.source));

beforeEach(() => {
	calls = [];
	headless();
});

afterEach(async () => {
	await destroyMountedEditors();
});

describe('an injected math renderer on a theme switch', () => {
	it('redraws block and inline math for the new theme (#243)', async () => {
		const mounted = mountEditor({
			source: '$$\nx\n$$\n\nSee $y$ here\n',
			plugins: [latex({ renderer: themedRenderer })],
			theme: 'dark',
			scrollMode: 'host'
		});
		await mounted.settle();
		expect(bySource(calls)).toEqual([
			{ source: 'x', display: true, theme: 'dark' },
			{ source: 'y', display: false, theme: 'dark' }
		]);

		mounted.props.theme = 'light';
		flushSync();
		await mounted.settle();

		expect(calls).toHaveLength(4);
		expect(bySource(calls.slice(2))).toEqual([
			{ source: 'x', display: true, theme: 'light' },
			{ source: 'y', display: false, theme: 'light' }
		]);
		const block = mounted.target.querySelector('.math-block-render');
		const inline = mounted.target.querySelector('.math-inline-widget');
		expect([block?.textContent, inline?.textContent]).toEqual(['light:x', 'light:y']);
	});
});
