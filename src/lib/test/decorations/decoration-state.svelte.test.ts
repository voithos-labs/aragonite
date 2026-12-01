// @vitest-environment jsdom
// The engine lays each block source's decorations on their block, split for the overlay, the widget
// pass and the block's classes, and never reads paint inside a commit.
import { describe, it, expect } from 'vitest';
import { parse } from '../../core/parser';
import { createDecorationEngine } from '../../decorations/decoration-state.svelte';
import { beginCommit, endCommit } from '../../commit-scope';
import { fixturePaints } from '../harness/fixture-paint.svelte';
import { takeDevWarns } from '../support/warn-gate';
import type { Decoration } from '../../decorations/types';
import { mark, paintAt, replace, widget } from './fixtures/decorations';

const classed = (path: number[], cls: string): Decoration => ({
	type: 'mark',
	path,
	start: 0,
	end: 1,
	class: cls
});

const doc = parse('one\n\ntwo\n');

function makeEngine() {
	const sources = fixturePaints();
	const engine = createDecorationEngine({ getDoc: () => doc, blockSources: sources.read });
	return { engine, sources };
}

describe('createDecorationEngine', () => {
	it("lays each source's decorations on the block they name, in source order", () => {
		const { engine, sources } = makeEngine();
		sources.add('a', [classed([0], 'a'), mark([1])]);
		sources.add('b', [classed([0], 'b')]);
		expect(paintAt(engine, [0]).marks.map((m) => m.dec.class)).toEqual(['a', 'b']);
		expect(paintAt(engine, [1]).marks).toHaveLength(1);
	});

	it("a block's paint holds widgets and replaces sorted by raw position, marks excluded", () => {
		const { engine, sources } = makeEngine();
		sources.add('isl', [widget([0], 3), replace([0], 1, 2), widget([0], 0), mark([0])]);
		const islands = paintAt(engine, [0]).islands;
		const positions = islands.map((i) => (i.dec.type === 'widget' ? i.dec.offset : i.dec.start));
		expect(positions).toEqual([0, 1, 3]);
	});

	it("a block's paint holds its block decorations", () => {
		const { engine, sources } = makeEngine();
		sources.add('x', [{ type: 'block', path: [2], class: 'b' }]);
		expect(paintAt(engine, [2]).blocks.map((d) => d.class)).toEqual(['b']);
	});

	// Miss-analysis: the in-commit check guarded only the whole-document sources it went with.
	it('warns when a block reads its paint inside a commit', () => {
		const { engine, sources } = makeEngine();
		sources.add('a', [mark([0])]);
		beginCommit();
		try {
			paintAt(engine, [0]);
		} finally {
			endCommit();
		}
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['invariant:paint-in-commit']);
	});
});
