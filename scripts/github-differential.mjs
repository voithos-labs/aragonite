#!/usr/bin/env node
// The GitHub differential's runs outside the unit suite. They need Python's cmark-gfm binding
// (`pip install cmarkgfm`), GitHub's own Markdown library.
//   wide [--count N] [--seed S]  the editor's parser against cmark-gfm over N drawn documents
//                                (50,000 by default), dumped to conformance-results/github-wide.json
//   pin [--count N]              redraws the pinned set's batch files; commit and push them, then
//   fetch [--ref R]              asks GitHub's contents API to render each, into answers.json
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';

const ANSWERS_DIR = 'src/lib/test/gfm-conformance/github-answers';
const RUNS = 'src/lib/test/gfm-conformance/github-wide-run.test.ts';

const [command = 'wide', ...args] = process.argv.slice(2);
const valueOf = (/** @type {string} */ flag) => {
	const at = args.indexOf(flag);
	return at === -1 ? undefined : args[at + 1];
};

if (command === 'wide') {
	const seed = valueOf('--seed');
	runVitest({
		GITHUB_WIDE: '1',
		GITHUB_WIDE_COUNT: valueOf('--count') ?? '50000',
		// The property suites' seed switches: a fresh seed, printed, unless one is given to replay.
		...(seed === undefined ? { PROPERTY_FRESH: '1' } : { PROPERTY_SEED: seed })
	});
} else if (command === 'pin') {
	runVitest({ GITHUB_PIN: '1', GITHUB_PIN_COUNT: valueOf('--count') ?? '800' });
} else if (command === 'fetch') {
	fetchAnswers(valueOf('--ref') ?? git('rev-parse', '--abbrev-ref', 'HEAD'));
} else {
	console.error(`unknown command ${command}: wide, pin or fetch`);
	process.exit(1);
}

/** @param {Record<string, string>} env */
function runVitest(env) {
	const result = spawnSync('npx', ['vitest', 'run', RUNS], {
		stdio: 'inherit',
		env: { ...process.env, ...env },
		shell: process.platform === 'win32'
	});
	process.exit(result.status ?? 1);
}

/** @param {string} ref */
function fetchAnswers(ref) {
	const repo = git('remote', 'get-url', 'origin')
		.replace(/^.*github\.com[/:]/, '')
		.replace(/\.git$/, '');
	/** @type {Record<string, string>} */
	const answers = {};
	for (const file of readdirSync(ANSWERS_DIR)
		.filter((name) => name.endsWith('.md'))
		.sort()) {
		const html = execFileSync(
			'gh',
			[
				'api',
				'-H',
				'Accept: application/vnd.github.html',
				`repos/${repo}/contents/${ANSWERS_DIR}/${file}?ref=${ref}`
			],
			{ encoding: 'utf8', maxBuffer: 1 << 28 }
		);
		// The heading anchors' icon is the bulk of the page and no part of any outline.
		answers[file] = html.replace(/<svg[^>]*>[\s\S]*?<\/svg>/g, '<svg></svg>');
		process.stderr.write(`${file} ${html.length} bytes\n`);
	}
	writeFileSync(`${ANSWERS_DIR}/answers.json`, JSON.stringify(answers, null, '\t') + '\n');
}

/** @param {string[]} args */
function git(...args) {
	return execFileSync('git', args, { encoding: 'utf8' }).trim();
}
