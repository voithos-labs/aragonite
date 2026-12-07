// A move that writes a blank line at a join does it through the reorder action, and one undo
// takes the move and the blank line back together. A table's joins are `table-lands-as-heading`.
// Miss-analysis: the join rules were pinned on the tree operation alone, so a move through the
// action with its undo ran only in a browser.
import { describe, it, expect } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { makeReorderHarness } from './reorder-harness';

describe('a move that writes a blank line at a join', () => {
	it('a paragraph moved up out from under an HTML block leaves the quote its own', async () => {
		const before = 'Intro\n<div>\nx\n</div>\n\nSecond\n> quoted line\n- one\n- two\n';
		const h = makeReorderHarness(before);

		await h.reorder.nudgeReorderUnit([2], -1);

		expect(serialize(h.doc)).toBe(
			'Intro\n\nSecond\n\n<div>\nx\n</div>\n\n> quoted line\n- one\n- two\n'
		);
		expect(h.doc.children.map((c) => c.kind)).toEqual([
			'paragraph',
			'paragraph',
			'htmlBlock',
			'blockquote',
			'list'
		]);
		expectParseConverged(h.doc);
		await h.undo();
		expect(serialize(h.doc)).toBe(before);
	});
});
