// @vitest-environment jsdom
// The key that starts a typing run pushes an undo entry off the plain list the editor keeps of its
// top-level blocks, so it copies no block off the `$state` list, at 400 blocks as at 40.
// Miss-analysis: the pause before a run's first key was timed in a production page only, and no
// counter saw the push copy the whole list through the proxy on every run's first key.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '../support/warn-gate';

beforeAll(installLayoutStubs);
afterEach(async () => {
	disablePerfInstruments();
	await destroyMountedEditors();
});

/** What the first key of a run in block 5 copies, two runs typed before it. */
async function runStartCopies(n: number) {
	const source = Array.from({ length: n }, (_, i) => `line ${i}\n`).join('\n');
	const m = mountEditor({ source });
	await m.settle();
	typeInto(surfaceAt(m, [1]), 'line 1x');
	await m.settle();
	typeInto(surfaceAt(m, [3]), 'line 3x');
	await m.settle();
	resetPerfInstruments();
	enablePerfInstruments();
	typeInto(surfaceAt(m, [5]), 'line 5x');
	await m.settle();
	const { topListCopied, snapshotCount } = perfSnapshot();
	disablePerfInstruments();
	expect(m.source()).toContain('line 5x');
	return { topListCopied, snapshotCount };
}

describe('the first key of a typing run', () => {
	it('pushes its entry with no block copied off the live list, at 40 blocks as at 400', async () => {
		expect(await runStartCopies(40)).toEqual({ topListCopied: 0, snapshotCount: 1 });
		expect(await runStartCopies(400)).toEqual({ topListCopied: 0, snapshotCount: 1 });
		expect(takeDevWarns()).toEqual([]);
	});
});
