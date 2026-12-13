// A range dragged out to another editor is taken out where its bytes are when that editor's drop
// lands, through a write here meanwhile; a write inside it keeps the text.
// Miss-analysis: the between-editors row wrote nothing in the first editor while the drag ran.

import { describe, expect, it } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { draggedSpan, dragRemoval } from '#lib/selection/cross-block/range-paste.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';
import { rangeContext } from './range-context';

const TEXT = 'alpha one\n\nbravo two\n\ncharlie three\n';

/** `bravo` dragged out of `TEXT`, with a host's draft write landing before the removal runs. */
async function removedAfter(from: number, to: number, text: string) {
	const h = makeTopHarness(TEXT);
	const drafts = draftRegistryOver(h);
	h.deps.drafts = drafts;
	const ctx = rangeContext(h.deps, h.controller);
	ctx.bytes.hold = (range) => drafts.hold(range);
	const dragged = draggedSpan(ctx, { path: [1], start: 0, end: 5 })!;
	expect(await drafts.edit().replace({ from, to }, text).commit()).toEqual({ ok: true });
	const removed = await dragRemoval(ctx, dragged)();
	dragged.release();
	return { removed, source: serialize(h.deps.doc), recording: drafts.watching() };
}

describe('a range dragged into another editor', () => {
	it('is taken out at its bytes after a write above it', async () => {
		const after = await removedAfter(0, 0, 'zero\n\n');
		expect(after).toEqual({
			removed: true,
			source: 'zero\n\nalpha one\n\n two\n\ncharlie three\n',
			recording: false
		});
	});

	it('stays after a write inside it', async () => {
		const at = TEXT.indexOf('bravo') + 2;
		const after = await removedAfter(at, at + 1, 'A');
		expect(after).toEqual({
			removed: false,
			source: 'alpha one\n\nbrAvo two\n\ncharlie three\n',
			recording: false
		});
	});
});
