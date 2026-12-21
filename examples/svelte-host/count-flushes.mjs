// Copies the packed tarballs in <from> to <to>, with the core's `rendered()` counting its calls and
// the ones whose flush changed the DOM, on `window.__rendered`: `node count-flushes.mjs <from> <to>`.
import { execSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [from, to] = process.argv.slice(2).map((dir) => path.resolve(dir));
const COUNTED = `import { flushSync } from 'svelte';
export async function rendered() {
	await Promise.resolve();
	const w = typeof window === 'undefined' ? null : (window.__rendered ??= { calls: 0, effective: 0, observer: null });
	if (w && !w.observer) {
		w.observer = new MutationObserver(() => {});
		w.observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
	}
	w?.observer.takeRecords();
	flushSync();
	if (w) {
		w.calls++;
		if (w.observer.takeRecords().length > 0) w.effective++;
	}
}
`;
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
const core = readdirSync(to).find((f) => /^voithos-labs-aragonite-\d/.test(f));
if (!core) throw new Error(`no core tarball in ${from}`);
const work = mkdtempSync(path.join(tmpdir(), 'count-flushes-'));
execSync(`tar -xzf "${path.join(to, core)}" -C "${work}"`);
writeFileSync(path.join(work, 'package/dist/rendered.js'), COUNTED);
execSync(`tar -czf "${path.join(to, core)}" -C "${work}" package`);
rmSync(work, { recursive: true, force: true });
console.log(`count-flushes: ${core} in ${to}`);
