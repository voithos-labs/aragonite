#!/usr/bin/env node
// Writes one unit shard's result as a Markdown table for the job summary: the red count per file,
// or a line saying the shard was cut short with no report.
// `node scripts/ci/async-summary.mjs <vitest json> <shard>`
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const [file, shard] = process.argv.slice(2);
if (!existsSync(file)) {
	console.log(
		`### Unit shard ${shard}: cut short, no report (a file hung or the shard ran out of time)`
	);
	process.exit(0);
}
const { numPassedTests, numFailedTests, testResults } = JSON.parse(readFileSync(file, 'utf8'));
console.log(`### Unit shard ${shard}: ${numFailedTests} red, ${numPassedTests} green\n`);
const red = testResults
	.map((r) => ({
		file: path.relative(process.cwd(), r.name),
		failed: r.assertionResults.filter((a) => a.status === 'failed').length,
		crashed: r.status === 'failed' && r.assertionResults.length === 0
	}))
	.filter((r) => r.failed > 0 || r.crashed)
	.sort((a, b) => b.failed - a.failed);
if (red.length === 0) process.exit(0);
console.log('| File | Red |\n| --- | --- |');
for (const r of red) console.log(`| \`${r.file}\` | ${r.crashed ? 'failed to run' : r.failed} |`);
