// @vitest-environment jsdom
// An undo entry holds the plain array the editor's top-level id list was last set from, shared and
// never written in place: a push copies nothing, and no entry pins the `$state` proxy's signals.
// Miss-analysis: the snapshot cost was timed only in a production page; no test asked whether a
// push copied the ids through the `$state` proxy, which costs a trap per block.
import { types } from 'node:util';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { endTypingBatchesForTests } from '#lib/editor-actions/commit/text-batch.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const SOURCE = 'one\n\ntwo\n\nthree\n';

describe("the editor's top-level id list", () => {
	it('is plain and shared with the entry each push makes, through a split and its undo', async () => {
		const m = mountEditor<EditorTestSurface>({ source: SOURCE });
		await m.settle();
		const surface = m.instance.__test;
		const newest = () => surface.getUndoStack().undo.at(-1)!;
		expect(types.isProxy(surface.getBlockIds()), 'after mount').toBe(false);

		typeInto(surfaceAt(m, [0]), 'onex');
		await m.settle();
		endTypingBatchesForTests();
		expect(newest().blockIds, 'a typing push').toBe(surface.getBlockIds());

		await pressHardwareKey(surfaceAt(m, [1]), { key: 'Enter' });
		await m.settle();
		expect(types.isProxy(surface.getBlockIds()), 'after a split').toBe(false);
		expect(surface.getBlockIds()).toHaveLength(4);

		m.instance.run('history.undo');
		await m.settle();
		expect(types.isProxy(surface.getBlockIds()), 'after an undo').toBe(false);
		expect(surface.getBlockIds()).toHaveLength(3);
	});
});
