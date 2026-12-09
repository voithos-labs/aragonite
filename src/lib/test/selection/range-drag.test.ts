// Which ranges the editor paints drag as one: across blocks or over a block held whole, never a
// rectangle of cells or text inside one block.
// Miss-analysis: new; a press inside a painted range only ever started a new selection.
import { describe, expect, it } from 'vitest';
import { cellPoint, type SelectionPoint } from '../../selection/primitives';
import { coverRange, rangeCoverage } from '../../selection/range-coverage';
import { dragsAsRange } from '../../selection/range-drag';
import { parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

const point = (path: number[], offset: number): SelectionPoint => ({ path, offset });
const TABLE = '| a | b |\n| --- | --- |\n| 1 | 2 |\n';

function drags(source: string, a: SelectionPoint, b: SelectionPoint): boolean {
	const doc = parse(source);
	return dragsAsRange(rangeCoverage(doc, coverRange(doc, a, b)));
}

describe('dragsAsRange', () => {
	it.each([
		['across two paragraphs', 'one\n\ntwo\n', point([0], 1), point([1], 2), true],
		['a heading held whole', '# head\n', point([0], 0), point([0], 6), true],
		['text inside one paragraph', 'one two\n', point([0], 1), point([0], 5), false],
		['a rectangle of cells', TABLE, cellPoint([0], 0), cellPoint([0], 3), false],
		['every cell of a table', TABLE, cellPoint([0], 0), cellPoint([0], 5), false]
	])('%s', (_name, source, a, b, expected) => {
		expect(drags(source, a, b)).toBe(expected);
	});
});
