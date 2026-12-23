// Times the perf A/B probe (`src/lib/e2e/perf-ab/gestures.spec.ts`) on git refs built side by side
// on one machine, each row on every ref back to back so the machine's speed cancels out; `--gate`
// exits non-zero when the tip got slower than a release (`perf-ab-verdict.mjs` judges).
//   node scripts/ci/perf-ab.mjs --gate [ref] [tip=.]     (ref: the newest release tag by default)
//   node scripts/ci/perf-ab.mjs --rounds 1 --grep 'range-' v0.11.5 next tip=.
//   node scripts/ci/perf-ab.mjs --table tmp/perf-ab/results.json     (print a saved run again)
import { spawn, spawnSync } from 'node:child_process';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abTable, judge, measuredNothing } from './perf-ab-verdict.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..');
const CONFIG = 'playwright.perf-ab.config.ts';
const SERVE_TIMEOUT_MS = 120_000;

/* ---- Each ref's tree ---- */

function mustRun(command, args, options) {
	const result = spawnSync(command, args, { stdio: 'inherit', ...options });
	if (result.status !== 0) {
		const why = result.error?.message ?? `exited ${result.status ?? result.signal}`;
		throw new Error(`${path.basename(command)} ${args.join(' ')}: ${why}`);
	}
	return result;
}

/** The commit `ref` names, short; a branch this clone has only on the remote reads as
 *  `origin/<ref>`. Throws on a ref neither names. */
function resolveRef(ref) {
	for (const name of [ref, `origin/${ref}`]) {
		const args = ['rev-parse', '--verify', '--quiet', '--short', `${name}^{commit}`];
		const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
		if (result.error) throw new Error(`git: ${result.error.message}`);
		if (result.status === 0) return result.stdout.trim();
	}
	throw new Error(`git has no commit for ${ref} or origin/${ref}`);
}

/** The directory of package `name` as Node resolves it from `dir`, the nearest `node_modules` up. */
function packageDir(dir, name) {
	for (let at = path.resolve(dir); ; at = path.dirname(at)) {
		const candidate = path.join(at, 'node_modules', name);
		if (existsSync(path.join(candidate, 'package.json'))) return candidate;
		if (path.dirname(at) === at) throw new Error(`no ${name} installed for ${dir}`);
	}
}

/** A file or directory name for a ref, which may hold a slash. */
const fileName = (ref) => ref.replace(/[^\w.-]+/g, '_');

/** Checks `sha` out into its own worktree under `work`. */
function checkout(name, sha, work) {
	const dir = path.join(work, 'refs', fileName(name));
	if (existsSync(dir)) throw new Error(`${dir} already exists; remove it or pass a fresh --work`);
	mustRun('git', ['worktree', 'add', '--detach', dir, sha], { cwd: ROOT });
	return dir;
}

/** Installs the ref's own lockfile. */
function install(dir) {
	mustRun('npm', ['ci', '--no-audit', '--no-fund'], {
		cwd: dir,
		shell: process.platform === 'win32'
	});
}

/** Builds the ref's production app. */
function build(dir) {
	// A fresh install has no generated tsconfig, which the root one extends.
	const kit = path.join(packageDir(dir, '@sveltejs/kit'), 'svelte-kit.js');
	mustRun(process.execPath, [kit, 'sync'], { cwd: dir });
	mustRun(process.execPath, [path.join(packageDir(dir, 'vite'), 'bin', 'vite.js'), 'build'], {
		cwd: dir
	});
}

/** Serves the ref's build on `port` and resolves once the editor route answers. */
async function serve(dir, port) {
	const vite = path.join(packageDir(dir, 'vite'), 'bin', 'vite.js');
	const server = spawn(
		process.execPath,
		[vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
		{ cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] }
	);
	const deadline = Date.now() + SERVE_TIMEOUT_MS;
	while (Date.now() < deadline && server.exitCode === null) {
		const ok = await fetch(`http://127.0.0.1:${port}/test/editor`).then(
			(r) => r.ok,
			() => false
		);
		if (ok) return server;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	stop(server);
	throw new Error(`the preview on port ${port} never answered`);
}

/** Stops a preview and the processes it started, and nothing else. */
function stop(server) {
	if (process.platform === 'win32') {
		spawnSync('taskkill', ['/T', '/F', '/PID', String(server.pid)], { stdio: 'ignore' });
	} else server.kill();
}

/* ---- The probe ---- */

/** Playwright's arguments for the probe, `--grep` included when given. */
const probeArgs = (options, ...more) => [
	path.join(packageDir(ROOT, '@playwright/test'), 'cli.js'),
	'test',
	'--config',
	CONFIG,
	...(options.grep ? ['--grep', options.grep] : []),
	...more
];

/** Fails before any install when the probe doesn't load or `--grep` keeps no row. */
function listRows(options) {
	const listed = spawnSync(process.execPath, probeArgs(options, '--list'), {
		cwd: ROOT,
		encoding: 'utf8'
	});
	const total = Number(/Total: (\d+) tests?/.exec(listed.stdout)?.[1] ?? 0);
	if (listed.status !== 0 || total === 0) {
		throw new Error(`the probe lists no rows:\n${listed.stdout}${listed.stderr}`);
	}
}

/** One round of the probe, every row timed on each ref in turn: what each row reported on each. */
function probe(refs, round, options) {
	const builds = refs.map((ref) => ({
		name: ref.name,
		url: ref.url,
		results: path.join(options.work, 'results', `${fileName(ref.name)}-r${round}`)
	}));
	// A reused `--work` holds an earlier run's rows, which would read as this round's.
	for (const build of builds) rmSync(build.results, { recursive: true, force: true });
	console.log(`\n== round ${round}: ${refs.map((ref) => ref.name).join(', ')} ==`);
	const status = spawnSync(process.execPath, probeArgs(options), {
		cwd: ROOT,
		stdio: 'inherit',
		env: {
			...process.env,
			PERF_AB_BUILDS: JSON.stringify(builds),
			PERF_AB_ROUND: String(round),
			PERF_AB_OUTPUT_DIR: path.join(options.work, 'test-results', `r${round}`),
			...(options.gate && { PERF_AB_GATE: '1' })
		}
	}).status;
	const runs = builds.map((build) => {
		const rows = {};
		for (const file of existsSync(build.results) ? readdirSync(build.results) : []) {
			const result = JSON.parse(readFileSync(path.join(build.results, file), 'utf8'));
			rows[result.id] = result;
		}
		return { ref: build.name, round, rows };
	});
	if (status !== 0) {
		// A row that failed on one ref says so in its result; a run that failed outright blames all.
		const failed = runs.filter((r) => Object.values(r.rows).some((row) => row.error));
		for (const r of failed.length > 0 ? failed : runs) r.error = `playwright exited ${status}`;
	}
	return runs;
}

/* ---- The command ---- */

const GATE_ROUNDS = 4;
// An unsure row near its limit is timed alone this many rounds more, then judged on every round.
const RETIME_ROUNDS = 2;

/** The newest release tag by version, the ref a gate compares with when none is named. */
function newestRelease() {
	// Not `git describe`: a release is tagged on its merge into main, which `next` never holds.
	const tags = spawnSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], {
		cwd: ROOT,
		encoding: 'utf8'
	});
	const tag = tags.stdout?.split('\n').find((name) => /^v\d+\.\d+\.\d+$/.test(name));
	if (!tag) throw new Error('git has no release tag to compare with; name a ref');
	return tag;
}

function parseArgs(argv) {
	const options = { port: 4510, work: path.join(ROOT, 'tmp', 'perf-ab'), refs: [] };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const value = () => argv[++i] ?? '';
		if (arg === '--rounds') options.rounds = Number(value());
		else if (arg === '--gate') options.gate = true;
		else if (arg === '--port') options.port = Number(value());
		else if (arg === '--work') options.work = path.resolve(value());
		// Matched against each row's full title: its file, its group and its id.
		else if (arg === '--grep') options.grep = value();
		else if (arg === '--summary') options.summary = value();
		else if (arg === '--results') options.results = path.resolve(value());
		else if (arg === '--table') options.table = value();
		else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
		else {
			const [name, dir] = arg.split('=');
			options.refs.push(dir === undefined ? { name } : { name, dir: path.resolve(dir) });
		}
	}
	options.rounds ??= options.gate ? GATE_ROUNDS : 4;
	if (!(options.rounds >= 1)) throw new Error('--rounds takes a whole number of at least 1');
	if (options.gate && !options.table) {
		if (options.refs.length === 0) options.refs.push({ name: newestRelease() });
		if (options.refs.length === 1) options.refs.push({ name: 'tip', dir: ROOT });
		if (options.refs.length > 2) throw new Error('--gate compares two refs: a ref and the tip');
	}
	if (!options.table && options.refs.length === 0) throw new Error('name at least one ref');
	// A run finds each ref's rounds by its name.
	const named = options.refs.map((ref) => ref.name);
	const twice = named.find((name, i) => named.indexOf(name) !== i);
	if (twice !== undefined) throw new Error(`two refs are named ${twice}`);
	return options;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The run judged against the limits and allowances beside this script. */
const judged = (run) =>
	judge(run, {
		limits: readJson(path.join(HERE, 'perf-ab-limits.json')),
		allowances: readJson(path.join(HERE, 'perf-ab-allowances.json'))
	});

function report(run, options) {
	const verdict = judged(run);
	const { markdown, failures } = abTable(run, verdict);
	console.log(`\n${markdown}`);
	if (options.summary) appendFileSync(options.summary, markdown);
	const slower = options.gate && verdict.slower.length > 0;
	process.exitCode = failures.length > 0 || slower ? 1 : 0;
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.table) return report(readJson(options.table), options);

	listRows(options);
	const results = options.results ?? path.join(options.work, 'results.json');
	const run = { refs: [], rounds: options.rounds, grep: options.grep, runs: [] };
	// Saved after every round too, so a job stopped at its time limit still leaves its numbers.
	const save = () => {
		mkdirSync(path.dirname(results), { recursive: true });
		writeFileSync(results, JSON.stringify(run, null, 1) + '\n');
	};
	const timeRounds = (first, count, probing) => {
		for (let round = first; round < first + count; round++) {
			const live = run.refs.filter((ref) => !ref.error);
			run.runs.push(...probe(live, round, probing));
			save();
		}
	};
	const servers = [];
	const checkouts = [];
	try {
		for (const { name, dir } of options.refs) {
			const ref = { name, dir };
			run.refs.push(ref);
			try {
				if (!dir) ref.sha = resolveRef(name);
			} catch (error) {
				ref.error = error.message;
			}
		}
		// Before the first install, so a mistyped or unpushed ref costs seconds, not the whole job.
		if (run.refs.some((ref) => ref.error)) return;
		for (const [i, ref] of run.refs.entries()) {
			if (ref.error) continue;
			try {
				if (!ref.dir) {
					ref.dir = checkout(ref.name, ref.sha, options.work);
					checkouts.push(ref.dir);
					install(ref.dir);
				}
				ref.url = `http://127.0.0.1:${options.port + i}`;
				build(ref.dir);
				servers.push(await serve(ref.dir, options.port + i));
			} catch (error) {
				ref.error = error.message;
			}
		}
		// A gate that lost a build has nothing to compare, so it fails before timing the other.
		if (options.gate && run.refs.some((ref) => ref.error)) return;
		timeRounds(1, options.rounds, options);
		const timed = options.gate && measuredNothing(run).length === 0;
		const { retime } = timed ? judged(run) : { retime: [] };
		if (retime.length > 0) {
			run.retime = { ids: retime, rounds: RETIME_ROUNDS };
			const ids = retime.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
			timeRounds(options.rounds + 1, RETIME_ROUNDS, { ...options, grep: ` (?:${ids.join('|')})$` });
		}
	} finally {
		for (const server of servers) stop(server);
		for (const dir of checkouts) {
			const removed = spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT });
			if (removed.status !== 0) console.warn(`git kept the worktree at ${dir}; remove it by hand`);
		}
		save();
		report(run, options);
	}
}

await main();
