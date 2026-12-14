// @vitest-environment jsdom
// A big code body draws colour spans only on the runs near what the editor shows, follows it as it
// scrolls, and never redraws the run holding the selection behind the selection's back.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createCodeView, RUN_LINES, type Band } from '#lib/components/blocks/code/code-body.js';
import { codeBlockParts } from '#lib/components/blocks/code/code-renderer.js';
import type { CodeToken } from '#lib/schema/code-highlighter.js';
import { fencedCode } from './fenced-code-fixture';

// Each run is laid out one viewport (100px) tall, the first at the top of the page.
const RUN_HEIGHT = 100;
const OPENER = '```js\n';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`);
/** A token over the first four characters of every line, so every run has colours to draw. */
const everyLine = (body: string): CodeToken[] => {
	const tokens: CodeToken[] = [];
	for (let at = 0; at < body.length; at = body.indexOf('\n', at) + 1 || body.length) {
		tokens.push({ from: at, to: at + 4, class: 'code-tok-keyword' });
	}
	return tokens;
};

let host: HTMLElement;
beforeEach(() => {
	host = document.createElement('div');
	document.body.append(host);
	vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
		this: HTMLElement
	) {
		const runs = this.parentElement ? [...this.parentElement.children] : [];
		const top = runs.indexOf(this) * RUN_HEIGHT;
		return DOMRect.fromRect({ x: 0, y: top, width: 600, height: RUN_HEIGHT });
	});
});
afterEach(() => {
	vi.restoreAllMocks();
	host.remove();
});

function mounted(runCount: number, ends: () => readonly number[] = () => []) {
	const state = { band: { top: 0, bottom: RUN_HEIGHT } as Band };
	const view = createCodeView({ visibleBand: () => state.band, selectionEnds: ends });
	const node = fencedCode(`${OPENER}${lines(RUN_LINES * runCount).join('\n')}\n\`\`\`\n`, 'js');
	const parts = codeBlockParts(node);
	view.drawCodeBlock(host, parts, everyLine(parts.body), false);
	const coloured = () =>
		[...(host.children[1] as HTMLElement).children].map(
			(run) => run.querySelector('.code-tok-keyword') !== null
		);
	return { view, state, coloured };
}

describe('code body: colours near what the editor shows', () => {
	it('colours the runs within a viewport of the band and draws the rest plain', () => {
		const { coloured } = mounted(6);
		expect(coloured()).toEqual([true, true, false, false, false, false]);
	});

	it('a body of one run is drawn whole and coloured, its spans straight in the element', () => {
		mounted(1);
		expect(host.querySelectorAll(':scope > .code-tok-keyword')).toHaveLength(RUN_LINES);
	});

	it('follows a scroll: runs coming near are coloured, runs far past it go plain', () => {
		const { view, state, coloured } = mounted(10);
		state.band = { top: 6 * RUN_HEIGHT, bottom: 7 * RUN_HEIGHT };
		view.followViewport((write) => write());
		// Runs 0 and 1 are more than three viewports above, so they drop their colours.
		expect(coloured()).toEqual([false, false, false, false, false, true, true, true, false, false]);
	});

	it('keeps the colours of a run holding a selection end, however far it is', () => {
		const { view, state, coloured } = mounted(10, () => [OPENER.length + 3]);
		state.band = { top: 8 * RUN_HEIGHT, bottom: 9 * RUN_HEIGHT };
		view.followViewport((write) => write());
		expect(coloured()[0]).toBe(true);
	});

	it('colours a run holding a selection end only through the keeper, which puts the selection back', () => {
		const end = OPENER.length + lines(RUN_LINES * 8).join('\n').length + 3;
		const { view, state, coloured } = mounted(10, () => [end]);
		state.band = { top: 8 * RUN_HEIGHT, bottom: 9 * RUN_HEIGHT };
		const kept: number[] = [];
		view.followViewport((write) => {
			kept.push(coloured().filter(Boolean).length);
			write();
		});
		expect(kept).toHaveLength(1);
		expect(coloured().slice(7, 10)).toEqual([true, true, true]);
	});
});
