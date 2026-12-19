// The table a real-drag run answers with, from the collector's logs (`collector.mjs`): per
// browser, each run of like drag events with its count, then the files the host's import got and
// the document's bytes at the end. Printed, and added to the job summary in a GitHub job.
//
//   node scripts/ci/real-drag/summarize.mjs <dir> [versions file]
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const [dir = 'drag-log', versionsFile] = process.argv.slice(2);
const lines = [];
if (versionsFile && existsSync(versionsFile)) lines.push(readFileSync(versionsFile, 'utf8'), '');

const shape = (r) =>
	[
		r.event,
		r.isTrusted,
		JSON.stringify(r.types),
		r.items.map((item) => `${item.kind} ${item.type || '(empty)'}`).join(', ') || '(none)',
		r.files,
		r.taken ? 'taken' : 'not taken',
		r.caret ? 'yes' : ''
	].join(' | ');

const logs = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.jsonl')) : [];
if (logs.length === 0) lines.push(`No drag log in ${dir}.`);
for (const file of logs.sort()) {
	const records = readFileSync(path.join(dir, file), 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));
	const ua = records.find((r) => r.kind === 'place')?.userAgent ?? 'unknown';
	lines.push(`### ${path.basename(file, '.jsonl')}`, '', `User agent: \`${ua}\``, '');
	lines.push(
		'| event | isTrusted | types | items | files.length | editor | drop caret before | count |',
		'| --- | --- | --- | --- | --- | --- | --- | --- |'
	);
	let last = null;
	let count = 0;
	const flush = () => last && lines.push(`| ${last} | ${count} |`);
	for (const record of records.filter((r) => r.kind === 'drag')) {
		const next = shape(record);
		if (next === last) {
			count++;
			continue;
		}
		flush();
		last = next;
		count = 1;
	}
	flush();
	if (!last) lines.push('| (no drag event reached the editor) | | | | | | | |');
	const drop = records.findLast((r) => r.kind === 'drag' && r.event === 'drop');
	const aim = records.findLast((r) => r.kind === 'place')?.aim;
	const at = (box) => (box ? `x ${box.x}, y ${box.y}, height ${box.height}` : 'none');
	lines.push('', `Drop caret at the drop: ${at(drop?.caret)}; the aim word: ${at(aim)}`);
	const imports = records.filter((r) => r.kind === 'import');
	lines.push(
		'',
		`Imports: ${imports.map((r) => `${r.mimeType} ${r.name} ${r.bytes} B`).join('; ') || 'none'}`
	);
	const docs = records.filter((r) => r.kind === 'doc');
	lines.push('', 'Document after:', '', '```', docs.at(-1)?.text ?? '(never reported)', '```', '');
}

const out = lines.join('\n');
console.log(out);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out + '\n');
