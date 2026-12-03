// @vitest-environment jsdom
// G1.281: a key over a range across blocks takes the end into the next block only from where the
// block's own character key faces its edge.
// Miss-analysis: the keyboard rows pressed each key once from a block's edge, where a step that
// skips the block's own stops and one that takes them agree, so none saw the end skip text.
import { describe, it, expect } from 'vitest';
import type { BlockComponent } from '#lib/block-component.js';
import { checkEndCrossesFromEdge } from '#lib/invariants/end-crosses-from-edge.js';
import { makeKeydownEnv, press } from './keydown-env';
import { takeDevWarnsOf } from '../../support/warn-gate';

const SOURCE = 'alpha\n\nbeta\n\ngamma\n';

/** A block of four characters whose every character is a stop. */
const block = {
	stopFrom(offset, unit, direction) {
		const forward = direction === 'forward';
		if (unit === 'edge') return forward ? 4 : 0;
		if (forward ? offset >= 4 : offset <= 0) return null;
		return forward ? offset + 1 : offset - 1;
	}
} as BlockComponent;

describe('G1.281 a range end leaves its block only from its edge', () => {
	it('names a move into another block from short of the edge, and passes the rest', () => {
		const from = { path: [1], offset: 2 };
		const next = { path: [2], offset: 0 };
		expect(checkEndCrossesFromEdge(from, next, false)?.code).toBe('end-crossed-mid-block');
		expect(checkEndCrossesFromEdge(from, next, true)).toBeNull();
		expect(checkEndCrossesFromEdge(from, { path: [1], offset: 3 }, false)).toBeNull();
	});

	for (const [name, offset, lands] of [
		['mid-text steps inside the block', 2, { path: [1], offset: 3 }],
		['the edge crosses to the next block', 4, { path: [2], offset: 0 }]
	] as const) {
		it(`Shift+ArrowRight from ${name}, and the check holds`, async () => {
			const env = makeKeydownEnv(SOURCE, { revealTo: block });
			env.selection.enterCrossBlock({ path: [0], offset: 1 }, { path: [1], offset });

			await env.keydown.handleKeyDown(press('ArrowRight', { shiftKey: true }));

			expect(env.selection.focus).toEqual(lands);
			expect(takeDevWarnsOf('invariant:end-crosses-from-edge')).toEqual([]);
		});
	}
});
