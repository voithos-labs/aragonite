// A boundary inside a box with no block on one side is held by the box's own edge there: the end
// slot survives its one neighbour going and goes only with the box; slot 0 keeps its first child's
// first byte, which any run removing that child starts at. Middle slots and the document's gaps
// keep their two neighbours alone.
// Miss-analysis: no row took a box's last child away while a place at the box's end was held.
import { beforeEach, describe, expect, it } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { holdBoundary } from '#lib/selection/range-bytes.js';
import type { GapCaretPosition } from '#lib/selection/gap-caret.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';
import { registerCalloutForTests } from './chrome-plugins';

/** The boundary `gap` of `text` held, `cut` removed from the bytes, and where the hold reads it then. */
async function heldThrough(
	text: string,
	gap: GapCaretPosition,
	cut: string,
	from = text.indexOf(cut)
) {
	const h = makeTopHarness(text);
	const drafts = draftRegistryOver(h);
	h.deps.bytes.hold = (range) => drafts.edit(undefined, range);
	const held = holdBoundary(h.deps.bytes, gap)!;
	const done = await drafts
		.edit()
		.replace({ from, to: from + cut.length }, '')
		.commit();
	expect(done).toEqual({ ok: true });
	const now = held.now();
	held.release();
	return { now, after: serialize(h.deps.doc) };
}

const BOX = 'before\n\n:::callout T\n\n![A](a.png)\n\n![B](b.png)\n\n:::\n\nafter\n';
const QUOTE = 'before\n\n> ![X](x.png)\n>\n> ![Y](y.png)\n\nafter\n';

describe('a boundary held by the box’s own edge', () => {
	beforeEach(registerCalloutForTests);

	// [row, document, the boundary, the bytes removed, where it reads after]
	const ROWS: [string, string, GapCaretPosition, string, GapCaretPosition | null][] = [
		[
			'the end slot, its last child gone with the blank line above',
			BOX,
			{ parentPath: [1], index: 3 },
			'\n\n![B](b.png)',
			{ parentPath: [1], index: 2 }
		],
		[
			'the end slot, its last child gone with the blank line below',
			BOX,
			{ parentPath: [1], index: 3 },
			'![B](b.png)\n\n',
			{ parentPath: [1], index: 2 }
		],
		[
			'the end slot, the box gone whole',
			BOX,
			{ parentPath: [1], index: 3 },
			':::callout T\n\n![A](a.png)\n\n![B](b.png)\n\n:::\n\n',
			null
		],
		[
			'a middle slot, both its neighbours gone',
			BOX,
			{ parentPath: [1], index: 2 },
			'![A](a.png)\n\n![B](b.png)',
			null
		],
		[
			'slot 0 of a quote, its first child gone with the blank line below',
			QUOTE,
			{ parentPath: [1], index: 0 },
			'![X](x.png)\n>\n> ',
			{ parentPath: [1], index: 0 }
		],
		[
			'slot 0 of a quote, its only child gone',
			'before\n\n> ![X](x.png)\n\nafter\n',
			{ parentPath: [1], index: 0 },
			'![X](x.png)',
			{ parentPath: [1], index: 0 }
		],
		[
			'slot 0 of a list item, its only child gone with the blank line below',
			'- ![X](x.png)\n\n  more\n',
			{ parentPath: [0, 0], index: 0 },
			'![X](x.png)\n\n  ',
			{ parentPath: [0, 0], index: 0 }
		],
		[
			'slot 0 of a quote, the quote gone whole',
			QUOTE,
			{ parentPath: [1], index: 0 },
			'> ![X](x.png)\n>\n> ![Y](y.png)\n\n',
			null
		],
		[
			'the document’s end, its last block gone',
			'a\n\nb\n',
			{ parentPath: [], index: 2 },
			'\n\nb',
			{ parentPath: [], index: 1 }
		]
	];

	it.each(ROWS)('%s', async (_name, text, gap, cut, want) => {
		expect((await heldThrough(text, gap, cut)).now).toEqual(want);
	});
});
