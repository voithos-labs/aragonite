// @vitest-environment jsdom
// Forward mirror of keyboard-extend-leaf-walk.test.ts.
import { describe, it, expect } from 'vitest';
import { lineStop, sidewaysStop } from '../../selection/range-end-stops';
import { parse } from '../../core/parser';
import { extendCtx, stateAt } from './extend-walk-env';

describe("a range's end crossing into or out of a container", () => {
	it("Shift+ArrowDown enters the container's first leaf, not the block after it", async () => {
		const doc = parse('para\n\n> a\n>\n> b\n');
		const stop = await lineStop(
			extendCtx(stateAt(doc, [0]), doc),
			{ path: [0], offset: 4 },
			'down'
		);
		expect(stop).toEqual({ path: [1, 0], offset: 0 });
	});

	it("Shift+ArrowRight from a container's last leaf steps out to the start of the block below", async () => {
		const doc = parse('> a\n>\n> b\n\npara\n');
		const ctx = extendCtx(stateAt(doc, [0, 1]), doc);
		const stop = await sidewaysStop(ctx, { path: [0, 1], offset: 1 }, 'character', 'forward');
		expect(stop).toEqual({ path: [1], offset: 0 });
	});

	it("finds no stop past the document's last leaf", async () => {
		const doc = parse('> a\n> b\n\npara\n');
		const ctx = extendCtx(stateAt(doc, [1]), doc);
		expect(await sidewaysStop(ctx, { path: [1], offset: 4 }, 'character', 'forward')).toBeNull();
		expect(await lineStop(ctx, { path: [1], offset: 4 }, 'down')).toBeNull();
	});

	it('a line key passes over a container of images alone', async () => {
		const doc = parse('x\n\n> ![a](u)\n>\n> ![b](v)\n\ny\n');
		const stop = await lineStop(
			extendCtx(stateAt(doc, [0]), doc),
			{ path: [0], offset: 1 },
			'down'
		);
		expect(stop).toEqual({ path: [2], offset: 0 });
	});
});
