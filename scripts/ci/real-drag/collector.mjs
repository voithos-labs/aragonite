// The collector for the harness page's drag log (`src/routes/test/editor/drag-log.ts`), run by
// `real-file-drag.yml`. A page opened with `?dragLog=http://127.0.0.1:<port>/log?run=<name>` posts
// each record here; the records land in `<dir>/<name>.jsonl`, and `GET /place?run=<name>` answers
// the newest place record, for the script that aims the drag.
//
//   node scripts/ci/real-drag/collector.mjs <port> <dir>
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const [port = '5700', dir = 'drag-log'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const places = new Map();

const runOf = (url) => (url.searchParams.get('run') ?? 'run').replace(/[^\w-]/g, '_');

createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://collector');
	// A beacon from another origin sends no preflight, but its answer is still read as CORS.
	res.setHeader('Access-Control-Allow-Origin', '*');
	if (req.method === 'POST' && url.pathname === '/log') {
		let body = '';
		req.on('data', (chunk) => (body += chunk));
		req.on('end', () => {
			const run = runOf(url);
			let record;
			try {
				record = { at: Date.now(), ...JSON.parse(body) };
			} catch {
				record = { at: Date.now(), kind: 'unreadable', body };
			}
			appendFileSync(path.join(dir, `${run}.jsonl`), JSON.stringify(record) + '\n');
			if (record.kind === 'place') places.set(run, record);
			res.end('ok');
		});
		return;
	}
	if (req.method === 'GET' && url.pathname === '/place') {
		const place = places.get(runOf(url));
		res.statusCode = place ? 200 : 404;
		res.end(place ? JSON.stringify(place) : 'none yet');
		return;
	}
	res.statusCode = 404;
	res.end();
}).listen(Number(port), '127.0.0.1', () =>
	console.log(`drag log collector on ${port}, into ${dir}`)
);
