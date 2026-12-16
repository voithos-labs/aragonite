// G4.512: cutting a write to its smallest changes is linear: each line is keyed at most once and
// each line pair trimmed once, a key in a 1 MB list keys no line, and a write works out its own
// changes only while something reads them.
// Miss-analysis: a new cost on the commit path; the plan's search had a step budget, lean has a count.
import { describe, expect, it } from 'vitest';
import { smallestChanges } from '#lib/tree-operations/byte-changes.js';
import { changeCuts } from '#lib/perf/instruments.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { generateFixture } from '../perf/fixtures/generate';

const masked = (line: string) => line.replace(/^(\W*)\d{1,9}(?=[.)])/, '$1#');

/** `smallestChanges` of the whole of `before` turned into `after`, with its keys and trims counted. */
function counted(before: string, after: string) {
	let keys = 0;
	changeCuts.pairsTrimmed = 0;
	const key = (line: string) => (keys++, masked(line));
	const changes = smallestChanges(before, { from: 0, to: before.length, insert: after }, null, key);
	return { changes, keys, trims: changeCuts.pairsTrimmed };
}

const ordered = (n: number) =>
	Array.from({ length: n }, (_, i) => `${i + 1}. item ${i}\n`).join('');

describe('G4.512 the smallest changes cost', () => {
	it('keys each line of an ordered Enter at 5,000 items at most once', () => {
		const before = ordered(5000);
		const after =
			'1. item 0\n2. \n' +
			ordered(5000)
				.slice('1. item 0\n'.length)
				.replace(/^\d+/gm, (n) => `${Number(n) + 1}`);
		const { changes, keys, trims } = counted(before, after);

		expect(keys).toBeLessThanOrEqual(5000 + 5001);
		expect(trims).toBeLessThanOrEqual(5001);
		expect(changes[0]).toEqual({ from: 10, to: 10, insert: '2. \n' });
	});

	it('keys no line for a key in a 1 MB list, and trims one pair', () => {
		const before = generateFixture('giant-single-list', 1_000_000);
		const at = before.indexOf('\n') - 1;
		const after = before.slice(0, at) + 'x' + before.slice(at);
		const { changes, keys, trims } = counted(before, after);

		expect([keys, trims]).toEqual([0, 1]);
		expect(changes).toEqual([{ from: at, to: at, insert: 'x' }]);
	});
});

describe('G4.512 a write works out its own changes only while they are read', () => {
	it('asks `exact` of a splice no one hears never, and once of one heard', async () => {
		const harness = makeEditorActionsDeps('a\n\nb\n');
		const controller = createUndoController(harness.deps);
		let asked = 0;
		const splice = (from: number, insert: string) =>
			controller.commitSource({
				changes: [{ from, to: from + 1, insert }],
				exact: () => (asked++, [{ from, to: from + 1, insert }]),
				caret: { at: from, holds: 'text' },
				op: { kind: 'delete', detail: { crossBlock: true } },
				snapshot: { path: docPathFrom([0]), offset: 0 }
			});

		await splice(0, 'A');
		expect(asked).toBe(0);
		harness.deps.starts.follow({
			heard: () => {},
			readsBefore: () => false,
			readsChanges: () => true
		});
		await splice(3, 'B');
		expect(asked).toBe(1);
	});
});
