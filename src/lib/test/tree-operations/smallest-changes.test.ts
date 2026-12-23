// G1.346's named rows: what a write cut to its smallest changes reports for the gestures a peer
// meets most, and the shrunk counterexamples of its property.
import { beforeAll, describe, expect, it } from 'vitest';
import { changesBetween, smallestChanges } from '#lib/tree-operations/byte-changes.js';
import type { Change } from '#lib/core/change.js';
import { lineKey } from '#lib/schema/line-keys.js';
import { registerBuiltInDescriptors } from '#lib/schema/built-in-descriptors.js';

const at = (from: number, to: number, insert = ''): Change => ({ from, to, insert });
/** `after` as one change over the whole of `before`, as a write hands its blocks over. */
const smallest = (before: string, after: string, typedEnd: number | null = null) =>
	smallestChanges(before, at(0, before.length, after), typedEnd, lineKey);

beforeAll(registerBuiltInDescriptors);

describe('G1.346 a write cut to its smallest changes', () => {
	it('reports a renumbered item by its digits, the items it passed untouched', () => {
		const before = '1. a\n2. b\n3. c\n';
		const after = '1. a\n2. \n3. b\n4. c\n';

		expect(smallest(before, after)).toEqual([at(5, 5, '2. \n'), at(5, 6, '3'), at(10, 11, '4')]);
		expect(smallest(after, before)).toEqual([at(5, 9), at(9, 10, '2'), at(14, 15, '3')]);
	});

	it('reports a quoted item renumbered by its digits too', () => {
		expect(smallest('> 1. a\n> 2. b\n', '> 1. b\n')).toEqual([at(0, 7), at(9, 10, '1')]);
	});

	it('reports a line in each line it kept the count of', () => {
		expect(smallest('- a\n- b\n- c\n', '  - a\n  - b\n  - c\n')).toEqual([
			at(0, 0, '  '),
			at(4, 4, '  '),
			at(8, 8, '  ')
		]);
	});

	it('reports lines of a changed count with no key in common as one run', () => {
		expect(smallest('x\nab\ny\n', 'x\nc\nd\ny\n')).toEqual([at(2, 4, 'c\nd')]);
	});

	it("reports a format chord's two markers, and its undo's two deletes, not the word", () => {
		expect(smallest('a word b\n', 'a **word** b\n')).toEqual([at(2, 2, '**'), at(6, 6, '**')]);
		expect(smallest('a **word** b\n', 'a word b\n')).toEqual([at(2, 4), at(8, 10)]);
	});

	it('puts a key typed beside an equal letter where its typed end says', () => {
		expect(smallest('ab', 'aab', 1)).toEqual([at(0, 0, 'a')]);
		expect(smallest('ab', 'aab')).toEqual([at(1, 1, 'a')]);
	});

	it('keeps a surrogate pair whole where only its low half changed', () => {
		expect(changesBetween('x😀y', 'x😃y')).toEqual([at(1, 3, '😃')]);
	});

	it('keeps a CRLF whole where a key made an LF line CRLF', () => {
		expect(smallest('1. a\n', '1. a\r\n')).toEqual([at(4, 5, '\r\n')]);
	});
});
