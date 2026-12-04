// @vitest-environment jsdom
// The key that starts a typing run pushes an undo entry off the plain list the editor keeps of its
// top-level blocks, so it copies no block off the `$state` list, at 400 blocks as at 40, after a
// run, an Enter, a join, a paste or an undo.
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
	placeCaret,
	surfaceAt,
	typeInto,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { dispatchPaste, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { takeDevWarns } from '../support/warn-gate';

beforeAll(installLayoutStubs);
afterEach(async () => {
	disablePerfInstruments();
	await destroyMountedEditors();
});

async function press(m: MountedEditor, path: number[], offset: number, key: string) {
	const el = surfaceAt(m, path);
	placeCaret(el, offset);
	await pressHardwareKey(el, { key });
	await m.settle();
}

/** What comes between the run in block 1 and the run whose first key is counted. */
const BETWEEN: [string, (m: MountedEditor) => Promise<void>][] = [
	['a second run', async (m) => typeInto(surfaceAt(m, [3]), 'line 3x')],
	['Enter mid-paragraph', (m) => press(m, [3], 2, 'Enter')],
	['Backspace joining two paragraphs', (m) => press(m, [3], 0, 'Backspace')],
	[
		'a paste of two paragraphs',
		async (m) => {
			const el = surfaceAt(m, [3]);
			placeCaret(el, 2);
			dispatchPaste(el, 'p\n\nq');
		}
	],
	['an undo', async (m) => void m.instance.run('history.undo')]
];

/** What the first key of a run near the end copies off the live list, `between` done before it. */
async function runStartCopies(n: number, between: (m: MountedEditor) => Promise<void>) {
	const source = Array.from({ length: n }, (_, i) => `line ${i}\n`).join('\n');
	const m = mountEditor({ source });
	await m.settle();
	typeInto(surfaceAt(m, [1]), 'line 1x');
	await m.settle();
	await between(m);
	await m.settle();
	resetPerfInstruments();
	enablePerfInstruments();
	typeInto(surfaceAt(m, [5]), `line 5x`);
	await m.settle();
	const { topListCopied, snapshotCount } = perfSnapshot();
	disablePerfInstruments();
	expect(m.source()).toContain(`line 5x`);
	return { topListCopied, snapshotCount };
}

describe('the first key of a typing run', () => {
	it.each(BETWEEN)(
		'copies no block off the live list after %s, at 40 blocks as at 400',
		async (_, between) => {
			expect(await runStartCopies(40, between)).toEqual({ topListCopied: 0, snapshotCount: 1 });
			expect(await runStartCopies(400, between)).toEqual({ topListCopied: 0, snapshotCount: 1 });
			expect(takeDevWarns()).toEqual([]);
		}
	);
});
