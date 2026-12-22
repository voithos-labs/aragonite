import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { assignIds } from '#lib/block-id.js';
import { createSharingState, type SharingState } from '#lib/tree-operations/sharing.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { documentBody } from '#lib/tree-operations/node-primitives.js';
import { createScopeWriter, type ScopeWriter } from '#lib/editor-actions/commit/scope-writes.js';
import { serialize } from '#lib/core/serializer.js';
import { spliceChildren } from '#lib/tree-operations/children.js';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { writtenBelow } from '#lib/test/harness/settle-funnel.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';

// `createBlockListState` backfills only an absent `childIds` array, never a short one, so
// a hand-rolled splice at depth desyncs the keyed-each source permanently.
function quoteWithIds(source: string): CstNode {
	const quote = parse(source).children[0];
	quote.childIds = assignIds(quote.children!);
	return quote;
}

/** Nothing marked, then a generation bump: every existing node reads as snapshot-shared. */
function sharedEverything() {
	const sharing = createSharingState();
	sharing.markSnapshotTaken();
	return sharing;
}

/** The document scope's splice of the list at `path`'s parent, at `path`'s last index. */
function spliceAt(doc: Document, path: number[], add: CstNode[], sharing: SharingState): void {
	const writer = createScopeWriter(documentBody(doc), sharing, defaultGrammarView, '\n');
	writer.splice(path.slice(0, -1), path[path.length - 1], 1, add);
}

describe('a commit scope splice that removes a block', () => {
	it('keeps childIds in lockstep with the container it deletes from', () => {
		const doc = parse('> a\n>\n> b\n');
		const quote = doc.children[0];
		quote.childIds = assignIds(quote.children!);
		const survivingId = quote.childIds[1];

		spliceAt(doc, [0, 0], [], sharedEverything());

		const written = doc.children[0];
		expect(written.children).toHaveLength(1);
		expect(written.childIds).toEqual([survivingId]);
		// The quote is an undo entry's too, so the splice landed in its copy.
		expect(written).not.toBe(quote);
		expect(quote.children).toHaveLength(2);
	});

	it('splices a top-level child whose parent carries no childIds', () => {
		const doc = parse('a\n\nb\n');
		spliceAt(doc, [0], [], sharedEverything());
		expect(doc.children).toHaveLength(1);
		expect(doc.children[0].raw).toBe('b\n');
	});

	// The fix-up hands the vacated separator to the block that takes the position, a node the
	// snapshot still points at, so `sharing` is required and the heir is copied before the write.
	it('copies the heir before handing it the vacated separator, never writing the shared node', () => {
		const doc = parse('a\n\n# h\npara\n');
		const heirBefore = doc.children[2];
		expect(heirBefore.leadingTrivia).toBe('');

		spliceAt(doc, [1], [], sharedEverything());

		expect(doc.children[1].leadingTrivia).toBe('\n');
		expect(doc.children[1]).not.toBe(heirBefore);
		expect(heirBefore.leadingTrivia).toBe('');
	});
});

describe('a commit scope splice that replaces a block', () => {
	it('keeps childIds in lockstep when a replacement changes the child count', () => {
		const doc = parse('> a\n');
		const quote = doc.children[0];
		quote.childIds = assignIds(quote.children!);
		const replacement = parse('x\n\ny\n').children;

		spliceAt(doc, [0, 0], replacement, sharedEverything());

		expect(doc.children[0].children).toHaveLength(2);
		expect(doc.children[0].childIds).toHaveLength(2);
	});

	it('leaves the trailing siblings ids untouched', () => {
		const quote = quoteWithIds('> a\n>\n> b\n');
		const doc = { kind: 'document' as const, prefix: '', children: [quote], suffix: '' };
		const trailingId = quote.childIds![1];

		spliceAt(doc, [0, 0], parse('x\n').children, sharedEverything());

		expect(doc.children[0].childIds).toHaveLength(2);
		expect(doc.children[0].childIds![1]).toBe(trailingId);
	});
});

describe('a commit scope write on a path not below the scope', () => {
	it.each([
		{ name: 'own', write: (w: ScopeWriter) => w.own([0, 5]) },
		{ name: 'splice', write: (w: ScopeWriter) => w.splice([3], 0, 1, []) },
		{ name: 'writeLeaf', write: (w: ScopeWriter) => w.writeLeaf([0, 5], 'x') }
	])('$name throws before writing anything', ({ write }) => {
		const doc = parse('> a\n');
		const before = doc.children[0];
		const writer = createScopeWriter(
			documentBody(doc),
			sharedEverything(),
			defaultGrammarView,
			'\n'
		);

		expect(() => write(writer)).toThrow(/commit scope: no node at/);

		expect(takeDevWarns().map((w) => w.tag)).toEqual(['invariant:unshare-path-in-range']);
		expect(writer.owned).toEqual([]);
		expect(before.raw).toBe('> a\n');
	});
});

// Miss-analysis: the rows above drive `splice`, which fixes up its own list, and no row wrote a list
// it owned by hand, so the commit left those with blank lines and joins no reload reads.
describe('a list a mutation owned and wrote', () => {
	const sublist = (source: string) => {
		const list = parse(source).children[0];
		list.leadingTrivia = '\n';
		return list;
	};

	it('gets the commit’s fix-up, its blocks keeping their ids', () => {
		const doc = parse('- \n- b\n');
		let kept = '';
		writtenBelow(doc, (scope) => {
			const item = scope.own([0, 0]).at(-1)!;
			kept = item.childIds![0];
			spliceChildren(item, 1, 0, [sublist('- x\n')]);
		});

		// A blank line under an empty first row would read as a block of the item's own.
		expect(serialize(doc)).toBe('- \n  - x\n- b\n');
		expectParseConverged(doc);
		expect(doc.children[0].children![0].childIds).toEqual([kept, expect.any(String)]);
	});

	it('merges what a block nothing closes takes in', () => {
		const doc = parse('- <!-- a\n- b\n');
		writtenBelow(doc, (scope) => {
			const item = scope.own([0, 0]).at(-1)!;
			spliceChildren(item, 1, 0, [parse('- x\n').children[0]]);
		});

		const item = doc.children[0].children![0];
		expect(item.children!.map((block) => block.raw)).toEqual(['<!-- a\n- x\n']);
		expect(item.childIds).toHaveLength(1);
		expectParseConverged(doc);
	});

	it('gets it once, however often the mutation owned it, and none where it wrote nothing', () => {
		const doc = parse('- a\n- b\n');
		enablePerfInstruments();
		resetPerfInstruments();
		try {
			writtenBelow(doc, (scope) => {
				for (const source of ['- x\n', '1. y\n']) {
					const item = scope.own([0, 0]).at(-1)!;
					spliceChildren(item, item.children!.length, 0, [parse(source).children[0]]);
				}
				scope.own([0, 1]);
			});
			expect(perfSnapshot().settlePasses).toBe(1);
		} finally {
			disablePerfInstruments();
		}
		expect(serialize(doc)).toBe('- a\n  - x\n  1. y\n- b\n');
	});

	it('gets it over every write since it was first owned', () => {
		const doc = parse('- \n- b\n');
		writtenBelow(doc, (scope) => {
			for (const block of [sublist('- x\n'), parse('1. y\n').children[0]]) {
				const item = scope.own([0, 0]).at(-1)!;
				spliceChildren(item, item.children!.length, 0, [block]);
			}
		});

		expect(serialize(doc)).toBe('- \n  - x\n  1. y\n- b\n');
		expectParseConverged(doc);
	});

	it('keeps one id per block where it took a block out and merged the ones it put in', () => {
		const doc = parse('- a\n  1. x\n- b\n');
		let kept = '';
		writtenBelow(doc, (scope) => {
			const item = scope.own([0, 0]).at(-1)!;
			kept = item.childIds![0];
			spliceChildren(item, 1, 1, []);
			spliceChildren(item, 1, 0, parse('<!-- c\n').children);
			spliceChildren(item, 2, 0, parse('- y\n').children);
		});

		const item = doc.children[0].children![0];
		expect(item.children!.map((block) => block.raw)).toEqual(['a\n', '<!-- c\n- y\n']);
		expect(item.childIds).toEqual([kept, expect.any(String)]);
		expectParseConverged(doc);
	});

	it('is fixed up after the lists it holds, whichever was owned first', () => {
		const doc = parse('- a\n  > # h\n');
		writtenBelow(doc, (scope) => {
			spliceChildren(scope.own([0, 0]).at(-1)!, 2, 0, parse('r\n').children);
			// The quote now ends in a paragraph, which takes `r` in.
			spliceChildren(scope.own([0, 0, 1]).at(-1)!, 0, 1, parse('q\n').children);
		});

		const item = doc.children[0].children![0];
		expect(item.children!.map((block) => block.raw)).toEqual(['a\n', '> q\nr\n']);
		expectParseConverged(doc);
	});

	it('is rebuilt where it stands, once a later write carried it into another list', () => {
		const doc = parse('- a\n- b\n  - x\n\npara\n\n1. n\n   - m\n');
		writtenBelow(doc, (scope) => {
			spliceChildren(scope.own([0, 1]).at(-1)!, 1, 1, []);
			const list = scope.own([0]).at(-1)!;
			const written = list.children![1];
			spliceChildren(list, 1, 1, []);
			spliceChildren(scope.own([2, 0, 1]).at(-1)!, 1, 0, [written]);
		});

		expect(serialize(doc)).toBe('- a\n\npara\n\n1. n\n   - m\n   - b\n');
		expectParseConverged(doc);
	});
});
