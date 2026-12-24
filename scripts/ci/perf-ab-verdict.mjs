// The verdict on a saved perf A/B run (`scripts/ci/perf-ab.mjs`). A row's ratio between two builds
// is the median of its per-round paired ratios, never a ratio of pooled samples, since a slow
// stretch of the runner tends to land on one build at a time. The table prints the pairs the verdict
// reads, so the two can't disagree. Pure: it reads a run and its limits and touches nothing else.

/** @typedef {{ order: number, label: string, key: string[], absent?: string }} RowHead */
/** @typedef {RowHead & { p50Ms?: number, p95Ms?: number, change?: { blocks: number, bytes: number } }} RowResult */
/** @typedef {{ name: string, sha?: string, error?: string }} Ref */
/** @typedef {{ ref: string, round: number, error?: string, rows: Record<string, RowResult> }} RoundRun */
/** @typedef {{ refs: Ref[], rounds: number, retime?: { ids: string[], rounds: number }, runs: RoundRun[] }} Run */
/** @typedef {{ ratio: number, floorMs: number }} Limit */
/** @typedef {Limit & { rows?: Record<string, Partial<Limit>> }} Limits */
/** @typedef {{ row: string, refs: string[], ratio: number, why: string }} Allowance */
/** @typedef {{ round: number, baseMs: number, refMs: number, ratio: number, diffMs: number }} Pair */
/** @typedef {'slower' | 'allowed' | 'pass' | 'absent' | 'unmeasured'} State */
/** @typedef {{ ratio: number, diffMs: number, rounds: number, low: number, high: number }} Reading */
/** @typedef {{ id: string, ref: string, state: State, absent?: string, unsure?: string } & Partial<Reading>} Verdict */
/** @typedef {{ base: Ref, verdicts: Verdict[], slower: string[], unsure: string[], retime: string[], unused: (Allowance & { ref: string, ratio: number })[] }} Judged */

/* ---- The rounds ---- */

/** @param {number[]} values */
export function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The rounds that timed row `id`: the run's own, then the ones that timed it again alone.
 *  @param {Run} run @param {string} id */
function roundsTiming(run, id) {
	const rounds = Array.from({ length: run.rounds }, (_, i) => i + 1);
	if (run.retime?.ids.includes(id)) {
		for (let i = 1; i <= run.retime.rounds; i++) rounds.push(run.rounds + i);
	}
	return rounds;
}

/** @param {Run} run @param {Ref} ref @param {number} round @param {string} id */
const resultOf = (run, ref, round, id) =>
	run.runs.find((r) => r.ref === ref.name && r.round === round)?.rows[id];

/** One ref's rounds of a row: each measured round's p50, why a round couldn't run it, and the
 *  rounds that measured nothing. @param {Run} run @param {Ref} ref @param {string} id */
export function roundsOf(run, ref, id) {
	/** @type {Map<number, number>} */
	const p50s = new Map();
	const absent = [];
	const missing = [];
	const rounds = roundsTiming(run, id);
	for (const round of rounds) {
		const result = resultOf(run, ref, round, id);
		if (result?.absent) absent.push(result.absent);
		else if (result?.p50Ms && result.p50Ms > 0) p50s.set(round, result.p50Ms);
		else missing.push(round);
	}
	const values = [...p50s.values()];
	return { rounds, p50s, absent, missing, median: values.length > 0 ? median(values) : undefined };
}

/** The rounds both refs measured row `id` in, `ref`'s p50 read against `base`'s in each.
 *  @param {Run} run @param {Ref} base @param {Ref} ref @param {string} id @returns {Pair[]} */
export function pairsOf(run, base, ref, id) {
	const own = roundsOf(run, ref, id).p50s;
	return [...roundsOf(run, base, id).p50s].flatMap(([round, baseMs]) => {
		const refMs = own.get(round);
		if (refMs === undefined) return [];
		return [{ round, baseMs, refMs, ratio: refMs / baseMs, diffMs: refMs - baseMs }];
	});
}

/** Each row the run measured, in the probe's order, with its label and key. @param {Run} run */
function rowsOf(run) {
	/** @type {Map<string, RowHead>} */
	const rows = new Map();
	for (const r of run.runs) for (const [id, result] of Object.entries(r.rows)) rows.set(id, result);
	return new Map([...rows].sort(([, a], [, b]) => a.order - b.order));
}

/** Every way the run measured nothing, a line each.
 *  @param {Run} run */
export function measuredNothing(run) {
	const failures = [];
	for (const ref of run.refs) if (ref.error) failures.push(`${ref.name}: ${ref.error}`);
	for (const r of run.runs) if (r.error) failures.push(`${r.ref} round ${r.round}: ${r.error}`);
	const rows = rowsOf(run);
	if (rows.size === 0) failures.push('no ref measured anything');
	const refs = run.refs.filter((ref) => !ref.error);
	for (const id of rows.keys()) {
		const of = refs.map((ref) => /** @type {const} */ ([ref, roundsOf(run, ref, id)]));
		for (const [ref, own] of of) {
			if (own.absent.length === own.rounds.length) continue;
			if (own.absent.length > 0) failures.push(`${ref.name}: ${id} ran on some rounds only`);
			for (const round of own.missing)
				failures.push(`${ref.name} round ${round}: no ${id} samples`);
		}
		const nowhere = of.filter(([, own]) => own.absent.length === own.rounds.length);
		// A row no ref can run is more likely the probe's own fault than every build's.
		if (nowhere.length === of.length) failures.push(`${id}: not on any ref`);
		// The probe is written for the newest build, so a later ref losing a row the first ran broke it.
		else if (nowhere[0]?.[0] !== refs[0]) {
			for (const [ref, own] of nowhere)
				failures.push(`${ref.name} can't run ${id}, which ${refs[0].name} ran: ${own.absent[0]}`);
		}
	}
	return failures;
}

/* ---- The verdict ---- */

/** A row's limit: the file's shared ratio and floor, or the row's own. @param {Limits} limits
 *  @param {string} id @returns {Limit} */
export const limitOf = (limits, id) => ({
	ratio: limits.ratio,
	floorMs: limits.floorMs,
	...limits.rows?.[id]
});

/** @param {number} ratio @param {number} diffMs @param {Limit} limit */
const past = (ratio, diffMs, limit) => ratio > limit.ratio && diffMs > limit.floorMs;

/** Where one round's pair sits against the limit, either way. @param {Pair} pair @param {Limit} limit */
function placeOf(pair, limit) {
	if (past(pair.ratio, pair.diffMs, limit)) return 'slower';
	if (past(1 / pair.ratio, -pair.diffMs, limit)) return 'faster';
	return 'within';
}

/** Whether one ref ran a row at two speeds: two neighbouring p50s, in order, past the limit.
 *  @param {Map<number, number>} p50s @param {Limit} limit */
function twoSpeeds(p50s, limit) {
	const sorted = [...p50s.values()].sort((a, b) => a - b);
	return sorted.some((at, i) => i > 0 && past(at / sorted[i - 1], at - sorted[i - 1], limit));
}

/** Each row on every ref after the first, read against the first. `limits` and `allowances` are
 *  the JSON files beside `perf-ab.mjs`. @param {Run} run
 *  @param {{ limits: Limits, allowances?: Allowance[] }} files @returns {Judged} */
export function judge(run, { limits, allowances = [] }) {
	const [base, ...refs] = run.refs.filter((ref) => !ref.error);
	/** @type {Verdict[]} */
	const verdicts = [];
	/** @type {Judged['unused']} */
	const unused = [];
	for (const ref of refs) {
		for (const id of rowsOf(run).keys()) {
			const limit = limitOf(limits, id);
			// An allowance names the refs it covers by name or by sha.
			const allowance = allowances.find(
				(a) => a.row === id && a.refs.some((name) => name === base.name || name === base.sha)
			);
			const verdict = verdictOn(run, base, ref, id, limit, allowance);
			verdicts.push(verdict);
			const passes =
				verdict.ratio !== undefined && !past(verdict.ratio, verdict.diffMs ?? 0, limit);
			if (allowance && passes)
				unused.push({ ...allowance, ref: ref.name, ratio: verdict.ratio ?? 1 });
		}
	}
	/** @param {(verdict: Verdict) => boolean} pick */
	const ids = (pick) => [...new Set(verdicts.filter(pick).map((verdict) => verdict.id))];
	return {
		base,
		verdicts,
		slower: ids((verdict) => verdict.state === 'slower'),
		unsure: ids((verdict) => verdict.unsure !== undefined),
		// Two more rounds seldom take a row from under halfway to past its limit.
		retime: ids(
			(verdict) =>
				verdict.unsure !== undefined &&
				verdict.ratio !== undefined &&
				verdict.ratio > 1 + (limitOf(limits, verdict.id).ratio - 1) / 2
		),
		unused
	};
}

/** One row on `ref` against `base`: its paired median, its state, and why it is unsure, when it is.
 *  @param {Run} run @param {Ref} base @param {Ref} ref @param {string} id @param {Limit} limit
 *  @param {Allowance | undefined} allowance @returns {Verdict} */
function verdictOn(run, base, ref, id, limit, allowance) {
	const at = { id, ref: ref.name };
	for (const side of [base, ref]) {
		const own = roundsOf(run, side, id);
		if (own.absent.length === own.rounds.length)
			return { ...at, state: 'absent', absent: `not on ${side.name}: ${own.absent[0]}` };
	}
	const pairs = pairsOf(run, base, ref, id);
	if (pairs.length === 0) return { ...at, state: 'unmeasured' };
	const ratios = pairs.map((pair) => pair.ratio);
	const ratio = median(ratios);
	const diffMs = median(pairs.map((pair) => pair.diffMs));
	const reading = {
		ratio,
		diffMs,
		rounds: pairs.length,
		low: Math.min(...ratios),
		high: Math.max(...ratios)
	};
	const allowed = allowance && !past(ratio, diffMs, { ...limit, ratio: allowance.ratio });
	/** @type {State} */
	const state = !past(ratio, diffMs, limit) ? 'pass' : allowed ? 'allowed' : 'slower';
	const speeds = [base, ref].filter((side) => twoSpeeds(roundsOf(run, side, id).p50s, limit));
	const unsure =
		new Set(pairs.map((pair) => placeOf(pair, limit))).size > 1
			? 'its rounds fall either side of the limit'
			: speeds.length > 0
				? `two speeds on ${speeds.map((side) => side.name).join(' and ')}`
				: undefined;
	return { ...at, state, ...reading, ...(unsure && { unsure }) };
}

/* ---- The table ---- */

/** @param {number} n */
const ms = (n) => n.toFixed(1);
/** @param {number} n */
const times = (n) => `${n.toFixed(2)}x`;
/** @param {number} n */
const signed = (n) => `${n <= -0.05 ? '-' : '+'}${Math.abs(n).toFixed(1)}`;
/** @param {string[]} words */
const list = (words) => words.map((word) => `\`${word}\``).join(', ');
/** @param {number} n @param {string} word */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Failed and unsure rows come first, so the rows to read are the top of the table.
/** @param {Verdict} verdict */
const rankOf = (verdict) =>
	verdict.state === 'slower' ? 0 : verdict.unsure ? 1 : verdict.state === 'allowed' ? 2 : 3;

/** The table of `run` and its verdict: a row per probe row and a column per ref, the rows to read
 *  first, every round below, and a last line that says whether the run passes.
 *  @param {Run} run @param {Judged} verdict */
export function abTable(run, verdict) {
	const failures = measuredNothing(run);
	const rows = rowsOf(run);
	const refs = run.refs.filter((ref) => !ref.error);
	/** @param {Ref} ref @param {string} id */
	const own = (ref, id) => roundsOf(run, ref, id);
	/** @param {Ref} ref @param {string} id */
	const verdictOf = (ref, id) => verdict.verdicts.find((v) => v.ref === ref.name && v.id === id);

	/** @param {Ref} ref @param {string} id */
	const cell = (ref, id) => {
		const rounds = own(ref, id);
		if (rounds.absent.length === rounds.rounds.length)
			return `not on this ref: ${rounds.absent[0]}`;
		if (rounds.median === undefined) return 'nothing measured';
		const parts = [`${ms(rounds.median)} ms`];
		const v = verdictOf(ref, id);
		if (
			v?.ratio !== undefined &&
			v.diffMs !== undefined &&
			v.low !== undefined &&
			v.high !== undefined
		) {
			const state = v.state === 'pass' ? '' : `**${v.state}** `;
			const range = `rounds ${times(v.low)} to ${times(v.high)}`;
			parts.push(`${state}${times(v.ratio)}, ${signed(v.diffMs)} ms (${range})`);
			if (v.unsure) parts.push(`**unsure**: ${v.unsure}`);
		} else if (ref === refs[0]) {
			const values = [...rounds.p50s.values()];
			const spread = (Math.max(...values) - Math.min(...values)) / rounds.median;
			parts.push(`spread ${Math.round(spread * 100)}%`);
		}
		const keys = (rows.get(id)?.key ?? []).map((key) => own(ref, key).median ?? 0);
		if (keys.length > 0 && keys.every((k) => k > 0)) {
			parts.push(`${times(rounds.median / keys.reduce((a, b) => a + b, 0))} key`);
		}
		return parts.join(', ');
	};

	/** @param {string} id */
	const rank = (id) => Math.min(3, ...verdict.verdicts.filter((v) => v.id === id).map(rankOf));
	const ids = [...rows.keys()].sort((a, b) => rank(a) - rank(b));
	const again = run.retime
		? `, then ${plural(run.retime.ids.length, 'unsure row')} timed alone ${plural(run.retime.rounds, 'round')} more`
		: '';
	const named = refs.map((ref) => `\`${ref.name}\` (${ref.sha ?? 'a ready checkout'})`);
	const lines = [
		`## Perf A/B: ${plural(run.rounds, 'round')}, each row on every ref in turn${again}`,
		'',
		`Refs: ${named.join(', ')}.`,
		'',
		`| row | key | ${refs.map((ref) => ref.name).join(' | ')} |`,
		`|${' --- |'.repeat(refs.length + 2)}`
	];
	for (const id of ids) {
		const { label, key } = /** @type {RowHead} */ (rows.get(id));
		const cells = refs.map((ref) => cell(ref, id)).join(' | ');
		lines.push(`| ${id}: ${label} | ${key.join(' + ')} | ${cells} |`);
	}
	lines.push(
		'',
		"Each cell is the median of that ref's round p50s. Against the first ref it adds the median of " +
			"the rounds' paired ratios and of their ms differences, and the lowest and highest pair. A row " +
			'is slower past its limit in `perf-ab-limits.json`, a ratio and a floor in ms, and unsure ' +
			'when its pairs fall either side of the limit or one ref ran it at two speeds. The key is the ' +
			"plain key the row is ruled to cost the same as, on the same ref, summed when it's two."
	);

	const rounds = [...new Set(ids.flatMap((id) => own(refs[0], id).rounds))];
	lines.push('', '<details><summary>Every round</summary>', '');
	lines.push(
		`| row | ref | ${rounds.map((round) => `round ${round}`).join(' | ')} |`,
		`|${' --- |'.repeat(rounds.length + 2)}`
	);
	for (const id of ids) {
		for (const ref of refs) {
			const timed = own(ref, id).rounds;
			const cells = rounds.map((round) => {
				if (!timed.includes(round)) return '';
				const result = resultOf(run, ref, round, id);
				if (result?.absent) return 'not on this ref';
				if (!result?.p50Ms || !result.p95Ms || !result.change) return 'missing';
				const { blocks, bytes } = result.change;
				return `${ms(result.p50Ms)} / ${ms(result.p95Ms)} (${blocks} blocks, ${bytes} B)`;
			});
			lines.push(`| ${id} | ${ref.name} | ${cells.join(' | ')} |`);
		}
	}
	lines.push(
		'',
		'Each round cell is p50 / p95 in ms, and what the last sample changed: the top-level ' +
			'block count and the bytes of the blocks the row watches.',
		'',
		'</details>'
	);
	if (failures.length > 0)
		lines.push('', '**Measured nothing:**', ...failures.map((f) => `- ${f}`));
	for (const allowance of verdict.unused) {
		lines.push(
			'',
			`An allowance no longer needed: \`${allowance.row}\` reads ${times(allowance.ratio)} on ` +
				`\`${allowance.ref}\`, inside its limit. Take it out of \`perf-ab-allowances.json\`.`
		);
	}
	lines.push('', lastLine(verdict, failures));
	return { markdown: lines.join('\n') + '\n', failures };
}

/** Whether the run passes, in one line. @param {Judged} verdict @param {string[]} failures */
function lastLine(verdict, failures) {
	if (failures.length > 0)
		return `**Fail:** the run measured nothing in ${failures.length} places, listed above.`;
	if (verdict.verdicts.length === 0) return '**Pass:** one ref, so nothing to judge.';
	const against = ` against \`${verdict.base.name}\``;
	const allowed = verdict.verdicts.filter((v) => v.state === 'allowed').map((v) => v.id);
	const notes = [];
	if (allowed.length > 0) notes.push(`within an allowance: ${list(allowed)}`);
	const unsure = verdict.unsure.filter((id) => !verdict.slower.includes(id));
	// Most rows read unsure on a noisy machine, so the line names only the ones near their limit.
	const near = unsure.filter((id) => verdict.retime.includes(id));
	if (unsure.length > 0)
		notes.push(
			`${plural(unsure.length, 'row')} unsure, passed on the median of their rounds` +
				(near.length > 0 ? `, near the limit: ${list(near)}` : '')
		);
	const tail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
	if (verdict.slower.length > 0)
		return `**Fail:** slower than the limit${against}: ${list(verdict.slower)}${tail}.`;
	return `**Pass:** no row slower than its limit${against}${tail}.`;
}
