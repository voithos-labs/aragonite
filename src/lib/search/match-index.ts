/**
 * The find bar's matches, kept per top-level block while the bar is open. Each write says which
 * top-level blocks it replaced, so a keystroke reads those blocks again and no others, and a new
 * query is matched over the text kept here, with no walk of the tree. A case-insensitive query
 * keeps each text lowercased beside it, and each block's matches sit in one packed array.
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
	/** Matches the kept text for a literal query; where it extends the last one, only the blocks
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
	let slots: Slot[] = [];
	let built = false;
	// The literal query the slots hold matches for; null while they hold a regex scan's, or none.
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

	const tops = (): readonly NodeView[] => untrack(() => deps.getDoc().children);

	function readAll(): void {
		const blocks = tops();
		slots = blocks.map((node, i) => withHits(read(node, i)));
		pending = [];
		built = true;
		stamp++;
	}

	function withHits(slot: Slot): Slot {
		if (literal) slot.hits = literalMatches(literal.query, literal.options)(slot);
		return slot;
	}

	/** Called after any change to the matches; true for the callers to pass on. */
	function moved(): true {
		firsts = null;
		flat = null;
		total = 0;
		for (const slot of slots) total += countOf(slot.hits);
		check();
		return true;
	}

	function settle(): boolean {
		if (!built) {
			readAll();
			return moved();
		}
		if (pending.length === 0) return false;
		const writes = pending;
		pending = [];
		const blocks = tops();
		const past =
			!writes.includes(null) &&
			slotsPastRuns(slots, writes as (readonly TopLevelChange[])[], EMPTY_SLOT);
		if (!past || past.slots.length !== blocks.length || blocks.length === 0) {
			readAll();
			return moved();
		}
		stamp++;
		let any = past.slots !== slots && total > 0;
		slots = past.slots as Slot[];
		// A write may rewrite the last block with no run, as the editor's own record allows for.
		for (const i of new Set([...past.asks, blocks.length - 1])) {
			const was = slots[i];
			const now = read(blocks[i], i);
			if (was !== EMPTY_SLOT && sameText(was, now)) continue;
			slots[i] = withHits(now);
			if (was.hits !== NO_HITS || slots[i].hits !== NO_HITS) any = true;
		}
		return any ? moved() : false;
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
		for (let i = 0; i < slots.length; i++) firsts[i + 1] = firsts[i] + countOf(slots[i].hits);
		return firsts;
	}

	function matchIn(i: number, k: number): Match {
		const { leaves, hits } = slots[i];
		const at = k * hits.stride;
		const leaf = leaves[hits.stride === 3 ? hits.at[at + 2] : 0];
		const match: Match = { path: [i, ...leaf.rel], start: hits.at[at], end: hits.at[at + 1] };
		const groups = hits.groups?.[k];
		if (groups) match.groups = groups;
		return match;
	}

	function all(): Match[] {
		if (flat) return flat;
		const out: Match[] = [];
		slots.forEach((slot, i) => {
			for (let k = 0; k < countOf(slot.hits); k++) out.push(matchIn(i, k));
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
			const match = literalMatches(query, options);
			for (const slot of slots) if (!narrows || slot.hits !== NO_HITS) slot.hits = match(slot);
			return moved();
		},
		clear() {
			literal = null;
			for (const slot of slots) slot.hits = NO_HITS;
			moved();
		},
		texts() {
			if (!built) readAll();
			return { texts: slots.flatMap((slot) => slot.leaves.map((leaf) => leaf.raw)), stamp };
		},
		adopt(at, perText) {
			if (at !== stamp) return false;
			let n = 0;
			for (const slot of slots) {
				builder.reset(slot.leaves.length);
				slot.leaves.forEach((_, leaf) => {
					for (const r of perText[n++] ?? []) builder.push(leaf, r.start, r.end, r.groups);
				});
				slot.hits = builder.done();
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
			return matchIn(lo, index - f[lo]);
		},
		matchesOf(path) {
			const i = path[0];
			const slot = slots[i];
			if (!slot || slot.hits === NO_HITS) return [];
			const leaf = slot.leaves.findIndex((l) => sameRel(l.rel, path));
			const { at, stride } = slot.hits;
			const first = firstIndices()[i];
			const out: { match: Match; index: number }[] = [];
			for (let k = 0; k < at.length / stride; k++) {
				if (leaf >= 0 && (stride === 2 || at[k * 3 + 2] === leaf)) {
					out.push({ match: matchIn(i, k), index: first + k });
				}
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

/* ---- The kept blocks ---- */

interface Leaf {
	/** The path below the top-level block; empty for the block itself. */
	rel: number[];
	raw: string;
	/** `raw` lowercased, once a case-insensitive query asks; null where that changes its length. */
	folded: string | null | undefined;
}

/** One block's matches in document order, packed: start and end, then the leaf's index too where
 *  the block has several leaves. */
interface Hits {
	// Small integers, which an engine keeps unboxed and allocates far faster than a typed array.
	at: readonly number[];
	stride: 2 | 3;
	groups: (string[] | undefined)[] | null;
}

interface Slot {
	leaves: Leaf[];
	hits: Hits;
}

const NO_HITS: Hits = { at: [], stride: 2, groups: null };
const EMPTY_SLOT: Slot = { leaves: [], hits: NO_HITS };
// Shared by every top-level leaf, the block itself, which most blocks are.
const AT_THE_BLOCK: number[] = [];

/** Writes kept unread before they count as one that can't say what it changed. */
const UNREAD_WRITES = 64;

/** The kept matches are checked against a fresh scan only up to this many blocks (G1.284). */
const CHECKED_UP_TO = 2000;

const countOf = (hits: Hits): number => hits.at.length / hits.stride;

function read(node: NodeView, i: number): Slot {
	const leaves = untrack(() => leavesOf(node, [i])).map(({ path, raw }): Leaf => ({
		rel: path.length === 1 ? AT_THE_BLOCK : path.slice(1),
		raw,
		folded: undefined
	}));
	return { leaves, hits: NO_HITS };
}

/** One block's matches as they are found, then packed; one serves every block of a pass. */
class HitList {
	private nums: number[] = [];
	private groups: (string[] | undefined)[] | null = null;
	private stride: 2 | 3 = 2;

	reset(leafCount: number): void {
		// Most blocks match nothing; an array's length is written only when it holds something.
		if (this.nums.length) this.nums.length = 0;
		this.groups = null;
		this.stride = leafCount > 1 ? 3 : 2;
	}

	push(leaf: number, start: number, end: number, groups?: string[]): void {
		const n = this.nums.length / this.stride;
		if (groups) (this.groups ??= new Array(n).fill(undefined)).push(groups);
		else this.groups?.push(undefined);
		if (this.stride === 3) this.nums.push(start, end, leaf);
		else this.nums.push(start, end);
	}

	done(): Hits {
		const { nums, stride, groups } = this;
		return nums.length === 0 ? NO_HITS : { at: nums.slice(), stride, groups };
	}
}

const builder = new HitList();
// Reused across leaves, so a leaf with no match allocates nothing.
const pairs: number[] = [];

/** Matches a block's kept leaves for a literal query, compiled once for every block of a pass. */
function literalMatches(query: string, options: MatcherOptions): (slot: Slot) => Hits {
	const match = literalMatcher(query, options);
	const { caseSensitive } = options;
	return (slot) => {
		if (query === '') return NO_HITS;
		builder.reset(slot.leaves.length);
		for (let i = 0; i < slot.leaves.length; i++) {
			const leaf = slot.leaves[i];
			if (!caseSensitive && leaf.folded === undefined) leaf.folded = foldCase(leaf.raw);
			if (pairs.length) pairs.length = 0;
			match(leaf.raw, caseSensitive ? leaf.raw : (leaf.folded ?? null), pairs);
			for (let k = 0; k < pairs.length; k += 2) builder.push(i, pairs[k], pairs[k + 1]);
		}
		return builder.done();
	};
}

/** Whether every match of `query` lies in a block `last` matched: it extends `last` as typed,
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

function sameText(a: Slot, b: Slot): boolean {
	return (
		a.leaves.length === b.leaves.length &&
		a.leaves.every(
			(leaf, i) => leaf.raw === b.leaves[i].raw && sameRel(leaf.rel, [0, ...b.leaves[i].rel])
		)
	);
}

/** Whether `rel` is `path` below its top-level block. */
function sameRel(rel: readonly number[], path: readonly number[]): boolean {
	if (rel.length !== path.length - 1) return false;
	for (let i = 0; i < rel.length; i++) if (rel[i] !== path[i + 1]) return false;
	return true;
}
