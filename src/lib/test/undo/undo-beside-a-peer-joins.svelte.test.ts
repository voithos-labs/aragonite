// @vitest-environment jsdom
// Once a peer has written, each write the editor makes goes into the entry it joins: a typing burst
// a peer wrote into, a draft's step, a write made from another's `edit`, and an undo asked while a
// peer's change waits all still take back exactly the person's own text.
// Miss-analysis: no undo row had a peer write between two writes of one entry, so none asked
// whether the later write was kept in that entry's bytes.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { Change } from '#lib/core/change.js';
import type { EditInfo } from '#lib/editor-events.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns, takeDevWarnsOf } from '#lib/test/support/warn-gate.js';
import { SYNTAX_PLUGINS } from '../behavior/corpus';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

const PEER = { peer: true };

async function mounted(source: string) {
	const editor = await mountSettled<EditorTestSurface>({ source, plugins: SYNTAX_PLUGINS });
	const handle = editor.instance as unknown as EditorInstance;
	const settled = async (write: () => unknown) => {
		write();
		await editor.settle();
	};
	return {
		editor,
		handle,
		/** The first block's text after a key typed in it, as the browser leaves it. */
		type: (text: string) => settled(() => typeInto(surfaceAt(editor, [0]), text)),
		peer: (changes: Change[]) => settled(() => handle.applyChanges(changes, { origin: PEER })),
		undo: () => settled(() => handle.run('history.undo')),
		redo: () => settled(() => handle.run('history.redo'))
	};
}

/** Calls `then` from the first `edit` the editor itself announces, and lists each op heard. */
function onFirstLocalEdit(handle: EditorInstance, then: (e: EditInfo) => void): string[] {
	const heard: string[] = [];
	let done = false;
	handle.on('edit', (e) => {
		heard.push(e.op);
		if (done || e.origin !== undefined) return;
		done = true;
		then(e);
	});
	return heard;
}

describe('a typing burst a peer wrote into', () => {
	it('is one step: its keys on both sides of the peer go, the peer stays, and redo returns', async () => {
		const m = await mounted('one\n');
		await m.type('oneab');
		await m.peer([{ from: 4, to: 4, insert: 'P' }]);
		await m.type('oneaPbcd');
		await m.undo();
		expect(m.editor.source()).toBe('oneP\n');
		expect(m.handle.can('history.undo')).toBe(false);
		await m.redo();
		expect(m.editor.source()).toBe('oneaPbcd\n');
	});

	it('is no step when its keys took back what they typed', async () => {
		const m = await mounted('one\n');
		await m.type('onea');
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		await m.type('Pone');
		expect(m.handle.can('history.undo')).toBe(false);
	});
});

describe("a draft's step a peer wrote into", () => {
	it("goes whole, and the peer's write made from its first commit stays", async () => {
		const m = await mounted('one\n');
		placeCaret(surfaceAt(m.editor, [0]), 3);
		onFirstLocalEdit(m.handle, () =>
			m.handle.applyChanges([{ from: 0, to: 0, insert: 'P' }], { origin: PEER })
		);
		await m.handle.edit().replace({ from: 3, to: 3 }, '!').insertBelow('two').commit();
		await m.editor.settle();
		expect(m.editor.source()).toBe('Pone!\n\ntwo\n');
		await m.undo();
		expect(m.editor.source()).toBe('Pone\n');
	});
});

describe('a write made from inside an edit listener', () => {
	it('is kept as its own step in write order, whichever listener made it', async () => {
		const m = await mounted('one\n');
		onFirstLocalEdit(
			m.handle,
			() => void m.handle.edit().replace({ from: 0, to: 0 }, 'X').commit()
		);
		const relayed: string[] = [];
		m.handle.on('edit', (e) => relayed.push(e.changes.map((c) => c.insert).join()));
		await m.handle.edit().replace({ from: 3, to: 3 }, 'abc').commit();
		await m.editor.settle();
		await m.peer([{ from: 5, to: 5, insert: 'P' }]);
		await m.undo();
		expect(m.editor.source()).toBe('oneaPbc\n');
		await m.undo();
		expect(m.editor.source()).toBe('oneP\n');
		expect(relayed.slice(0, 2)).toEqual(['X', 'abc']);
	});
});

describe("an undo and a peer's waiting change", () => {
	it('lands the change first when the undo is asked from an edit listener', async () => {
		const m = await mounted('one\n');
		const heard = onFirstLocalEdit(m.handle, () => {
			m.handle.applyChanges([{ from: 0, to: 0, insert: 'P' }], { origin: PEER });
			m.handle.run('history.undo');
		});
		await m.handle.edit().replace({ from: 3, to: 3 }, 'abc').commit();
		await m.editor.settle();
		expect([heard, m.editor.source()]).toEqual([
			['replaceBlock', 'applyChanges', 'undo'],
			'Pone\n'
		]);
	});

	it("maps a change made from the undo's own edit into the next undo and the redo", async () => {
		const m = await mounted('one\n');
		await m.handle.edit().replace({ from: 0, to: 0 }, 'A').commit();
		await m.handle.edit().replace({ from: 4, to: 4 }, 'B').commit();
		await m.peer([{ from: 2, to: 2, insert: 'X' }]);
		const heard = onFirstLocalEdit(m.handle, () =>
			m.handle.applyChanges([{ from: 0, to: 0, insert: 'P' }], { origin: PEER })
		);
		await m.undo();
		expect([heard, m.editor.source()]).toEqual([['undo', 'applyChanges'], 'PAoXne\n']);
		await m.undo();
		expect(m.editor.source()).toBe('PoXne\n');
		await m.redo();
		await m.redo();
		expect(m.editor.source()).toBe('PAoXneB\n');
	});

	it('still lands a change waiting through a second undo started from the first one, as recorded', async () => {
		const m = await mounted('one\n');
		await m.handle.edit().replace({ from: 0, to: 0 }, 'A').commit();
		await m.handle.edit().replace({ from: 0, to: 0 }, 'B').commit();
		await m.peer([{ from: 5, to: 5, insert: 'X' }]);
		const heard = onFirstLocalEdit(m.handle, () => {
			m.handle.applyChanges([{ from: 0, to: 0, insert: 'P' }], { origin: PEER });
			m.handle.run('history.undo');
		});
		await m.undo();
		expect([heard, m.editor.source()]).toEqual([['undo', 'undo', 'applyChanges'], 'PoneX\n']);
		expect(takeDevWarnsOf('invariant:edit-while-peer-waits')).toHaveLength(1);
	});
});
