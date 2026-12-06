/**
 * A list kept with one slot per top-level block, moved through the writes that changed the
 * document: each write's runs say which blocks it took out and put in, so the slots after a run
 * shift by what it grew, and only the blocks it put in need reading again. A write that can't say
 * (its runs are null) leaves nothing to move by; the keeper reads every block instead.
 */

import type { TopLevelChange } from './top-level-starts';

/** The slots moved past `writes`, oldest first: `fill` stands in each block a run put in, `asks`
 *  names every such block as it stands now, ascending, and `from` is the first index a run reached. */
export function slotsPastRuns<T>(
	slots: T[],
	writes: readonly (readonly TopLevelChange[])[],
	fill: T
): { slots: T[]; asks: number[]; from: number } {
	let out = slots;
	let asks: number[] = [];
	let from = slots.length;
	for (const runs of writes) {
		asks = shiftedPast(asks, runs);
		if (runs.length) from = Math.min(from, runs[0].at);
		let delta = 0;
		for (const run of runs) {
			const at = run.at + delta;
			if (run.removed !== run.inserted) {
				// Joined, never spliced in: a run can put in a document's worth of blocks.
				const made = new Array<T>(run.inserted).fill(fill);
				out = out.slice(0, at).concat(made, out.slice(at + run.removed));
			}
			for (let i = at; i < at + run.inserted; i++) asks.push(i);
			delta += run.inserted - run.removed;
		}
	}
	return { slots: out, asks: [...new Set(asks)].sort((a, b) => a - b), from };
}

/** The indices `at` still standing past one write's runs, moved by what each run put in. */
function shiftedPast(at: readonly number[], runs: readonly TopLevelChange[]): number[] {
	const out: number[] = [];
	for (const i of at) {
		let delta = 0;
		let gone = false;
		for (const run of runs) {
			if (i < run.at) break;
			if (i < run.at + run.removed) {
				gone = true;
				break;
			}
			delta += run.inserted - run.removed;
		}
		if (!gone) out.push(i + delta);
	}
	return out;
}
