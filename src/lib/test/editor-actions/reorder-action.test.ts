import { beforeEach, describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { rangeSelectionOf } from '#lib/test/harness/undo-entry.js';
import { makeReorderContainer, makeReorderHarness } from './reorder-harness';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';

// ── Top-level harness ─────────────────────────────────────────────────────────

// Parsed from source, so blank-line separators are real `leadingTrivia`, which separator moves need.
function makeTop(raws: string[]) {
	const h = makeReorderHarness(raws.join('\n\n') + '\n');
	return {
		...h,
		ids: h.getBlockIds,
		assertAligned() {
			const n = h.doc.children.length;
			expect(h.getBlockIds()).toHaveLength(n);
			expect(h.getBlockRefs()).toHaveLength(n);
			expect(new Set(h.getBlockIds()).size).toBe(n);
		}
	};
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('reorder action: top level', () => {
	it('nudge moves a block down, one undo step, ids preserved via idMap', async () => {
		const h = makeTop(['a', 'b', 'c']);
		const idsBefore = h.ids().slice();

		await h.reorder.nudgeReorderUnit([1], 1);

		expect(serialize(h.doc)).toBe('a\n\nc\n\nb\n');
		expect(h.ids()[2]).toBe(idsBefore[1]);
		expect(h.ids()[1]).toBe(idsBefore[2]);
		h.assertAligned();
	});

	it('nudge up at the head clamps to a no-op', async () => {
		const h = makeTop(['a', 'b']);
		const idsBefore = h.ids().slice();

		await h.reorder.nudgeReorderUnit([0], -1);

		expect(serialize(h.doc)).toBe('a\n\nb\n');
		expect(h.ids()).toEqual(idsBefore);
	});

	it('undo restores the original order in one step', async () => {
		const h = makeTop(['a', 'b', 'c']);
		await h.reorder.nudgeReorderUnit([0], 1);
		expect(serialize(h.doc)).toBe('b\n\na\n\nc\n');
		await h.undo();
		expect(serialize(h.doc)).toBe('a\n\nb\n\nc\n');
	});

	// A loose list parses to separate top-level `list` nodes (the blank line is the next
	// list's leadingTrivia), so this is the document branch, not the list branch.
	it('reorders blank-separated top-level list nodes, separators stay positional', async () => {
		const h = makeReorderHarness('- one\n\n- two\n\n- three\n');

		await h.reorder.moveReorderUnit([0], 2);

		const live = serialize(h.doc);
		expect(live).toBe('- two\n\n- three\n\n- one\n');
		expectParseConverged(h.doc);
		expect(serialize(parse(live))).toBe(live);
	});
});

describe('reorder action: list', () => {
	it('nudge moves a list item up and down (down at the tail clamps)', async () => {
		const up = makeReorderContainer('- one\n- two\n- three\n');
		await up.reorder.nudgeReorderUnit([0, 2, 0], -1);
		expect(serialize(up.doc)).toBe('- one\n- three\n- two\n');

		const down = makeReorderContainer('- one\n- two\n- three\n');
		await down.reorder.nudgeReorderUnit([0, 2, 0], 1);
		expect(serialize(down.doc)).toBe('- one\n- two\n- three\n');
	});

	it('moving a list item keeps its keyed id (idMap, not recreate)', async () => {
		const h = makeReorderContainer('- one\n- two\n- three\n');
		const idsBefore = h.ids().slice();
		await h.reorder.nudgeReorderUnit([0, 2, 0], -1);
		expect(h.ids()[1]).toBe(idsBefore[2]);
		expect(h.ids()[2]).toBe(idsBefore[1]);
	});

	it('ordered list renumbers and stays byte-stable', async () => {
		const h = makeReorderContainer('1. one\n2. two\n3. three\n');
		await h.reorder.nudgeReorderUnit([0, 2, 0], -1);
		expect(serialize(h.doc)).toBe('1. one\n2. three\n3. two\n');
		h.assertStable();
	});
});

describe('reorder action: blockquote', () => {
	it('drag move (absolute toIndex) reorders and undoes in one byte-exact step', async () => {
		const h = makeReorderContainer('> a\n>\n> b\n>\n> c\n');
		await h.reorder.moveReorderUnit([0, 0], 2);
		expect(serialize(h.doc)).toBe('> b\n>\n> c\n>\n> a\n');
		await h.undo();
		expect(serialize(h.doc)).toBe('> a\n>\n> b\n>\n> c\n');
	});

	it('drag move clamps an out-of-range toIndex to the last slot', async () => {
		const h = makeReorderContainer('> a\n>\n> b\n>\n> c\n');
		await h.reorder.moveReorderUnit([0, 0], 99);
		expect(serialize(h.doc)).toBe('> b\n>\n> c\n>\n> a\n');
	});

	// A drag carries no live caret, so the snapshot builds the restore path itself; a
	// top-level index there strands the caret on an unrelated block after undo.
	it('a no-caret container reorder snapshots a deep restore path', async () => {
		const h = makeReorderContainer('> a\n>\n> b\n>\n> c\n');
		await h.reorder.moveReorderUnit([0, 0], 2);
		const { undo } = h.deps.undoManager.getStacks();
		expect(rangeSelectionOf(undo.at(-1)!).focus.path).toEqual([0, 0]);
	});
});

// A drag stops at the container's boundary; a one-step move from its body moves it whole.
describe('reorder action: plugin (opaque) container', () => {
	beforeEach(() => useFixturePlugins([admonitions]));

	function makeDeclineHarness() {
		const harness = makeReorderHarness('TOP\n\n:::tip\nBody\n:::\n\nBOTTOM\n');
		return { harness, reorder: harness.reorder };
	}

	it('a body-leaf nudge moves the container whole, one undo entry, its body inside', async () => {
		const { harness, reorder } = makeDeclineHarness();
		const before = serialize(harness.doc);

		expect(await reorder.nudgeReorderUnit([1, 1], -1)).toBe(true);

		expect(serialize(harness.doc)).toBe(':::tip\nBody\n:::\n\nTOP\n\nBOTTOM\n');
		expect(harness.doc.children[0].children?.map((child) => child.raw)).toEqual([
			':::tip\n',
			'Body\n'
		]);
		expect(harness.deps.undoManager.getStacks().undo).toHaveLength(1);
		await harness.undo();
		expect(serialize(harness.doc)).toBe(before);
	});

	it('a nudge with nowhere to go is a no-op: no undo entry, no edit event', async () => {
		const { harness, reorder } = makeDeclineHarness();
		const before = serialize(harness.doc);
		let edits = 0;
		harness.events.on('edit', () => edits++);

		expect(await reorder.nudgeReorderUnit([0], -1)).toBe(false);

		expect(edits).toBe(0);
		expect(harness.deps.undoManager.getStacks().undo).toHaveLength(0);
		expect(serialize(harness.doc)).toBe(before);
	});

	it('a body-leaf drag move is a no-op: the teleport is gone', async () => {
		const { harness, reorder } = makeDeclineHarness();
		const before = serialize(harness.doc);
		let edits = 0;
		harness.events.on('edit', () => edits++);

		await reorder.moveReorderUnit([1, 1], 0);

		expect(edits).toBe(0);
		expect(harness.deps.undoManager.getStacks().undo).toHaveLength(0);
		expect(serialize(harness.doc)).toBe(before);
	});
});

// A loose list is one list to a move though each run is a list of its own in the tree.
describe('reorder action: a loose list', () => {
	it('an item trades places across a blank line, the runs renumbered, one undo entry', async () => {
		const h = makeReorderHarness('1. a\n\n2. b\n\n3. c\n');

		expect(await h.reorder.nudgeReorderUnit([1, 0, 0], 1)).toBe(true);

		expect(serialize(h.doc)).toBe('1. a\n\n2. c\n\n3. b\n');
		expectParseConverged(h.doc);
		expect(h.deps.undoManager.getStacks().undo).toHaveLength(1);
		await h.undo();
		expect(serialize(h.doc)).toBe('1. a\n\n2. b\n\n3. c\n');
	});

	it('a tight pair keeps its spacing when its last item trades with the loose run below', async () => {
		const h = makeReorderHarness('- a\n- b\n\n- c\n');
		await h.reorder.nudgeReorderUnit([0, 1, 0], 1);
		expect(serialize(h.doc)).toBe('- a\n- c\n\n- b\n');
	});

	it("the whole list's last item takes every run past the block below", async () => {
		const h = makeReorderHarness('1. a\n\n2. b\n\npara\n');
		await h.reorder.nudgeReorderUnit([1, 0, 0], 1);
		expect(serialize(h.doc)).toBe('para\n\n1. a\n\n2. b\n');
		expectParseConverged(h.doc);
	});
});
