import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { mergeJoinsAt, type TrackedPosition } from '#lib/tree-operations/fix-up/apply.js';
import { updateNodeContent } from '#lib/tree-operations/content-write.js';
import { documentBody } from '#lib/tree-operations/node-primitives.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { ensureUnsharedPath } from '#lib/tree-operations/unshare.js';
import { rebuildUnsharedChain, type AncestrySeamFold } from '#lib/tree-operations/chain-rebuild.js';
import { rebuildContainerRaw } from '#lib/schema/container-raw.js';
import { makeNestedHarness } from '#lib/test/harness/editor-actions.js';
import { describeConvergence } from '#lib/test/harness/parse-converged.js';
import type { CstNode } from '#lib/core/nodes.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { fixtureGrammar } from '#lib/test/harness/fixture-grammar.js';
import { reorderSettled } from '#lib/test/harness/settle-funnel.js';

// A mutation can break a join that was already correct (a demoted heading, a reorder that pulls an
// interrupter out), so the neighbour merge brings the siblings to the reading their reload gives.
// Miss-analysis: GH #21, the join was tested at the delete alone, never at the other mutations.

const sharing = () => createSharingState();

describe('a kind demotion settles the join below (GH #21)', () => {
	it('absorbs the neighbour a typed character turned into a continuation', () => {
		const doc = parse('# h\nb\n');

		const { change } = updateNodeContent(
			doc,
			0,
			'x# h\n',
			defaultGrammarView,
			createSharingState()
		);

		expect(serialize(doc)).toBe('x# h\nb\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => c.raw)).toEqual(['x# h\nb\n']);
		expect(change).toEqual({ op: 'replace', at: 0, count: 2, newCount: 1, idMap: { 0: 0 } });
	});

	// The other side of the same `updateNodeContent` branch: the marker deleted rather than pushed off.
	it('absorbs when the marker is deleted instead', () => {
		const doc = parse('# h\nb\n');

		updateNodeContent(doc, 0, ' h\n', defaultGrammarView, createSharingState());

		expect(serialize(doc)).toBe(' h\nb\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => c.raw)).toEqual([' h\nb\n']);
	});

	// Only a tight join is broken; a separated neighbour still reloads as its own block, so the
	// merge declines rather than eating the line between them.
	it('leaves a separated neighbour standing', () => {
		const doc = parse('# h\n\nb\n');

		updateNodeContent(doc, 0, 'x# h\n', defaultGrammarView, createSharingState());

		expect(serialize(doc)).toBe('x# h\n\nb\n');
		expect(doc.children.map((c) => c.raw)).toEqual(['x# h\n', 'b\n']);
		expect(describeConvergence(doc)).toBeNull();
	});

	// The content write exists at two levels, and the container one takes marker-stripped body
	// bytes, a different reading path than the document's, so it needs its own pin.
	it('absorbs inside a container body too', () => {
		const doc = parse('> # h\n> b\n');
		const quote = doc.children[0];

		const { change } = updateNodeContent(
			{ children: quote.children!, owner: quote, lineEnding: '\n' },
			0,
			'x# h\n',
			defaultGrammarView,
			createSharingState()
		);
		rebuildContainerRaw(quote, fixtureGrammar);

		expect(serialize(doc)).toBe('> x# h\n> b\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(quote.children!.map((c) => c.raw)).toEqual(['x# h\nb\n']);
		expect(change).toEqual({ op: 'replace', at: 0, count: 2, newCount: 1, idMap: { 0: 0 } });
	});

	// A multi-block write puts a new block against the follower, so the join to ask is the one
	// at the last block written, not at the position the gesture named.
	it('asks at the last block a multi-block write created', () => {
		const doc = parse('# h\nb\n');

		const { change } = updateNodeContent(
			doc,
			0,
			'---\nx\n',
			defaultGrammarView,
			createSharingState()
		);

		expect(serialize(doc)).toBe('---\nx\nb\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			['thematicBreak', '---\n'],
			['paragraph', 'x\nb\n']
		]);
		expect(change).toEqual({ op: 'replace', at: 0, count: 2, newCount: 2, idMap: { 0: 0 } });
	});

	// Miss-analysis: every merge row grew the upper block, and none made it give a line away.
	it('gives the paragraph above its last line as the header a demoted heading completes', () => {
		const doc = parse('foo\n| x |\n# | - |\n');

		updateNodeContent(doc, 1, '| - |\n', defaultGrammarView, createSharingState());

		expect(serialize(doc)).toBe('foo\n| x |\n| - |\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			['paragraph', 'foo\n'],
			['table', '| x |\n| - |\n']
		]);
	});
});

describe('a reorder settles the joins the move disturbed (GH #21)', () => {
	it('folds the pair an interrupter moved out from between', () => {
		const doc = parse('a\n# h\nb\n');

		const result = reorderSettled(documentBody(doc), 1, 2, sharing(), defaultGrammarView);

		expect(serialize(doc)).toBe('a\nb\n# h\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => c.raw)).toEqual(['a\nb\n', '# h\n']);
		// The heading the merge did not eat keeps its position's identity: only the merged
		// window's blocks get new ids.
		expect(result.change).toEqual({
			op: 'replace',
			at: 0,
			count: 3,
			newCount: 2,
			idMap: { 0: 0, 1: 1 }
		});
		// The moved block outlived a merge above it, so the caret lands one position short of `to`.
		expect(result.landing).toBe(1);
	});

	// The window's lower edge: the same move upward leaves the pair adjacent below it.
	it('folds the pair the move left below the window', () => {
		const doc = parse('a\n# h\nb\n');

		const result = reorderSettled(documentBody(doc), 1, 0, sharing(), defaultGrammarView);

		expect(serialize(doc)).toBe('# h\na\nb\n');
		expect(describeConvergence(doc)).toBeNull();
		expect(doc.children.map((c) => c.raw)).toEqual(['# h\n', 'a\nb\n']);
		expect(result.landing).toBe(0);
	});

	it('stays a plain permutation where every join holds', () => {
		const doc = parse('a\n\nb\n\nc\n');

		const result = reorderSettled(documentBody(doc), 0, 2, sharing(), defaultGrammarView);

		expect(serialize(doc)).toBe('b\n\nc\n\na\n');
		expect(result.change).toEqual({
			op: 'replace',
			at: 0,
			count: 3,
			newCount: 3,
			idMap: { 0: 1, 1: 2, 2: 0 }
		});
		expect(result.landing).toBe(2);
		expect(describeConvergence(doc)).toBeNull();
	});

	// A structured container's children have no standalone reading (two items' joined bytes read
	// as a nested list, which is the parent's kind), so a join inside one cannot be asked.
	it('never folds a list into its own items', () => {
		const doc = parse('- a\n- # h\n- b\n');
		const items = doc.children[0].children!;

		const body = { children: items, owner: doc.children[0], lineEnding: '\n' as const };
		const result = reorderSettled(body, 1, 2, sharing(), defaultGrammarView);

		expect(items.map((c) => c.raw)).toEqual(['- a\n', '- b\n', '- # h\n']);
		expect(result.landing).toBe(2);
	});
});

// No single reorder reaches two disjoint merges, so the union of their windows is tested at the
// helper's own contract.
describe('mergeJoinsAt reports disjoint folds as one window', () => {
	it('unions them and carries the tracked index through both', () => {
		const block = (source: string): CstNode => parse(source, { scope: 'fragment' }).children[0];
		const children = ['a\n', 'b\n', '# h\n', 'c\n', 'd\n'].map(block);
		const tracked: TrackedPosition = { index: 4, offset: 0 };

		const change = mergeJoinsAt(
			{ children, owner: undefined, lineEnding: '\n' },
			0,
			5,
			defaultGrammarView,
			createSharingState(),
			tracked
		);

		expect(children.map((c) => c.raw)).toEqual(['a\nb\n', '# h\n', 'c\nd\n']);
		// Each merged block keeps the id of its topmost block, and the heading between keeps its own.
		expect(change).toEqual({
			op: 'replace',
			at: 0,
			count: 5,
			newCount: 3,
			idMap: { 0: 0, 1: 2, 2: 3 }
		});
		expect(tracked.index).toBe(2);
	});
});

// A list-scope delete keeps the list's start, so the list still interrupts the paragraph above.
// Miss-analysis: GH #176, no fuzzer case mutated inside a container and asked about its position.
describe('a nested delete leaves an ordered list interrupting (GH #176)', () => {
	it.each([
		{ item: 0, bytes: 'a\n1. y\n' },
		{ item: 1, bytes: 'a\n1. x\n' }
	])('deleting item $item keeps the list standing', async ({ item, bytes }) => {
		const h = makeNestedHarness('a\n1. x\n2. y\n', { index: 1, listOverrides: true });

		await h.bundle.blockEdit.deleteBlock(item, 'keyless');

		expect(serialize(h.deps.doc)).toBe(bytes);
		expect(h.deps.doc.children.map((c) => c.kind)).toEqual(['paragraph', 'list']);
		expect(describeConvergence(h.deps.doc)).toBeNull();
		expect(h.deps.blockIds).toHaveLength(2);
	});

	// A body write can let a tight follower lazily continue the quote, so the pair reloads as one
	// and the join below the container's position is asked too.
	it('folds the follower a body write let the container continue into', () => {
		const doc = parse('> a\n> # h\ntext\n');
		expect(doc.children.map((c) => c.kind)).toEqual(['blockquote', 'paragraph']);
		const share = sharing();
		const chain = ensureUnsharedPath(doc, [0, 1], share);
		const quote = chain[0];

		updateNodeContent(
			{ children: quote.children!, owner: quote, lineEnding: '\n' },
			1,
			'h\n',
			defaultGrammarView,
			createSharingState()
		);
		const folds: AncestrySeamFold[] = [];
		rebuildUnsharedChain(doc, chain, share, folds, defaultGrammarView);

		expect(serialize(doc)).toBe('> a\n> h\ntext\n');
		expect(doc.children.map((c) => c.kind)).toEqual(['blockquote']);
		expect(folds).toHaveLength(1);
		expect(describeConvergence(doc)).toBeNull();
	});
});
