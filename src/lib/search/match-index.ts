/**
 * The find bar's matches, kept per top-level block while the bar is open. Each write says which
 * top-level blocks it replaced, so a keystroke reads those blocks again and no others, and a new
 * query is matched over the text kept here, with no walk of the tree. A case-insensitive query
 * keeps each text lowercased beside it.
 *
 * Nothing here is a signal: the search state tells readers once it is safe to, since a read
 * during a render may move the index but may not write one.
 */

import { untrack } from 'svelte';
import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import type { DocumentView, NodeView } from '../core/node-views';
import type { TopLevelChange } from '../tree-operations/top-level-starts';
import { slotsPastRuns } from '../tree-operations/top-level-slots';
import { checkSearchIndex } from '../invariants/search-index';
import {
	compileMatcher,
	foldCase,
	literalMatcher,
	type MatcherOptions,
	type RawRange
} from './matcher';
import { leavesOf, scanDocument, type Match } from './document-scan';

export interface MatchIndex {
	/** Moves the kept blocks past every write heard since the last call and matches the blocks
	 *  a write put in; true when any match moved. */
	settle(): boolean;
	/** Matches the kept text for a literal query; where it extends the last one, only the leaves
	 *  that one matched. True when any match moved. */
	matchLiteral(query: string, options: MatcherOptions): boolean;
	/** Drops every match, as a regex scan starts. */
	clear(): void;
	/** Every kept text in document order, for a scan run elsewhere (the regex worker), and the
	 *  stamp `adopt` checks its ranges against. */
	texts(): { texts: string[]; stamp: number };
	/** Takes ranges per text, in `texts()` order, as the matches; false, taking nothing, where a
	 *  write has moved the blocks since. */
	adopt(stamp: number, perText: readonly RawRange[][]): boolean;
	count(): number;
	matchAt(index: number): Match | null;
	/** The matches of the leaf at `path`, each with its flat index. */
	matchesOf(path: readonly number[]): { match: Match; index: number }[];
	/** Every match, built once per change. */
	all(): Match[];
	/** Lets go of the writes and the kept text. */
	dispose(): void;
}

/** What the index hears of each write the editor makes: the runs of top-level blocks it changed,
 *  or null where it can't say. */
export interface RunFollower {
	heard(write: { readonly runs: readonly TopLevelChange[] | null }): void;
	readsBefore(): boolean;
}

/** `follow` hears every write the editor makes to the tree `getDoc` reads. */
export function createMatchIndex(deps: {
	getDoc: () => DocumentView;
	follow: (follower: RunFollower) => () => void;
}): MatchIndex {
	// One list of searchable leaves per top-level block.
	let slots: Leaf[][] = [];
	let built = false;
	// The literal query the leaves hold matches for; null while they hold a regex scan's, or none.
	let literal: { query: string; options: MatcherOptions } | null = null;
	let pending: (readonly TopLevelChange[] | null)[] = [];
	// Bumped whenever the kept text moves, so a regex scan of older text is refused.
	let stamp = 0;
	let total = 0;
	let firsts: Int32Array | null = null;
	let flat: Match[] | null = null;
	const unfollow = deps.follow({
		heard({ runs }) {
			// A query set with the bar closed hears writes nothing reads; past a bound they are one
			// write that can't say, which the next read answers by reading every block.
			if (pending.length >= UNREAD_WRITES) pending = [null];
			else pending.push(runs);
		},
		// A structural write names its runs only while the editor's record is measured.
		readsBefore: () => true
	});

	function read(node: NodeView, i: number): Leaf[] {
		const leaves = untrack(() => leavesOf(node, [i])).map(({ path, raw }): Leaf => ({
			rel: path.length === 1 ? AT_THE_BLOCK : path.slice(1),
			raw,
			folded: undefined,
			hits: NO_HITS,
			groups: undefined
		}));
		if (literal) leaves.forEach(literalHits(literal.query, literal.options));
		return leaves;
	}

	function readAll(): true {
		slots = untrack(() => deps.getDoc().children).map(read);
		pending = [];
		built = true;
		stamp++;
		return moved();
	}

	/** Called after any change to the matches; true for the callers to pass on. */
	function moved(): true {
		firsts = null;
		flat = null;
		total = 0;
		for (const slot of slots) total += countOf(slot);
		check();
		return true;
	}

	function settle(): boolean {
		if (!built) return readAll();
		if (pending.length === 0) return false;
		const writes = pending;
		pending = [];
		const blocks = untrack(() => deps.getDoc().children);
		const past =
			!writes.includes(null) &&
			slotsPastRuns(slots, writes as (readonly TopLevelChange[])[], EMPTY_SLOT);
		if (!past || past.slots.length !== blocks.length || blocks.length === 0) return readAll();
		stamp++;
		let any = past.slots !== slots && total > 0;
		slots = past.slots;
		// A write may rewrite the last block with no run, as the editor's own record allows for.
		for (const i of new Set([...past.asks, blocks.length - 1])) {
			const was = slots[i];
			const now = read(blocks[i], i);
			if (was !== EMPTY_SLOT && sameText(was, now)) continue;
			slots[i] = now;
			if (countOf(was) || countOf(now)) any = true;
		}
		return any && moved();
	}

	function check(): void {
		if (!devChecksOn || !literal || slots.length > CHECKED_UP_TO) return;
		const { query, options } = literal;
		assertInvariant('search-index-current', () => {
			const compiled = compileMatcher(query, options);
			if (!compiled.ok) return null;
			return checkSearchIndex(all(), scanDocument(untrack(deps.getDoc), compiled.matcher));
		});
	}

	/** Each block's first flat index, and the count past the last block. */
	function firstIndices(): Int32Array {
		if (firsts) return firsts;
		firsts = new Int32Array(slots.length + 1);
		for (let i = 0; i < slots.length; i++) firsts[i + 1] = firsts[i] + countOf(slots[i]);
		return firsts;
	}

	function all(): Match[] {
		if (flat) return flat;
		const out: Match[] = [];
		slots.forEach((slot, i) => {
			for (const leaf of slot) {
				for (let k = 0; k < leaf.hits.length; k += 2) out.push(matchOf(i, leaf, k));
			}
		});
		return (flat = out);
	}

	return {
		settle,
		matchLiteral(query, asked) {
			if (!built) readAll();
			// A plain copy: the caller's options may be a reactive proxy, slow to read once a leaf.
			const { caseSensitive, wholeWord, regex } = asked;
			const options = { caseSensitive, wholeWord, regex };
			const narrows = literal !== null && extendsQuery(literal, query, options);
			literal = { query, options };
			const match = literalHits(query, options);
			for (const slot of slots) {
				for (const leaf of slot) if (!narrows || leaf.hits !== NO_HITS) match(leaf);
			}
			return moved();
		},
		clear() {
			literal = null;
			for (const slot of slots) for (const leaf of slot) leaf.hits = NO_HITS;
			moved();
		},
		texts() {
			if (!built) readAll();
			return { texts: slots.flatMap((slot) => slot.map((leaf) => leaf.raw)), stamp };
		},
		adopt(at, perText) {
			if (at !== stamp) return false;
			let n = 0;
			for (const slot of slots) {
				for (const leaf of slot) {
					const ranges = perText[n++] ?? [];
					leaf.hits = ranges.length ? ranges.flatMap((r) => [r.start, r.end]) : NO_HITS;
					leaf.groups = ranges.some((r) => r.groups) ? ranges.map((r) => r.groups) : undefined;
				}
			}
			return moved();
		},
		count: () => total,
		matchAt(index) {
			if (index < 0 || index >= total) return null;
			const f = firstIndices();
			// The last block whose first index is at or before `index`.
			let lo = 0;
			let hi = slots.length - 1;
			while (lo < hi) {
				const mid = (lo + hi + 1) >> 1;
				if (f[mid] <= index) lo = mid;
				else hi = mid - 1;
			}
			let k = 2 * (index - f[lo]);
			for (const leaf of slots[lo]) {
				if (k < leaf.hits.length) return matchOf(lo, leaf, k);
				k -= leaf.hits.length;
			}
			return null;
		},
		matchesOf(path) {
			const i = path[0];
			const slot = slots[i] ?? [];
			const rel = path.slice(1);
			const at = slot.findIndex((leaf) => same(leaf.rel, rel));
			if (!slot[at]?.hits.length) return [];
			let first = firstIndices()[i];
			for (let l = 0; l < at; l++) first += slot[l].hits.length / 2;
			const { hits } = slot[at];
			const out: { match: Match; index: number }[] = [];
			for (let k = 0; k < hits.length; k += 2) {
				out.push({ match: matchOf(i, slot[at], k), index: first + k / 2 });
			}
			return out;
		},
		all,
		dispose() {
			unfollow();
			slots = [];
			pending = [];
			flat = null;
			firsts = null;
			built = false;
		}
	};
}

/* ---- The kept leaves ---- */

interface Leaf {
	/** The path below the top-level block; empty for the block itself. */
	rel: readonly number[];
	raw: string;
	/** `raw` lowercased, once a case-insensitive query asks; null where that changes its length. */
	folded: string | null | undefined;
	/** Each match's start and end in `raw`, in order. */
	hits: readonly number[];
	/** Each match's regex groups, where any has some. */
	groups: (string[] | undefined)[] | undefined;
}

const NO_HITS: readonly number[] = [];
const EMPTY_SLOT: Leaf[] = [];
// Shared by every top-level leaf, the block itself, which most blocks are.
const AT_THE_BLOCK: readonly number[] = [];

/** Writes kept unread before they count as one that can't say what it changed. */
const UNREAD_WRITES = 64;

/** The kept matches are checked against a fresh scan only up to this many blocks (G1.284). */
const CHECKED_UP_TO = 2000;

function countOf(slot: readonly Leaf[]): number {
	let n = 0;
	for (const leaf of slot) n += leaf.hits.length;
	return n / 2;
}

/** The match whose start sits at `hits[k]` of `leaf`, in top-level block `i`. */
function matchOf(i: number, leaf: Leaf, k: number): Match {
	const match: Match = { path: [i, ...leaf.rel], start: leaf.hits[k], end: leaf.hits[k + 1] };
	const groups = leaf.groups?.[k / 2];
	if (groups) match.groups = groups;
	return match;
}

// Reused across leaves, so a leaf with no match allocates nothing.
const pairs: number[] = [];

/** Matches one kept leaf for a literal query, compiled once for every leaf of a pass. */
function literalHits(query: string, options: MatcherOptions): (leaf: Leaf) => void {
	const match = literalMatcher(query, options);
	const { caseSensitive } = options;
	return (leaf) => {
		// An empty query matches nothing, so opening the bar lowercases no text.
		if (!caseSensitive && query && leaf.folded === undefined) leaf.folded = foldCase(leaf.raw);
		if (pairs.length) pairs.length = 0;
		match(leaf.raw, caseSensitive ? leaf.raw : (leaf.folded ?? null), pairs);
		leaf.hits = pairs.length ? pairs.slice() : NO_HITS;
		leaf.groups = undefined;
	};
}

/** Whether every match of `query` lies in a leaf `last` matched: it extends `last` as typed,
 *  under the same options, neither whole-word (a word's prefix is no whole word) nor regex. */
function extendsQuery(
	last: { query: string; options: MatcherOptions },
	query: string,
	options: MatcherOptions
): boolean {
	const was = last.options;
	if (last.query === '' || was.regex || was.wholeWord || options.regex || options.wholeWord) {
		return false;
	}
	if (was.caseSensitive !== options.caseSensitive) return false;
	// The query as typed, for a leaf whose lowercase changes length and is matched as typed; then
	// lowercased, since lowercasing reads context (a final sigma).
	if (!query.startsWith(last.query)) return false;
	return options.caseSensitive || query.toLowerCase().startsWith(last.query.toLowerCase());
}

function sameText(a: readonly Leaf[], b: readonly Leaf[]): boolean {
	return (
		a.length === b.length && a.every((leaf, i) => leaf.raw === b[i].raw && same(leaf.rel, b[i].rel))
	);
}

function same(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((step, i) => step === b[i]);
}
