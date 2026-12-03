// The find bar's kept matches follow each write by its runs: a write reads again only the blocks it
// put in (and the last block), and what is kept always equals a fresh scan of the document.
// Miss-analysis: the find bar rescanned the whole document on every change, and no test counted
// what one keystroke read, so a full walk per letter at 10 MB passed every suite.
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { parse } from '#lib/core/parser.js';
import type { Document } from '#lib/core/nodes.js';
import type { RunFollower } from '#lib/search/match-index.js';
import type { TopLevelChange } from '#lib/tree-operations/top-level-starts.js';
import { createMatchIndex } from '#lib/search/match-index.js';
import { compileMatcher, type MatcherOptions } from '#lib/search/matcher.js';
import { scanDocument } from '#lib/search/document-scan.js';
import { freshOrFixedSeed } from '#lib/test/invariants/arbitraries/index.js';

const PLAIN: MatcherOptions = { caseSensitive: false, wholeWord: false, regex: false };

/** A document of top-level blocks, written block by block, with the writes the index follows; it
 *  counts each top-level block the index reads. */
function document(source: string) {
	let doc: Document = parse(source);
	const followers: RunFollower[] = [];
	let reads = 0;
	const counted = (): Document => ({
		...doc,
		children: new Proxy(doc.children, {
			get(target, key, receiver) {
				if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
				return Reflect.get(target, key, receiver);
			}
		})
	});
	return {
		followers,
		getDoc: counted,
		reads: () => reads,
		resetReads: () => void (reads = 0),
		follow(follower: RunFollower) {
			followers.push(follower);
			return () => void followers.splice(followers.indexOf(follower), 1);
		},
		/** Puts `texts` (each one block) over `removed` blocks at `at`, announced as one run, or as a
		 *  write that can't say when `named` is false. */
		write(at: number, removed: number, texts: string[], named = true) {
			const made = texts.map((text) => parse(`${text}\n`).children[0]);
			const children = [...doc.children];
			children.splice(at, removed, ...made);
			doc = { ...doc, children };
			const runs: TopLevelChange[] | null = named ? [{ at, removed, inserted: made.length }] : null;
			for (const f of followers.slice()) f.heard({ runs });
		}
	};
}

function indexOver(source: string, query: string, options = PLAIN) {
	const doc = document(source);
	const index = createMatchIndex({ getDoc: doc.getDoc, follow: (f) => doc.follow(f) });
	index.matchLiteral(query, options);
	const fresh = () => {
		const compiled = compileMatcher(query, options);
		if (!compiled.ok) throw new Error(compiled.error);
		return scanDocument(doc.getDoc(), compiled.matcher);
	};
	return { doc, index, fresh };
}

const plain = (matches: { path: number[]; start: number; end: number }[]) =>
	matches.map(({ path, start, end }) => ({ path, start, end }));

describe('the kept matches through writes', () => {
	it('a letter typed in one block reads that block and the last, not the document', () => {
		const blocks = Array.from({ length: 2001 }, (_, i) => `cat number ${i}`);
		const { doc, index, fresh } = indexOver(blocks.join('\n\n') + '\n', 'cat');
		doc.resetReads();
		doc.write(5, 1, ['cat number 5x']);
		index.settle();
		expect(doc.reads()).toBeLessThanOrEqual(4);
		expect(plain(index.all())).toEqual(plain(fresh()));
	});

	it.each([
		['a split', (d: ReturnType<typeof document>) => d.write(1, 1, ['cat one', 'cat two'])],
		['a join', (d: ReturnType<typeof document>) => d.write(1, 2, ['cat b cat c'])],
		['a block taken out', (d: ReturnType<typeof document>) => d.write(0, 1, [])],
		['blocks put in at the start', (d: ReturnType<typeof document>) => d.write(0, 0, ['cat', 'x'])],
		['a write that cannot say', (d: ReturnType<typeof document>) => d.write(2, 1, ['cat'], false)]
	])('%s leaves the kept matches equal to a fresh scan', (_label, write) => {
		const { doc, index, fresh } = indexOver('cat a\n\ncat b\n\ncat c\n\nno\n', 'cat');
		write(doc);
		index.settle();
		expect(plain(index.all())).toEqual(plain(fresh()));
		expect(index.count()).toBe(fresh().length);
	});

	it('many writes nobody reads leave the kept matches equal to a fresh scan', () => {
		// A query set with the bar closed follows writes no update reads until the bar opens.
		const blocks = Array.from({ length: 100 }, (_, i) => `b ${i}`);
		const { doc, index, fresh } = indexOver(blocks.join('\n\n') + '\n', 'cat');
		for (let i = 0; i < 100; i++) doc.write(i, 1, [`cat ${i}`]);
		index.settle();
		expect(plain(index.all())).toEqual(plain(fresh()));
	});

	it('any run of writes leaves the kept matches equal to a fresh scan', () => {
		const word = fc.constantFrom('cat', 'Cat', 'dog', 'cát', 'İcat', 'concat', '');
		const text = fc.array(word, { minLength: 1, maxLength: 4 }).map((w) => w.join(' ') || 'x');
		const write = fc.record({
			at: fc.nat(),
			removed: fc.nat({ max: 3 }),
			texts: fc.array(text, { maxLength: 3 }),
			named: fc.boolean()
		});
		fc.assert(
			fc.property(
				fc.array(text, { minLength: 1, maxLength: 6 }),
				fc.array(write, { maxLength: 6 }),
				(start, writes) => {
					const { doc, index, fresh } = indexOver(start.join('\n\n') + '\n', 'cat');
					for (const w of writes) {
						const count = doc.getDoc().children.length;
						const at = w.at % (count + 1);
						const removed = Math.min(w.removed, count - at);
						// The document keeps a block, as the editor's does.
						const texts = count - removed + w.texts.length === 0 ? ['x'] : w.texts;
						doc.write(at, removed, texts, w.named);
						index.settle();
						expect(plain(index.all())).toEqual(plain(fresh()));
					}
				}
			),
			{ numRuns: 300, seed: freshOrFixedSeed(2841) }
		);
	});
});

describe('the kept matches for a new query', () => {
	it.each([
		['the first letter after no query', '', 'c'],
		['a query typed on', 'ca', 'cat'],
		['a prefix that overlaps itself', 'aa', 'aab'],
		['a final sigma that folds differently once extended', 'ΑΣ', 'ΑΣΑ'],
		['a letter whose lowercase grows', 'i', 'İ'],
		['a shorter query', 'cat', 'ca']
	])('%s matches as a fresh scan does', (_label, before, after) => {
		// Each block holds what one row's longer or shorter query alone would find.
		const source = 'cat aaab\n\nασα\n\nας\n\nconcat İi\n\nİ alone\n\ncab\n\nno match\n';
		const { doc, index } = indexOver(source, before);
		index.matchLiteral(after, PLAIN);
		const compiled = compileMatcher(after, PLAIN);
		if (!compiled.ok) throw new Error(compiled.error);
		expect(plain(index.all())).toEqual(plain(scanDocument(doc.getDoc(), compiled.matcher)));
	});
});

describe('the kept text', () => {
	it('an empty query, as the bar opens, lowercases no text', () => {
		const blocks = Array.from({ length: 50 }, (_, i) => `Cat ${i}`);
		const doc = document(blocks.join('\n\n') + '\n');
		const index = createMatchIndex({ getDoc: doc.getDoc, follow: (f) => doc.follow(f) });
		const lower = vi.spyOn(String.prototype, 'toLowerCase');
		try {
			index.matchLiteral('', PLAIN);
			expect(lower.mock.contexts.filter((text) => String(text).startsWith('Cat'))).toEqual([]);
		} finally {
			lower.mockRestore();
		}
	});
});
