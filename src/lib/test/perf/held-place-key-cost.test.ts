// A key typed while a card or menu holds its place maps the held ranges through that key's change
// alone, so the key costs as much after hundreds of writes as after one.
// Miss-analysis: the held-range rows counted a hold read once after one write, and no row read a
// hold again and again over a run of writes, as a menu left open under a peer's typing does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const maps = vi.hoisted(() => ({ count: 0 }));

vi.mock('#lib/editor-actions/commit/change-record.js', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('#lib/editor-actions/commit/change-record.js')>();
	return {
		...actual,
		rangeThrough: (...args: Parameters<typeof actual.rangeThrough>) => (
			maps.count++,
			actual.rangeThrough(...args)
		)
	};
});

import { configureEditorEnv, resetEditorEnv } from '@voithos-labs/aragonite/dev-checks';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { legalizeWrite } from '#lib/tree-operations/content-write.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { holdBlock, holdSpan } from '#lib/selection/range-bytes.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';

const TEXT = 'alpha one\n\nbravo two\n\nhi /\n';

beforeEach(() => configureEditorEnv({ isDev: false }));
afterEach(() => resetEditorEnv());

/** The maps each key of `keys` costs, typed at the end of the last block with `hold` open. */
function mapsPerKey(hold: (h: ReturnType<typeof makeTopHarness>) => { now(): unknown } | null) {
	const h = makeTopHarness(TEXT);
	const drafts = draftRegistryOver(h);
	h.deps.drafts = drafts;
	h.deps.bytes.hold = (range) => drafts.edit(undefined, range);
	const held = hold(h);
	expect(held).not.toBeNull();
	const at = h.deps.doc.children.length - 1;
	const counts: number[] = [];
	for (let key = 0; key < 300; key++) {
		const raw = h.deps.doc.children[at].raw;
		const write = legalizeWrite(h.deps.doc, at, raw + 'x', 'authored', defaultGrammarView);
		maps.count = 0;
		expect(h.controller.typeLeaf(docPathFrom([at]), write, 0).wrote).toBe(true);
		expect(held!.now()).not.toBeNull();
		counts.push(maps.count);
	}
	return counts;
}

describe('a key typed while a place is held', () => {
	it.each([
		['a menu’s trigger', (h) => holdSpan(h.deps.bytes, { path: [2], start: 3, end: 4 })],
		['a block’s menu', (h) => holdBlock(h.deps.bytes, [0])]
	] satisfies [string, Parameters<typeof mapsPerKey>[0]][])(
		'maps %s as often at the 300th key as at the second',
		(_, hold) => {
			const counts = mapsPerKey(hold);
			expect(counts[299]).toBe(counts[1]);
			expect(counts[1]).toBeGreaterThan(0);
		}
	);
});
