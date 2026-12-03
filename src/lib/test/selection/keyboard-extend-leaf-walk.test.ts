// @vitest-environment jsdom
// The leaves a key over a range's end walks to from a container's first leaf; the column a line
// keeps there is the browser suites'.
import { describe, it, expect } from 'vitest';
import { lineStop, sidewaysStop } from '../../selection/range-end-stops';
import { parse } from '../../core/parser';
import { extendCtx, stateAt } from './extend-walk-env';

describe("a range's end leaving a container's first leaf", () => {
	it('Shift+ArrowUp reaches the block above the container, not its last leaf', async () => {
		const doc = parse('para\n\n> a\n>\n> b\n');
		const stop = await lineStop(
			extendCtx(stateAt(doc, [1, 0]), doc),
			{ path: [1, 0], offset: 0 },
			'up'
		);
		expect(stop?.path).toEqual([0]);
	});

	it('Shift+ArrowLeft reaches the end of the block above the container', async () => {
		const doc = parse('para\n\n> a\n>\n> b\n');
		const ctx = extendCtx(stateAt(doc, [1, 0]), doc);
		const stop = await sidewaysStop(ctx, { path: [1, 0], offset: 0 }, 'character', 'backward');
		expect(stop).toEqual({ path: [0], offset: 4 });
	});

	it("finds no stop before the document's first leaf", async () => {
		const doc = parse('> a\n> b\n\npara\n');
		const ctx = extendCtx(stateAt(doc, [0, 0]), doc);
		expect(
			await sidewaysStop(ctx, { path: [0, 0], offset: 0 }, 'character', 'backward')
		).toBeNull();
		expect(await lineStop(ctx, { path: [0, 0], offset: 0 }, 'up')).toBeNull();
	});

	it('a line key passes over a container of images alone without stopping on its leaves', async () => {
		const doc = parse('x\n\n> ![a](u)\n>\n> ![b](v)\n');
		const stop = await lineStop(
			extendCtx(stateAt(doc, [1, 1]), doc),
			{ path: [1, 1], offset: 0 },
			'up'
		);
		expect(stop?.path).toEqual([0]);
	});
});
