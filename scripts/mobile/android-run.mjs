// Runs every Android row, then the probes, each on a freshly loaded harness page, and writes
// `result.json` to the out dir. Exits 1 when any row fails; a probe never fails the run. A row the
// device dropped during runs once more, or a Gboard tap it lost is tapped once more, and the row's
// line says so; a second of either fails it.
// Usage: node android-run.mjs <out dir>, on a booted emulator with Chrome's flags set.
// `ANDROID_DROP_ROW=<row name>` drops the device's connection once during that row, to test that.
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createDevice, HARNESS_URL, retryOnDrop, rowRun, sleep } from './android-device.mjs';
import { probes, rows } from './android-rows.mjs';

const out = process.argv[2];
const device = createDevice(out);
const ctx = { device, out, page: await device.launch() };

// A page load (the harness, or `url`), then the document: every row starts from a page no earlier
// row touched. A seed that didn't take is tried once more on a new load, then fails the row.
ctx.fresh = async (source, url = HARNESS_URL) => {
	// A failed call reads as `fallback` while the page loads; a closed connection ends the row.
	const ask = (expression, fallback) =>
		ctx.page.evaluate(expression).catch((error) => {
			if (ctx.page.closed) throw error;
			return fallback;
		});
	for (let attempt = 1; attempt <= 2; attempt++) {
		// The page being left answers until the new one arrives, and would take the document instead.
		await ask('window.__left = true');
		await ask(`location.assign(${JSON.stringify(url)})`);
		for (let i = 0; i < 120; i++) {
			if (await ask('!window.__left && !!window.__test', false)) break;
			await sleep(500);
		}
		await ask(`window.__test.setSource(${JSON.stringify(source)})`);
		for (let i = 0; i < 20; i++) {
			if ((await ask('window.__test.getSource()', null)) === source) return;
			await sleep(250);
		}
	}
	throw new Error('the seeded document never applied, after two page loads');
};

let dropTest = process.env.ANDROID_DROP_ROW;
// The named row's first run kicks adb's connection to the device once its page is seeded.
const withDropTest = (name) =>
	dropTest !== name
		? ctx
		: {
				...ctx,
				fresh: async (...args) => {
					await ctx.fresh(...args);
					dropTest = null;
					console.log(`drop test: kicking the device during "${name}"`);
					device.adb('reconnect');
				}
			};

// Runs each row or probe through `retryOnDrop`; a device that never comes back fails the one it
// dropped during and every one after it.
let gone = null;
async function runEach(entries, onError) {
	const outcomes = [];
	for (const [name, run] of Object.entries(entries)) {
		const started = Date.now();
		let outcome;
		let drops = [];
		ctx.row = rowRun(name);
		const attempt = () => {
			ctx.row = rowRun(name);
			return run(withDropTest(name)).catch((error) => onError(String(error?.stack ?? error)));
		};
		if (gone) outcome = onError(`not run: ${gone}`);
		else {
			try {
				({ outcome, drops } = await retryOnDrop(attempt, ctx));
			} catch (error) {
				gone = `the device dropped and never came back (${error.message})`;
				outcome = onError(gone);
			}
		}
		// A row that caught the lost tap's error still fails.
		if (ctx.row.lost) outcome = onError(ctx.row.lost);
		if (drops.length === 2)
			outcome = onError(`the device dropped on both runs: ${drops.join('; ')}`);
		const retried = drops.length === 1 ? { retried: drops[0] } : {};
		const { retaps } = ctx.row;
		outcomes.push({ ...outcome, ...retried, retaps, name, ms: Date.now() - started });
	}
	return outcomes;
}

const result = { platform: 'android', rows: [], probes: [] };
result.rows = (await runEach(rows, (reason) => ({ reasons: [reason] }))).map((row) => ({
	...row,
	pass: row.reasons.length === 0
}));
result.probes = await runEach(probes, (error) => ({ error }));
ctx.page.close();

writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
const lines = result.rows.map(
	(row) =>
		`- ${row.pass ? 'PASS' : 'FAIL'} ${row.name}${row.pass ? '' : `: ${row.reasons.join('; ')}`}` +
		(row.retried ? ` (run again after the device dropped: ${row.retried})` : '') +
		row.retaps
			.map(
				(retap) => ` (tapped Gboard's ${JSON.stringify(retap.key)} again: the page heard nothing)`
			)
			.join('')
);
const summary = `### Android rows\n\n${lines.join('\n')}\n\n`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit(result.rows.every((row) => row.pass) ? 0 : 1);
