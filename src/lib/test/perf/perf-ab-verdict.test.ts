/** The perf A/B verdict over saved runs: paired rounds, unsure rows, the floor and allowances. */
import { describe, it, expect } from 'vitest';
import {
	abTable,
	judge,
	measuredNothing,
	roundsOf
} from '../../../../scripts/ci/perf-ab-verdict.mjs';
import limits from '../../../../scripts/ci/perf-ab-limits.json';
import pooledSlowRounds from './fixtures/perf-ab/pooled-slow-rounds.json';
import clean from './fixtures/perf-ab/clean.json';
import tabSlower from './fixtures/perf-ab/tab-slower.json';

interface Result {
	order: number;
	label: string;
	key: string[];
	p50Ms?: number;
	p95Ms?: number;
	change?: { blocks: number; bytes: number };
	absent?: string;
}

interface Run {
	refs: { name: string; sha?: string; error?: string }[];
	rounds: number;
	retime?: { ids: string[]; rounds: number };
	runs: { ref: string; round: number; error?: string; rows: Record<string, Result> }[];
}

const copy = (run: object): Run => structuredClone(run) as Run;

/** A run of refs `a` then `b`, each row given its round p50s on each, or the reason it can't run. */
function runOf(rows: Record<string, [a: (number | string)[], b: (number | string)[]]>): Run {
	const ids = Object.keys(rows);
	const rounds = Math.max(...ids.map((id) => rows[id][0].length));
	const result = (id: string, at: number | string | undefined): Result | undefined => {
		const row = { order: ids.indexOf(id), label: id, key: [] };
		if (at === undefined) return undefined;
		if (typeof at === 'string') return { ...row, absent: at };
		return { ...row, p50Ms: at, p95Ms: at, change: { blocks: 0, bytes: 1 } };
	};
	const runs = [];
	for (let round = 1; round <= rounds; round++) {
		for (const [side, ref] of ['a', 'b'].entries()) {
			const entries = ids.map((id) => [id, result(id, rows[id][side][round - 1])] as const);
			const kept = entries.filter((entry): entry is [string, Result] => entry[1] !== undefined);
			runs.push({ ref, round, rows: Object.fromEntries(kept) });
		}
	}
	return { refs: [{ name: 'a', sha: 'aaaa' }, { name: 'b' }], rounds, runs };
}

/** Every round of `ref` read `by` times slower, on the rows `ids` names. */
function slowed(run: Run, ref: string, by: number, ids?: string[]): Run {
	const out = copy(run);
	for (const r of out.runs) {
		if (r.ref !== ref) continue;
		for (const [id, row] of Object.entries(r.rows))
			if (row.p50Ms && (!ids || ids.includes(id))) row.p50Ms *= by;
	}
	return out;
}

const verdictOf = (judged: ReturnType<typeof judge>, id: string) =>
	judged.verdicts.find((verdict) => verdict.id === id)!;

const LIMIT = { ratio: 1.1, floorMs: 0.25, rows: {} };

describe('perf-ab verdict: the paired median, on saved runs', () => {
	it('reads the run whose pooled rounds read 1.2x slower as no row slower', () => {
		const run = copy(pooledSlowRounds);
		const [base, lane] = run.refs;
		const pooled =
			roundsOf(run, lane, 'plain-letter').median! / roundsOf(run, base, 'plain-letter').median!;
		expect(pooled).toBeGreaterThan(limits.ratio);

		const judged = judge(run, { limits });
		expect(judged.slower).toEqual([]);
		expect(verdictOf(judged, 'plain-letter').ratio).toBeLessThan(1.05);
		expect(judged.unsure).toEqual(
			expect.arrayContaining(['plain-letter', 'box-letter', 'move-paragraph', 'pause-letter-1mb'])
		);
		expect(judged.unsure).not.toContain('range-delete');
	});

	it('prints the ratio the verdict judged, not a pooled one', () => {
		const run = copy(pooledSlowRounds);
		const judged = judge(run, { limits });
		const { markdown } = abTable(run, judged);
		const line = markdown.split('\n').find((text) => text.startsWith('| plain-letter:'))!;
		expect(line).toContain(`${verdictOf(judged, 'plain-letter').ratio!.toFixed(2)}x`);
		expect(line).not.toContain(`${(2.8 / 2.3).toFixed(2)}x`);
	});

	it('passes a clean run, sure of every row', () => {
		const judged = judge(copy(clean), { limits });
		expect(judged.slower).toEqual([]);
		expect(judged.unsure).toEqual([]);
	});

	it('fails a 15% slowdown planted on the clean run, past the floor only', () => {
		const judged = judge(slowed(copy(clean), clean.refs[1].name, 1.15), { limits });
		// move-box costs 1.6 ms, so 15% of it sits under the floor.
		expect(judged.slower).toEqual(['calibrate', 'plain-letter', 'alert-letter']);
		expect(verdictOf(judged, 'move-box').state).toBe('pass');
	});

	it('fails the slower Tab of every round, sure of it', () => {
		const judged = judge(copy(tabSlower), { limits });
		expect(judged.slower).toEqual(['tab-item']);
		expect(verdictOf(judged, 'tab-item').unsure).toBeUndefined();
		expect(verdictOf(judged, 'tab-item').ratio).toBeCloseTo(1.55, 2);
	});

	it('holds the floor to the paired ms differences, not the pooled ones', () => {
		// Pooled, the medians differ by 0.2 ms, under the floor; paired, by 0.4 ms.
		const run = runOf({
			row: [
				[2, 2.2, 3],
				[2.4, 4, 2.4]
			]
		});
		const verdict = verdictOf(judge(run, { limits: LIMIT }), 'row');
		expect(verdict).toMatchObject({ state: 'slower' });
		expect(verdict.diffMs).toBeCloseTo(0.4, 5);
	});

	it('judges a row on its own limit when the file names one', () => {
		const run = runOf({
			wide: [
				[10, 10, 10],
				[13, 13, 13]
			],
			plain: [
				[10, 10, 10],
				[13, 13, 13]
			]
		});
		const judged = judge(run, { limits: { ...LIMIT, rows: { wide: { ratio: 1.5 } } } });
		expect(judged.slower).toEqual(['plain']);
	});
});

describe('perf-ab verdict: unsure rows', () => {
	it('times again only the unsure rows whose median is past halfway to their limit', () => {
		const run = runOf({
			near: [
				[10, 10, 10, 10],
				[10.6, 12, 10.6, 10.6]
			],
			far: [
				[10, 10, 10, 10],
				[10.2, 12, 10.2, 10.2]
			],
			ownLimit: [
				[10, 10, 10, 10],
				[10.6, 13, 10.6, 10.6]
			],
			faster: [
				[10, 10, 10, 10],
				[9.4, 8, 9.4, 9.4]
			],
			sure: [
				[10, 10, 10, 10],
				[15, 15, 15, 15]
			]
		});
		const limits = { ...LIMIT, rows: { ownLimit: { ratio: 1.2 } } };
		const judged = judge(run, { limits });
		expect(judged.unsure).toEqual(['near', 'far', 'ownLimit', 'faster']);
		expect(judged.retime).toEqual(['near']);
	});

	it('calls rounds either side of the limit unsure, and judges the row on its median', () => {
		const run = runOf({
			split: [
				[10, 10, 10, 10, 10],
				[10, 17, 10, 17, 17]
			]
		});
		const judged = judge(run, { limits: LIMIT });
		expect(verdictOf(judged, 'split')).toMatchObject({
			state: 'slower',
			unsure: 'its rounds fall either side of the limit'
		});
	});

	it('calls a row one ref ran at two speeds unsure, though every pair agrees', () => {
		const run = runOf({
			paired: [
				[2, 4, 2, 2],
				[2, 4, 2, 2]
			]
		});
		const judged = judge(run, { limits: LIMIT });
		expect(verdictOf(judged, 'paired')).toMatchObject({
			state: 'pass',
			unsure: 'two speeds on a and b'
		});
	});

	it('calls a row unsure when one round reads faster past the limit', () => {
		const run = runOf({
			row: [
				[10, 11, 10.5],
				[10, 9.9, 10.5]
			]
		});
		expect(verdictOf(judge(run, { limits: LIMIT }), 'row')).toMatchObject({
			state: 'pass',
			unsure: 'its rounds fall either side of the limit'
		});
	});

	it('reads a steady drift across rounds as one speed', () => {
		const run = runOf({
			drift: [
				[2, 2.1, 2.2, 2.3, 2.4],
				[2, 2.1, 2.2, 2.3, 2.4]
			]
		});
		expect(verdictOf(judge(run, { limits: LIMIT }), 'drift').unsure).toBeUndefined();
	});

	it('adds the rounds a row was timed again in, and asks no other row for them', () => {
		const run = runOf({
			split: [
				[10, 10, 10, 10, 10, 10, 10],
				[10, 17, 17, 17, 10, 10, 10]
			],
			steady: [
				[5, 5, 5],
				[5, 5, 5]
			]
		});
		run.rounds = 3;
		run.retime = { ids: ['split'], rounds: 4 };
		const judged = judge(run, { limits: LIMIT });
		expect(verdictOf(judged, 'split')).toMatchObject({ state: 'pass', rounds: 7 });
		const { failures, markdown } = abTable(run, judged);
		expect(failures).toEqual([]);
		expect(markdown).toContain('then 1 unsure row timed alone 4 rounds more');
	});
});

describe('perf-ab verdict: rows one ref lacks', () => {
	it("reads a row one ref can't run as not on that ref, never slower", () => {
		const run = runOf({
			peer: [
				['the bridge has no peerWrite', 'the bridge has no peerWrite'],
				[3, 3]
			]
		});
		const judged = judge(run, { limits: LIMIT });
		expect(verdictOf(judged, 'peer')).toMatchObject({
			state: 'absent',
			absent: 'not on a: the bridge has no peerWrite'
		});
		expect(abTable(run, judged).failures).toEqual([]);
	});

	it('fails a run where a round measured nothing for a row', () => {
		const run = runOf({ gone: [[3, 3, 3], [3]] });
		const { failures, markdown } = abTable(run, judge(run, { limits: LIMIT }));
		expect(failures).toEqual(['b round 2: no gone samples', 'b round 3: no gone samples']);
		expect(markdown.trimEnd().split('\n').at(-1)).toMatch(
			/^\*\*Fail:\*\* the run measured nothing/
		);
	});

	it('fails a run where a row ran on some rounds only, or on no ref', () => {
		const run = runOf({
			flaky: [
				['the bridge has no peerWrite', 3, 3],
				[3, 3, 3]
			],
			nowhere: [
				['no outline', 'no outline', 'no outline'],
				['no outline', 'no outline', 'no outline']
			]
		});
		expect(measuredNothing(run)).toEqual([
			'a: flaky ran on some rounds only',
			'nowhere: not on any ref'
		]);
	});

	it('fails a run where a later ref lost a row the first one ran', () => {
		const lost = 'a typed letter changed nothing';
		const run = runOf({
			lost: [
				[3, 3],
				[lost, lost]
			]
		});
		expect(measuredNothing(run)).toEqual([`b can't run lost, which a ran: ${lost}`]);
	});

	it('fails a run where a ref failed to build or a round failed', () => {
		const run = runOf({ row: [[3], [3]] });
		run.refs.push({ name: 'c', error: 'npm ci exited 1' });
		run.runs[1].error = 'playwright exited 1';
		expect(measuredNothing(run)).toEqual(['c: npm ci exited 1', 'b round 1: playwright exited 1']);
	});
});

describe('perf-ab verdict: allowances', () => {
	const run = runOf({
		ruled: [
			[10, 10, 10],
			[13, 13, 13]
		],
		even: [
			[10, 10, 10],
			[10, 10, 10]
		]
	});
	const allowance = (row: string, ratio: number, refs = ['a']) => ({
		row,
		refs,
		ratio,
		why: 'ruled slower on purpose'
	});

	it('lets a row through up to its ratio, against the refs it names by name or sha', () => {
		for (const refs of [['a'], ['aaaa']]) {
			const judged = judge(run, { limits: LIMIT, allowances: [allowance('ruled', 1.35, refs)] });
			expect(verdictOf(judged, 'ruled').state).toBe('allowed');
			expect(judged.slower).toEqual([]);
			expect(judged.unused).toEqual([]);
		}
		const past = judge(run, { limits: LIMIT, allowances: [allowance('ruled', 1.25)] });
		expect(past.slower).toEqual(['ruled']);
		const elsewhere = judge(run, { limits: LIMIT, allowances: [allowance('ruled', 1.35, ['v0'])] });
		expect(elsewhere.slower).toEqual(['ruled']);
	});

	it('reports an allowance the row no longer needs', () => {
		const judged = judge(run, { limits: LIMIT, allowances: [allowance('even', 1.3)] });
		expect(judged.unused).toMatchObject([{ row: 'even', ref: 'b', ratio: 1 }]);
		expect(abTable(run, judged).markdown).toContain(
			'An allowance no longer needed: `even` reads 1.00x on `b`'
		);
	});
});

describe('perf-ab verdict: the table', () => {
	it('lists failed and unsure rows first and ends on one line that says pass or fail', () => {
		const run = runOf({
			steady: [
				[5, 5, 5],
				[5, 5, 5]
			],
			wobbly: [
				[2, 4, 2],
				[2, 4, 2]
			],
			slow: [
				[10, 10, 10],
				[20, 20, 20]
			]
		});
		const { markdown } = abTable(run, judge(run, { limits: LIMIT }));
		const rows = markdown.split('\n').filter((line) => /^\| \w+: /.test(line));
		expect(rows.map((line) => line.split(':')[0])).toEqual(['| slow', '| wobbly', '| steady']);
		expect(markdown.trimEnd().split('\n').at(-1)).toBe(
			'**Fail:** slower than the limit against `a`: `slow` (unsure, passed on the median of their rounds: `wobbly`).'
		);
	});
});
