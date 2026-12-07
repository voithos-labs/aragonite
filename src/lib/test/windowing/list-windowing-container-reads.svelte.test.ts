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
	return {
		write,
		heights,
		reads: reads.reads,
		windowing: mounted.windowing,
		cleanup: mounted.cleanup
	};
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

	// Miss-analysis: no row measured a child, so a table that walked again after any measure passed.
	it('reads only the children measured since the last build beside the rewritten one', () => {
		enablePerfInstruments();
		const lines = Array.from({ length: ITEMS }, (_, k) => itemLine(k));
		const ids = lines.map((_, k) => `i${k}`);
		const list = mountContainer(listOf(listSource(lines)), ids, bytesOracle(ids));
		const measured = [3, 4, 5, 6, 7];
		for (const k of measured)
			list.windowing.registerChild(ids[k], { index: k, readHeight: () => 40 });
		for (const k of measured) list.windowing.measureChildNow(ids[k]);

		lines[6] = itemLine(6, 'item 6 typed');
		list.write(listOf(listSource(lines)), [...ids]);

		expect(list.reads()).toBeLessThanOrEqual(measured.length + 3);
		list.cleanup();
	});

	// Miss-analysis: every row wrote a fresh list, so none saw a write move the spans the table
	// had read where they stand, as a typed letter in a container it already owns does.
	it('reads few after a write moved its spans where they stand', () => {
		enablePerfInstruments();
		const lines = Array.from({ length: ITEMS }, (_, k) => itemLine(k));
		const ids = lines.map((_, k) => `i${k}`);
		const first = listOf(listSource(lines));
		const list = mountContainer(first, ids, bytesOracle(ids));

		lines[6] = itemLine(6, 'item 6 typed');
		const typed = listOf(listSource(lines));
		first.childSpans!.set(typed.childSpans!);
		Object.assign(first, { raw: typed.raw, children: typed.children });
		lines.splice(7, 0, itemLine(7, 'entered'));
		list.write(listOf(listSource(lines)), [...ids.slice(0, 7), 'new', ...ids.slice(7)]);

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

	// Miss-analysis: no row edited a mounted child where it stands with no height to read, as a
	// headless editor's typing does, so a footnote's Enter kept the node that edit had moved.
	it('reads again a child an edit wrote where it stands, whatever height it measured', () => {
		const source = '- a\n- b\n- c\n- d\n- e\n- f\n';
		const ids = ['i0', 'i1', 'i2', 'i3', 'i4', 'i5'];
		const heights = (compares: boolean) => {
			const was = listOf(source);
			const list = mountContainer(was, ids, bytesOracle(ids), compares);
			list.windowing.registerChild('i1', { index: 1, readHeight: () => 0 });
			// Typed into with no rebuild, as a letter in a container the editor already owns is.
			const typed = listOf('- a\n- b \n- c\n- d\n- e\n- f\n');
			Object.assign(was.children![1], { raw: typed.children![1].raw });
			Object.assign(was, { raw: typed.raw, childSpans: typed.childSpans });
			list.windowing.measureChildNow('i1');
			list.write(listOf(source), [...ids]);
			const out = list.heights();
			list.cleanup();
			return out;
		};
		drainDevWarns();
		const walked = heights(false);

		expect(heights(true)).toEqual(walked);
		expect(takeDevWarns()).toEqual([]);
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

/** A container whose children each hold one text, as its parse and the child list it windows. */
interface Shape {
	source: (texts: readonly string[]) => string;
	container: (source: string) => CstNode;
}

const top = (source: string) => parse(source).children[0];
const inItem = (source: string) => parse(source).children[0].children![0].children![1];
/** A text's later lines under the prefix its container writes on each line after the first. */
const under = (text: string, prefix: string, ending = '\n') =>
	text.split('\n').join(ending + prefix);

/** Every container kind a table finds children in by bytes: joined items, line-prefixed quotes,
 *  rows with a delimiter line between, each nested and with the endings and indents users write. */
const SHAPES: Record<string, Shape> = {
	bullets: { source: (t) => t.map((x) => `- ${under(x, '  ')}\n`).join(''), container: top },
	numbered: {
		source: (t) =>
			t.map((x, i) => `${i + 1}. ${under(x, ' '.repeat(`${i + 1}. `.length))}\n`).join(''),
		container: top
	},
	'CRLF bullets': {
		source: (t) => t.map((x) => `- ${under(x, '  ', '\r\n')}\r\n`).join(''),
		container: top
	},
	'tab-indented bullets': {
		source: (t) => t.map((x) => `-\t${under(x, '\t')}\n`).join(''),
		container: top
	},
	quote: { source: (t) => t.map((x) => `> ${under(x, '> ')}\n>\n`).join(''), container: top },
	'quote in an item': {
		source: (t) => '- top\n\n' + t.map((x) => `  > ${under(x, '  > ')}\n  >\n`).join(''),
		container: inItem
	},
	'list in an item': {
		source: (t) => '- top\n' + t.map((x) => `  - ${under(x, '    ')}\n`).join(''),
		container: inItem
	},
	table: {
		source: (t) =>
			'| h | i |\n| --- | --- |\n' + t.map((x) => `| ${x.split('\n')[0]} | c |\n`).join(''),
		container: top
	}
};

type Edit = (texts: string[], pick: (n: number) => number, fresh: () => string) => string;

/** One gesture's change to the children's texts, each a shape a real write makes. */
const EDITS: Record<string, Edit> = {
	insert: (texts, pick, fresh) => (texts.splice(pick(texts.length + 1), 0, fresh()), 'insert'),
	remove: (texts, pick) => (texts.length > 2 && texts.splice(pick(texts.length), 1), 'remove'),
	'paste blocks': (texts, pick, fresh) => {
		const at = pick(texts.length);
		texts[at] += ' pasted';
		texts.splice(at + 1, 0, fresh(), `${fresh()}\n- nested`);
		return 'paste blocks';
	},
	join: (texts, pick) => {
		if (texts.length < 3) return 'join';
		const at = pick(texts.length - 1);
		texts.splice(at, 2, `${texts[at]} ${texts[at + 1]}`);
		return 'join';
	},
	'rewrite, same length': (texts, pick) => {
		const at = pick(texts.length);
		texts[at] = texts[at].replace(/[a-z]/g, (c) => (c === 'z' ? 'a' : 'z'));
		return 'rewrite';
	},
	'a second line': (texts, pick) => {
		const at = pick(texts.length);
		texts[at] = texts[at].replace(' ', '\n');
		return 'a second line';
	},
	'a code block': (texts, pick) => {
		const at = pick(texts.length);
		texts[at] += '\n\n    code';
		return 'a code block';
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

describe.each(Object.entries(SHAPES))(
	'a %s rebuild keeps what the full walk keeps',
	(name, shape) => {
		it(`picks every child's height alike over ${SEED}'s writes`, () => {
			enablePerfInstruments();
			const rng = random(freshOrFixedSeed(SEED));
			let made = 0;
			const freshId = () => `n${made++}`;
			const freshText = () => `new ${made++} ${'w'.repeat(rng.below(8))}`;
			let texts = Array.from({ length: 60 }, (_, k) => `item ${k}${' x'.repeat(k % 5)}`);
			let list = shape.container(shape.source(texts));
			let ids = list.children!.map((_, k) => `i${k}`);
			const byBytes = mountContainer(list, ids, bytesOracle(ids));
			const byWalk = mountContainer(list, ids, bytesOracle(ids), false);
			const history: { texts: string[]; ids: string[]; list: CstNode }[] = [];
			const kinds = Object.keys(EDITS);
			let bytesReads = 0;
			let walkReads = 0;

			for (let step = 0; step < 120; step++) {
				let label: string;
				if (history.length > 0 && rng.below(6) === 0) {
					({ texts, ids, list } = history.pop()!);
					label = 'undo';
				} else {
					history.push({ texts, ids, list });
					const next = [...texts];
					label = EDITS[kinds[rng.below(kinds.length)]](next, rng.below, freshText);
					const nextList = shape.container(shape.source(next));
					ids = keptIds(list, nextList, ids, freshId);
					texts = next;
					list = nextList;
				}
				byBytes.write(list, ids);
				byWalk.write(list, ids);
				bytesReads += byBytes.reads();
				walkReads += byWalk.reads();
				expect(byBytes.heights(), `step ${step}: ${label}`).toEqual(byWalk.heights());
			}
			// Alike because the byte path kept children, not because both read every one.
			// A numbered list renumbers every item below an insert, which the byte path must read again.
			expect(bytesReads).toBeLessThan(walkReads / (name === 'numbered' ? 2 : 4));
			byBytes.cleanup();
			byWalk.cleanup();
		});
	}
);
