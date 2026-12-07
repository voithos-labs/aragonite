// @vitest-environment jsdom
// Miss-analysis: a rebuild in a giant nested list read every item to compare it, a third of a paste's
// cost; the windowing lane's A/B carried a list Enter, where another reader already paid, and no paste.
import { afterEach, describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import { parse } from '../../core/parser';
import type { CstNode } from '../../core/nodes';
import type { NodeView } from '../../core/node-views';
import type { HeightOracle } from '../../windowing/height-estimator';
import { keepsId } from '../../block-id';
import { mountListWindowing } from '../harness/list-windowing.svelte';
import { freshOrFixedSeed } from '../invariants/arbitraries/index';
import { drainDevWarns, takeDevWarns } from '../support/warn-gate';
import { disablePerfInstruments, enablePerfInstruments } from '../../perf/instruments';

const ITEMS = 200;

// The rows that count reads run as the perf gate does, with the dev checks that read every child off.
afterEach(() => disablePerfInstruments());

const itemLine = (k: number, text = `item ${k}`) => `- ${text}\n`;
const listSource = (lines: string[]) => lines.join('');
const listOf = (source: string): CstNode => parse(source).children[0];

/** The children a rebuild reads through the tree, counted the way a `$state` list pays for them. */
function counted(children: () => readonly NodeView[]) {
	let reads = 0;
	const view = () =>
		new Proxy(children() as NodeView[], {
			get(target, key, receiver) {
				if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
				return Reflect.get(target, key, receiver);
			}
		});
	return { view, reads: () => reads, reset: () => void (reads = 0) };
}

/** Heights measured for the first ids, and an estimate that differs for any other bytes. */
function bytesOracle(ids: string[]): HeightOracle {
	const measured = new Map(ids.map((id, i) => [id, 5000 + i]));
	return {
		estimate: (node) => [...node.raw].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7),
		measured: (id) => measured.get(id),
		forgetMeasured: (id) => void measured.delete(id),
		recordMeasured: (id, height) => void measured.set(id, height)
	};
}

/** A container's windowing over a list node and id list both swapped by each write, as a list
 *  block's are. */
function mountContainer(first: CstNode, ids: string[], oracle: HeightOracle, compares = true) {
	let list = first;
	const reads = counted(() => list.children ?? []);
	const live = $state({ ids });
	const mounted = mountListWindowing({
		children: [],
		ids,
		oracle,
		listHeight: 100_000,
		viewportHeight: 50,
		getChildren: reads.view,
		getChildIds: () => live.ids,
		...(compares ? { getBytes: () => ({ raw: list.raw, spans: list.childSpans }) } : {})
	});
	const write = (next: CstNode, nextIds: string[]) => {
		list = next;
		reads.reset();
		live.ids = nextIds;
		flushSync();
	};
	const heights = () => live.ids.map((_, i) => mounted.windowing.targetTopOf(i)!.height);
	return { write, heights, reads: reads.reads, cleanup: mounted.cleanup };
}

describe('a container rebuild reads only the children its bytes changed', () => {
	it('reads the one item a paste rewrote, not the whole list', () => {
		enablePerfInstruments();
		const lines = Array.from({ length: ITEMS }, (_, k) => itemLine(k));
		const ids = lines.map((_, k) => `i${k}`);
		const list = mountContainer(listOf(listSource(lines)), ids, bytesOracle(ids));

		lines[6] = itemLine(6, 'item 6 one\n  two');
		list.write(listOf(listSource(lines)), [...ids]);

		expect(list.reads()).toBeLessThanOrEqual(3);
		list.cleanup();
	});
});

describe('a container whose spans went stale', () => {
	it('fails a dev build when the table keeps a child whose bytes moved', () => {
		const was = listOf('- a\n- b\n- c\n- d\n- e\n- f\n');
		const ids = ['i0', 'i1', 'i2', 'i3', 'i4', 'i5'];
		const list = mountContainer(was, ids, bytesOracle(ids));
		// `b`'s line became a second line of `a`, and `a`'s span still ends where its old bytes did.
		const stale = was.childSpans!.filter((_, k) => k !== 2 && k !== 3);
		const now = { ...listOf('- a\n  x\n- c\n- d\n- e\n- f\n'), childSpans: stale } as CstNode;
		drainDevWarns();
		list.write(now, ['i0', ...ids.slice(2)]);

		expect(takeDevWarns().map((w) => w.tag)).toEqual(['invariant:kept-children-current']);
		list.cleanup();
	});
});

// ── Against the full walk ───────────────────────────────────────────────────

const SEED = 20261207;

function random(seed: number) {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return { below: (n: number) => Math.floor(next() * n) };
}

type Edit = (lines: string[], pick: (n: number) => number, fresh: () => string) => string;

/** One gesture's change to the list's item lines, each a shape a real write makes. */
const EDITS: Record<string, Edit> = {
	insert: (lines, pick, fresh) => (lines.splice(pick(lines.length + 1), 0, fresh()), 'insert'),
	remove: (lines, pick) => (lines.length > 2 && lines.splice(pick(lines.length), 1), 'remove'),
	'paste blocks': (lines, pick, fresh) => {
		const at = pick(lines.length);
		lines[at] = lines[at].replace(/\n$/, ' pasted\n');
		lines.splice(at + 1, 0, fresh(), `${fresh().trimEnd()}\n  - nested\n`);
		return 'paste blocks';
	},
	split: (lines, pick, fresh) => (lines.splice(pick(lines.length) + 1, 0, fresh()), 'split'),
	join: (lines, pick) => {
		if (lines.length < 3) return 'join';
		const at = pick(lines.length - 1);
		lines.splice(at, 2, `${lines[at].trimEnd()} ${lines[at + 1].slice(2)}`);
		return 'join';
	},
	'rewrite, same length': (lines, pick) => {
		const at = pick(lines.length);
		lines[at] = lines[at].replace(/[a-z]/g, (c) => (c === 'z' ? 'a' : 'z'));
		return 'rewrite';
	}
};

/** Ids the way the editor keeps them: the equal ends keep theirs, the changed run by `keepsId`. */
function keptIds(was: CstNode, now: CstNode, ids: string[], fresh: () => string): string[] {
	const before = was.children!.map((c) => c.raw);
	const after = now.children!.map((c) => c.raw);
	let head = 0;
	while (head < before.length && head < after.length && before[head] === after[head]) head++;
	let tail = 0;
	while (
		tail < before.length - head &&
		tail < after.length - head &&
		before[before.length - 1 - tail] === after[after.length - 1 - tail]
	)
		tail++;
	const changed = before.length - head - tail;
	const made = after.length - head - tail;
	const run = Array.from({ length: made }, (_, i) =>
		keepsId(changed, made, i) && i < changed ? ids[head + i] : fresh()
	);
	return [...ids.slice(0, head), ...run, ...ids.slice(ids.length - tail)];
}

describe('a container rebuild keeps what the full walk keeps', () => {
	it(`picks every child's height alike over ${SEED}'s writes`, () => {
		enablePerfInstruments();
		const rng = random(freshOrFixedSeed(SEED));
		let made = 0;
		const freshId = () => `n${made++}`;
		const freshLine = () => itemLine(1000 + made++, `new ${made} ${'w'.repeat(rng.below(8))}`);
		let lines = Array.from({ length: 60 }, (_, k) => itemLine(k, `item ${k}${' x'.repeat(k % 5)}`));
		let ids = lines.map((_, k) => `i${k}`);
		let list = listOf(listSource(lines));
		const byBytes = mountContainer(list, ids, bytesOracle(ids));
		const byWalk = mountContainer(list, ids, bytesOracle(ids), false);
		const history: { lines: string[]; ids: string[]; list: CstNode }[] = [];
		const kinds = Object.keys(EDITS);
		let bytesReads = 0;
		let walkReads = 0;

		for (let step = 0; step < 120; step++) {
			let label: string;
			if (history.length > 0 && rng.below(6) === 0) {
				({ lines, ids, list } = history.pop()!);
				label = 'undo';
			} else {
				history.push({ lines, ids, list });
				const next = [...lines];
				label = EDITS[kinds[rng.below(kinds.length)]](next, rng.below, freshLine);
				const nextList = listOf(listSource(next));
				ids = keptIds(list, nextList, ids, freshId);
				lines = next;
				list = nextList;
			}
			byBytes.write(list, ids);
			byWalk.write(list, ids);
			bytesReads += byBytes.reads();
			walkReads += byWalk.reads();
			expect(byBytes.heights(), `step ${step}: ${label}`).toEqual(byWalk.heights());
		}
		// Alike because the byte path kept children, not because both read every one.
		expect(bytesReads).toBeLessThan(walkReads / 4);
		byBytes.cleanup();
		byWalk.cleanup();
	});
});
