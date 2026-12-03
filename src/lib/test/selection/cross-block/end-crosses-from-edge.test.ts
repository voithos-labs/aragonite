// @vitest-environment jsdom
// G1.281: a key over a range across blocks takes the end into the next block only from its own
// block's edge stop.
// Miss-analysis: the keyboard rows pressed each key once from a block's edge, where a step that
// skips the block's own stops and one that takes them agree, so none saw the end skip text.
import { describe, it, expect } from 'vitest';
import type { BlockComponent } from '#lib/block-component.js';
import { checkEndCrossesFromEdge } from '#lib/invariants/end-crosses-from-edge.js';
import { makeKeydownEnv, press } from './keydown-env';
import { takeDevWarnsOf } from '../../support/warn-gate';

const SOURCE = 'alpha\n\nbeta\n\ngamma\n';

/** A block of `length` characters whose stops are each character, or, when `skips`, none: its
 *  character key reads the block's edge from anywhere. */
function block(length: number, skips: boolean): BlockComponent {
	return {
		stopFrom(offset, unit, direction) {
			const forward = direction === 'forward';
			if (unit === 'edge') return forward ? length : 0;
			if (skips || (forward ? offset >= length : offset <= 0)) return null;
			return forward ? offset + 1 : offset - 1;
		}
	} as BlockComponent;
}

describe('G1.281 a range end leaves its block only from its edge', () => {
	it('names a move into another block from mid-text, and passes one from the edge or within', () => {
		const from = { path: [1], offset: 2 };
		expect(checkEndCrossesFromEdge(from, { path: [2], offset: 0 }, 4)?.code).toBe(
			'end-crossed-mid-block'
		);
		expect(
			checkEndCrossesFromEdge({ path: [1], offset: 4 }, { path: [2], offset: 0 }, 4)
		).toBeNull();
		expect(checkEndCrossesFromEdge(from, { path: [1], offset: 3 }, 4)).toBeNull();
	});

	for (const [name, skips, warns] of [
		['a block answering its stops', false, 0],
		['a block whose stops a step skips', true, 1]
	] as const) {
		it(`Shift+ArrowRight from mid-text over ${name}`, async () => {
			const env = makeKeydownEnv(SOURCE, { revealTo: block(4, skips) });
			env.selection.enterCrossBlock({ path: [0], offset: 1 }, { path: [1], offset: 2 });

			await env.keydown.handleKeyDown(press('ArrowRight', { shiftKey: true }));

			expect(takeDevWarnsOf('invariant:end-crosses-from-edge')).toHaveLength(warns);
		});
	}
});
