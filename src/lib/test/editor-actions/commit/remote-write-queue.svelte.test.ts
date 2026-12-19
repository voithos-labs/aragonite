// @vitest-environment jsdom
// A peer's change made while the editor holds (a local write's `edit` and landing, an undo's
// install) waits and lands after it, in call order; one made while a write is open throws.
// Miss-analysis: every remote-write row called from an idle editor, never from its own events.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { EditInfo } from '#lib/editor-events.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { dispatchKey } from '#lib/test/harness/settle.js';
import { takeDevWarns, takeDevWarnsOf } from '#lib/test/support/warn-gate.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';
import { tagsMenu } from '#lib/test/harness/tags-menu.js';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

const PEER = { peer: 'one' };

async function mounted(source: string) {
	const editor = await mountSettled<EditorTestSurface>({
		source,
		presentationMode: 'source',
		plugins: SYNTAX_PLUGINS
	});
	return { editor, handle: editor.instance as unknown as EditorInstance };
}

/** Runs `then` once, from the first local `edit`, then records every `edit` heard after it. */
function onFirstLocalEdit(handle: EditorInstance, then: (e: EditInfo) => void) {
	const heard: string[] = [];
	let fired = false;
	handle.on('edit', (e) => {
		if (fired || e.origin !== undefined) return;
		fired = true;
		then(e);
	});
	handle.on('edit', (e) => heard.push(e.op));
	return heard;
}

describe("a peer's change made from a local write's edit", () => {
	it('is heard after it by a later listener, and lands after its caret', async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		const heard = onFirstLocalEdit(handle, () =>
			handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }], { origin: PEER })
		);
		await handle.edit().replace({ from: 8, to: 8 }, 'Q').commit({ caret: 9 });
		await editor.settle();
		expect([heard, editor.source()]).toEqual([['replaceBlock', 'applyChanges'], 'XXone\n\ntwoQ\n']);
		expect(editor.instance.__test.getPathSelection()?.focus).toEqual({ path: [1], offset: 4 });
	});

	it('waits for the caret of a split it hears, which lands in the block the split made', async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		const el = surfaceAt(editor, [1]);
		placeCaret(el, 3);
		await editor.settle();
		const heard = onFirstLocalEdit(handle, () =>
			handle.applyChanges([{ from: 0, to: 0, insert: 'X\n\n' }], { origin: PEER })
		);
		dispatchKey(el, { key: 'Enter' });
		await editor.settle();
		expect([heard.slice(-1), editor.source()]).toEqual([['applyChanges'], 'X\n\none\n\ntwo\n\n\n']);
		expect(editor.instance.__test.getPathSelection()?.focus).toEqual({ path: [3], offset: 0 });
	});

	// As with the draft above, a later listener hears the writes made from an earlier one first.
	it('lands before a caret menu opened from the same listener types its trigger', async () => {
		const tags = tagsMenu(['one']);
		const editor = await mountSettled<EditorTestSurface>({
			source: 'one\n\ntwo\n',
			presentationMode: 'source',
			plugins: [...SYNTAX_PLUGINS, tags.plugin]
		});
		const handle = editor.instance as unknown as EditorInstance;
		placeCaret(surfaceAt(editor, [1]), 3);
		await editor.settle();
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }], { origin: PEER });
			handle.openMenu(tags.menu);
		});
		await handle.edit().replace({ from: 0, to: 0 }, 'L').commit();
		await editor.settle();
		expect([heard, editor.source()]).toEqual([
			['applyChanges', 'updateContent', 'replaceBlock'],
			'XXLone\n\ntwo#\n'
		]);
	});

	it('lands each call in call order, checked against the bytes the ones before leave', async () => {
		const { editor, handle } = await mounted('one\n');
		const thrown: unknown[] = [];
		onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'AB' }], { origin: PEER });
			handle.applyChanges([{ from: 6, to: 6, insert: 'C' }], { origin: PEER });
			try {
				handle.applyChanges([{ from: 9, to: 9, insert: 'D' }]);
			} catch (err) {
				thrown.push(err);
			}
		});
		await handle.edit().replace({ from: 3, to: 3 }, '!').commit();
		await editor.settle();
		expect([editor.source(), thrown.length]).toEqual(['ABone!C\n', 1]);
	});

	it('is dropped, with nothing heard, by a load made from the same listener', async () => {
		const { editor, handle } = await mounted('one\n');
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }], { origin: PEER });
			handle.load('fresh\n');
		});
		await handle.edit().replace({ from: 0, to: 0 }, 'L').commit();
		await editor.settle();
		expect([heard, editor.source()]).toEqual([['replaceBlock'], 'fresh\n']);
	});

	it('lands nothing, and reports nothing, once the editor unmounts while it waits', async () => {
		const { editor, handle } = await mounted('one\n');
		const errors: unknown[] = [];
		handle.on('error', (e) => errors.push(e));
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }], { origin: PEER });
			void editor.destroy();
		});
		await handle.edit().replace({ from: 0, to: 0 }, 'L').commit();
		await editor.settle();
		expect([heard, errors, handle.doc.text]).toEqual([['replaceBlock'], [], 'Lone\n']);
	});

	// A write made from an earlier listener is heard first by every later one (the host sentence's limit).
	it('lands before a host draft made from the same listener reads the document', async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }], { origin: PEER });
			void handle.edit().replace({ from: 0, to: 0 }, 'D').commit();
		});
		await handle.edit().replace({ from: 8, to: 8 }, 'Q').commit();
		await editor.settle();
		expect([heard, editor.source()]).toEqual([
			['applyChanges', 'replaceBlock', 'replaceBlock'],
			'XXDone\n\ntwoQ\n'
		]);
	});
});

describe("a peer's change made from another peer change's edit", () => {
	it('is heard after it by every later listener', async () => {
		const { editor, handle } = await mounted('one\n');
		let fired = false;
		handle.on('edit', () => {
			if (fired) return;
			fired = true;
			handle.applyChanges([{ from: 0, to: 0, insert: 'B' }], { origin: PEER });
		});
		const heard: string[] = [];
		handle.on('edit', (e) => heard.push(e.changes.map((c) => c.insert).join()));
		handle.applyChanges([{ from: 3, to: 3, insert: 'A' }], { origin: PEER });
		await editor.settle();
		expect([heard, editor.source()]).toEqual([['A', 'B'], 'BoneA\n']);
	});
});

describe("a peer's change made from an undo's edit", () => {
	it('waits for the restore, then lands', async () => {
		const { editor, handle } = await mounted('one\n');
		await handle.edit().replace({ from: 0, to: 3 }, 'ONE').commit();
		await editor.settle();
		const heard = onFirstLocalEdit(handle, () =>
			handle.applyChanges([{ from: 3, to: 3, insert: '!' }], { origin: PEER })
		);
		handle.run('history.undo');
		await editor.settle();
		expect([heard, editor.source()]).toEqual([['undo', 'applyChanges'], 'one!\n']);
	});

	it('is still waiting when a second undo starts from that edit, which the dev check names', async () => {
		const { editor, handle } = await mounted('one\n');
		await handle.edit().replace({ from: 0, to: 0 }, 'A').commit();
		await handle.edit().replace({ from: 0, to: 0 }, 'B').commit();
		await editor.settle();
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 0, to: 0, insert: 'P' }], { origin: PEER });
			handle.run('history.undo');
		});
		handle.run('history.undo');
		await editor.settle();
		expect(heard).toEqual(['undo', 'undo', 'applyChanges']);
		expect(takeDevWarnsOf('invariant:edit-while-peer-waits')).toHaveLength(1);
		expect(editor.source()).toBe('Pone\n');
	});

	it('is dropped and reported when that second undo leaves it no bytes to land on', async () => {
		const { editor, handle } = await mounted('one\n');
		await handle.edit().replace({ from: 0, to: 0 }, 'A').commit();
		await handle.edit().replace({ from: 0, to: 0 }, 'B').commit();
		await editor.settle();
		const errors: unknown[] = [];
		handle.on('error', (e) => errors.push(e));
		const heard = onFirstLocalEdit(handle, () => {
			handle.applyChanges([{ from: 5, to: 5, insert: '!' }], { origin: PEER });
			handle.run('history.undo');
		});
		handle.run('history.undo');
		await editor.settle();
		expect([heard, errors.length, editor.source()]).toEqual([['undo', 'undo'], 1, 'one\n']);
		expect(takeDevWarnsOf('invariant:edit-while-peer-waits')).toHaveLength(1);
	});
});

describe('a call while a write is open', () => {
	it("throws at the call from a selection listener, and the person's write still lands", async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		await handle.select({ anchor: 1, head: 7 });
		await editor.settle();
		const thrown: unknown[] = [];
		const heard: string[] = [];
		const off = handle.on('selection', () => {
			off();
			try {
				handle.applyChanges([{ from: 0, to: 0, insert: 'X' }]);
			} catch (err) {
				thrown.push(err);
			}
		});
		handle.on('edit', (e) => heard.push(e.op));
		await handle.edit().replace({ from: 1, to: 7 }, '').commit({ caret: 1 });
		await editor.settle();
		expect(thrown).toHaveLength(1);
		expect([heard, editor.source()]).toEqual([['replaceBlock'], 'oo\n']);
	});
});
