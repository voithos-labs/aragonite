// Where a document's top-level blocks start, and G1.209 and G1.301: the editor's kept record of
// them, and its plain list of their nodes, answer as a fresh read does after any run of announced
// writes, read only the blocks a write named, and a write that names the wrong blocks, or a read
// made before a write announced, is caught.
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import type { Document } from '#lib/core/nodes.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { createKeptStarts } from '#lib/editor-actions/commit/kept-starts.js';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import {
	changedRun,
	measured,
	topsOf,
	type TopLevelChange
} from '#lib/tree-operations/top-level-starts.js';
import { takeDevWarns } from '../support/warn-gate';

afterEach(disablePerfInstruments);

const paragraphs = (n: number, word = 'line') =>
	Array.from({ length: n }, (_, i) => `${word} ${i}\n`).join('\n');
const blocks = (n: number, word: string) => parse(paragraphs(n, word)).children;

/** Every answer the starts give about `doc`. */
function answers(doc: DocumentView, starts = measured(doc).starts) {
	return {
		length: starts.length,
		ends: doc.children.map((_, i) => [starts.start(i), starts.end(i)])
	};
}

/** `doc` with a record a question has measured, and a write made the way every announcer makes one. */
function kept(doc: Document) {
	let announced = 0;
	const record = createKeptStarts(
		() => doc,
		() => announced++,
		// The rows that break the record on purpose assert on the dev warning it raises.
		() => {}
	);
	void record.read().starts.length;
	// The list of nodes too, which the first reader of it makes.
	void topsOf(record.read());
	return {
		record,
		announced: () => announced,
		write(mutate: () => void, changes: readonly TopLevelChange[] | null) {
			record.duringWrite(() => {
				mutate();
				return { touched: changes && (() => changes) };
			});
		}
	};
}

const SOURCES = [
	'a\n\nb\n\n\nc\n',
	'\n\nlead\n\n- one\n- two\n',
	'open',
	'> q\n\n```\ncode\n```\n'
];

describe('the starts of a measured document', () => {
	it.each(SOURCES)('each block sits where its bytes do, in %j', (source) => {
		const doc = parse(source);
		const { starts } = measured(doc);
		doc.children.forEach((block, i) => {
			expect(source.slice(starts.start(i), starts.end(i))).toBe(block.leadingTrivia + block.raw);
		});
		expect(starts.length).toBe(source.length);
	});

	it.each(SOURCES)(
		'a byte is held by the first block ending past it, or the last, in %j',
		(source) => {
			const doc = parse(source);
			const { starts } = measured(doc);
			for (let byte = 0; byte <= source.length + 1; byte++) {
				const first = doc.children.findIndex((_, i) => byte < starts.end(i));
				expect(starts.holding(byte)).toBe(first < 0 ? doc.children.length - 1 : first);
			}
		}
	);

	it('a document with no block holds no byte, and is as long as its prefix and suffix', () => {
		const { starts } = measured({ kind: 'document', prefix: '\n', children: [], suffix: '\n' });
		expect([starts.length, starts.holding(0)]).toEqual([2, -1]);
	});
});

describe('G1.209 the kept record answers as a fresh measure does', () => {
	it('after any run of writes that name their blocks, or name none', () => {
		const write = fc.record({
			at: fc.nat(40),
			removed: fc.nat(3),
			inserted: fc.nat(3),
			named: fc.boolean()
		});
		fc.assert(
			fc.property(fc.array(write, { maxLength: 12 }), fc.nat(40), (writes, asked) => {
				const doc = parse(paragraphs(8));
				const k = kept(doc);
				writes.forEach(({ at, removed, inserted, named }, round) => {
					const from = Math.min(at, doc.children.length);
					const taken = Math.min(removed, doc.children.length - from);
					const change = { at: from, removed: taken, inserted };
					k.write(
						() => doc.children.splice(from, taken, ...blocks(inserted, `w${round}`)),
						named ? [change] : null
					);
					// Read part of the way down, so the next write lands on a half-summed record.
					if (doc.children.length > 0) k.record.read().starts.end(asked % doc.children.length);
				});
				expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
				expect(serialize(doc).length).toBe(k.record.read().starts.length);
				const tops = topsOf(k.record.read());
				expect(
					tops.length === doc.children.length && tops.every((n, i) => n === doc.children[i])
				).toBe(true);
			})
		);
		expect(takeDevWarns()).toEqual([]);
	});

	// The byte splice takes its view before it writes and checks what it wrote against that view.
	it('a view read before a write that puts in a new list answers for the list it read', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		const view = k.record.read();
		const was = answers(view.doc);
		const list = [...view.doc.children];
		k.record.duringWrite(() => {
			doc.children = [...doc.children.slice(0, 2), ...blocks(3, 'new'), ...doc.children.slice(3)];
			doc.suffix = '\n';
			expect(answers(view.doc, view.starts)).toEqual(was);
			return { touched: () => [{ at: 2, removed: 1, inserted: 3 }] };
		});
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		// Kept past the announcement, it still answers for its own document, and leaves the record be.
		expect(answers(view.doc, view.starts)).toEqual(was);
		expect(topsOf(view)).toEqual(list);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(takeDevWarns()).toEqual([]);
	});

	it('after two runs named in one write, each counted before either was made', () => {
		const doc = parse(paragraphs(10));
		const k = kept(doc);
		k.write(() => {
			doc.children.splice(7, 2, ...blocks(1, 'low'));
			doc.children.splice(2, 1, ...blocks(3, 'high'));
		}, [
			{ at: 2, removed: 1, inserted: 3 },
			{ at: 7, removed: 2, inserted: 1 }
		]);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(takeDevWarns()).toEqual([]);
	});

	it.each([50, 200])('reads the block a write named and the last, in a document of %i', (n) => {
		const doc = parse(paragraphs(n));
		const k = kept(doc);
		resetPerfInstruments();
		enablePerfInstruments();
		k.write(() => (doc.children[3].raw = 'longer line\n'), [{ at: 3, removed: 1, inserted: 1 }]);
		expect(k.record.read().starts.end(n - 1)).toBe(serialize(doc).length);
		expect(perfSnapshot().topBlocksMeasured).toBe(2);
	});

	it('follows the last block, which a write leaving the last line open rewrites unnamed', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => {
			doc.children.splice(2, 1);
			doc.children[4] = { ...doc.children[4], raw: 'line 5' };
		}, [{ at: 2, removed: 1, inserted: 0 }]);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(topsOf(k.record.read())[4]).toBe(doc.children[4]);
		expect(takeDevWarns()).toEqual([]);
	});

	it('drops its list of nodes when the tree took a list in its place with no write announced', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		doc.children = parse(paragraphs(6)).children;
		k.write(() => (doc.children[1] = { ...doc.children[1] }), [{ at: 1, removed: 1, inserted: 1 }]);
		const tops = topsOf(k.record.read());
		expect(tops.every((node, i) => node === doc.children[i])).toBe(true);
		expect(takeDevWarns()).toEqual([]);
	});

	it('forgets on a write that names nothing, and measures again only when read', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => (doc.children[1].raw = 'x\n'), null);
		expect(k.record.isMeasured()).toBe(false);
		k.write(() => (doc.children[2].raw = 'y\n'), [{ at: 2, removed: 1, inserted: 1 }]);
		expect(k.record.isMeasured()).toBe(false);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(k.record.isMeasured()).toBe(true);
	});

	it('measures nothing until a position is asked for, and asks no write for its runs till then', () => {
		const doc = parse(paragraphs(6));
		const record = createKeptStarts(
			() => doc,
			() => {},
			(error) => {
				throw error;
			}
		);
		resetPerfInstruments();
		enablePerfInstruments();
		void record.read();
		record.duringWrite(() => {
			doc.children[1].raw = 'x\n';
			return {
				touched: () => expect.unreachable('a record nobody asked has no use for the runs')
			};
		});
		expect([record.isMeasured(), perfSnapshot().topBlocksMeasured]).toEqual([false, 0]);
		expect(record.read().starts.end(1)).toBe(serialize(doc).indexOf('x\n') + 2);
		expect([record.isMeasured(), perfSnapshot().topBlocksMeasured]).toEqual([true, 6]);
	});

	it('follows a document whose prefix a write changed', () => {
		const doc = parse(paragraphs(4));
		const k = kept(doc);
		k.write(() => (doc.prefix = '\n\n'), []);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
	});

	it('forgets on a run wider than it would measure', () => {
		const doc = parse(paragraphs(4));
		const k = kept(doc);
		k.write(
			() => doc.children.splice(1, 0, ...blocks(600, 'wide')),
			[{ at: 1, removed: 0, inserted: 600 }]
		);
		expect(k.record.isMeasured()).toBe(false);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
	});

	it('refuses a write that opens inside another before it runs, and keeps the outer one', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		let inner: unknown = null;
		k.record.duringWrite(() => {
			doc.children[1].raw = 'outer\n';
			expect(k.record.writing()).toBe(true);
			try {
				k.write(() => (doc.children[4].raw = 'inner\n'), [{ at: 4, removed: 1, inserted: 1 }]);
			} catch (error) {
				inner = error;
			}
			return { touched: () => [{ at: 1, removed: 1, inserted: 1 }] };
		});
		expect((inner as Error).message).toBe('aragonite: a write started inside another write');
		expect(doc.children[4].raw).not.toBe('inner\n');
		expect([k.record.writing(), k.record.isMeasured(), k.announced()]).toEqual([false, true, 1]);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(takeDevWarns()).toEqual([]);
	});
});

describe('G1.209 a record told wrong, or read too early, is caught', () => {
	const tags = () => takeDevWarns().map((w) => w.tag);

	it('a write that names a block it did not change', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => (doc.children[3].raw = 'changed\n'), [{ at: 5, removed: 1, inserted: 1 }]);
		expect(tags()).toEqual(['invariant:kept-starts-current']);
	});

	it('a write that names one block of the two it changed', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => {
			doc.children[3].raw = 'changed\n';
			doc.children[4].raw = 'and its neighbour\n';
		}, [{ at: 3, removed: 1, inserted: 1 }]);
		expect(tags()).toEqual(['invariant:kept-starts-current']);
	});

	it('a write that miscounts the blocks it put in', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(
			() => doc.children.splice(2, 1, ...blocks(2, 'two')),
			[{ at: 2, removed: 1, inserted: 1 }]
		);
		expect(tags()).toEqual(['invariant:kept-tops-current', 'invariant:kept-starts-current']);
	});

	// Past the document's end a run reads no block, so the list of nodes stays the tree's there.
	it.each([
		['fewer blocks than it took out', 2, { at: 2, removed: 1, inserted: 0 }, true],
		['more blocks than it put in', 0, { at: 5, removed: 1, inserted: 4 }, false]
	])('a write that names %s, which is measured again', (_name, taken, run, listWrong) => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => doc.children.splice(2, taken), [run]);
		expect(tags()).toEqual([
			...(listWrong ? ['invariant:kept-tops-current'] : []),
			'invariant:kept-starts-current'
		]);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		tags();
	});

	it('G1.301 a write that puts a copy in a slot it never named, its bytes the same', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => (doc.children[3] = { ...doc.children[3] }), [{ at: 5, removed: 1, inserted: 1 }]);
		expect(tags()).toEqual(['invariant:kept-tops-current']);
	});

	// A save is the net under every kept reading, so it reads the tree, never the kept list.
	it('a save after a write that never named the copy it put in reads the tree, and says so', () => {
		const doc = parse(paragraphs(6));
		const errors: Error[] = [];
		const record = createKeptStarts(
			() => doc,
			() => {},
			(error) => errors.push(error)
		);
		void record.read().starts.length;
		record.duringWrite(() => {
			doc.children[3] = { ...doc.children[3], raw: 'changed\n' };
			return { touched: () => [{ at: 5, removed: 1, inserted: 1 }] };
		});
		tags();
		expect(record.saved()).toBe(serialize(doc));
		expect(errors).toHaveLength(1);
		tags();
	});

	it('a read between a write and its announcement, which is answered from the tree', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.record.duringWrite(() => {
			doc.children[0].raw = 'a longer first line\n';
			expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
			expect(tags()).toEqual(['invariant:kept-starts-current']);
			return { touched: () => [{ at: 0, removed: 1, inserted: 1 }] };
		});
		expect(tags()).toEqual([]);
	});

	it('G1.301 a list of nodes asked for inside a write is never the one kept', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.write(() => {}, null);
		const view = k.record.read();
		k.write(() => {
			doc.children.splice(2, 0, ...blocks(1, 'new'));
			void topsOf(view);
		}, [{ at: 2, removed: 0, inserted: 1 }]);
		expect(topsOf(k.record.read())).toEqual(doc.children);
		expect(tags()).toEqual([]);
	});

	it('a write put back as it stood reads again without complaint', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		k.record.duringWrite(() => ({ touched: 'unchanged' }));
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect([k.record.isMeasured(), k.announced()]).toEqual([true, 0]);
		expect(tags()).toEqual([]);
	});

	it('a write that threw leaves nothing kept until the next write announces', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		const thrown = () =>
			k.record.duringWrite(() => {
				doc.children[1].raw = 'left behind by the rollback\n';
				throw new Error('part way');
			});
		expect(thrown).toThrow('part way');
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect([k.record.isMeasured(), k.record.unannounced(), k.announced()]).toEqual([
			false,
			true,
			0
		]);
		k.write(() => (doc.children[2].raw = 'the next write\n'), [{ at: 2, removed: 1, inserted: 1 }]);
		expect([k.record.unannounced(), k.announced()]).toEqual([false, 1]);
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(k.record.isMeasured()).toBe(true);
		expect(tags()).toEqual([]);
	});

	it('a write that throws as it says what it changed leaves nothing kept either', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		const thrown = () =>
			k.record.duringWrite(() => {
				doc.children[1].raw = 'written, then the runs threw\n';
				return {
					touched: () => {
						throw new Error('no runs');
					}
				};
			});
		expect(thrown).toThrow('no runs');
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect([k.record.isMeasured(), k.record.unannounced(), k.announced()]).toEqual([
			false,
			true,
			0
		]);
		expect(tags()).toEqual([]);
	});

	it('a view asked its first question between a write and its announcement', () => {
		const doc = parse(paragraphs(6));
		const record = createKeptStarts(
			() => doc,
			() => {},
			(error) => {
				throw error;
			}
		);
		const { starts } = record.read();
		record.duringWrite(() => {
			doc.children[0].raw = 'a longer first line\n';
			expect(starts.end(0)).toBe(doc.children[0].raw.length);
			expect(tags()).toEqual(['invariant:kept-starts-current']);
			return { touched: () => [{ at: 0, removed: 1, inserted: 1 }] };
		});
		expect(answers(doc, record.read().starts)).toEqual(answers(doc));
		expect(tags()).toEqual([]);
	});

	it('a block put in with no write announced, which is measured again', () => {
		const doc = parse(paragraphs(6));
		const k = kept(doc);
		doc.children.splice(2, 0, ...blocks(1, 'unannounced'));
		expect(answers(doc, k.record.read().starts)).toEqual(answers(doc));
		expect(tags()).toEqual(['invariant:kept-starts-current']);
	});
});

describe('the run a write changed, found by which blocks are the same objects', () => {
	const [A, B, C, X] = ['A', 'B', 'C', 'X'].map((name) => ({ name }));

	it.each([
		['a block put in and taken out again', [A, X, C], [A, C], [A, C], [1, 1, 0]],
		['one of two blocks that are one object', [A, A], [A], [A], [1, 1, 0]],
		['a block replaced', [A, B, C], [A, X, C], [A, B, C], [1, 1, 1]],
		[
			'a block the snapshot does not hold, written in place',
			[A, B, C],
			[A, B, C],
			[A, X, C],
			[1, 1, 1]
		],
		['blocks put in at the end', [A, B], [A, B, X, C], [A, B], [2, 0, 2]],
		['nothing', [A, B], [A, B], [A, B], [2, 0, 0]],
		[
			'a snapshot of another length, matched from either end',
			[A, B, C],
			[A, B, C],
			[A, C],
			[1, 1, 1]
		]
	])('%s', (_name, before, after, shared, [at, removed, inserted]) => {
		expect(changedRun(before, after, shared)).toEqual({ at, removed, inserted });
	});
});
