// @vitest-environment jsdom
// Once a peer has written, an undo takes back only the editor's own step: the peer's text stays,
// redo puts the step back around it, and a load returns the editor to its snapshots.
// Miss-analysis: every undo row ran in an editor nobody else wrote to, so none asked what an undo
// does to a peer's text.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { Change } from '#lib/core/change.js';
import type { EditInfo } from '#lib/editor-events.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	surfaceAt,
	typeInto,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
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
	const settled = async <T>(write: () => T) => {
		const out = write();
		await editor.settle();
		return out;
	};
	return {
		editor,
		handle,
		/** The person's own step: one draft, one undo entry. */
		own: (from: number, to: number, insert: string) =>
			settled(() => handle.edit().replace({ from, to }, insert).commit()),
		peer: (changes: Change[]) => settled(() => handle.applyChanges(changes, { origin: PEER })),
		undo: () => settled(() => handle.run('history.undo')),
		redo: () => settled(() => handle.run('history.redo')),
		stacks: () => editor.instance.__test.getUndoStack()
	};
}

const text = (m: { editor: MountedEditor }) => m.editor.source();

describe('an undo once a peer has written', () => {
	it("takes back the person's text and keeps a peer's text written inside it", async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abc');
		await m.peer([{ from: 5, to: 5, insert: 'P' }]);
		await m.undo();
		expect(text(m)).toBe('oneP\n');
	});

	it("brings deleted text back after a peer's insert at the same place", async () => {
		const m = await mounted('one two\n');
		await m.own(3, 7, '');
		await m.peer([{ from: 3, to: 3, insert: 'P' }]);
		await m.undo();
		expect(text(m)).toBe('oneP two\n');
	});

	it('reaches every entry on the stack, each past the peer', async () => {
		const m = await mounted('one\n\ntwo\n');
		await m.own(3, 3, 'A');
		await m.own(9, 9, 'B');
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		await m.undo();
		await m.undo();
		expect(text(m)).toBe('Pone\n\ntwo\n');
	});

	it('is heard as one edit with no origin, naming the bytes it changed', async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abc');
		await m.peer([{ from: 5, to: 5, insert: 'P' }]);
		const heard: EditInfo[] = [];
		const off = m.handle.on('edit', (e) => heard.push(e));
		await m.undo();
		off();
		expect(heard.map((e) => [e.op, e.origin, e.changes])).toEqual([
			[
				'undo',
				undefined,
				[
					{ from: 3, to: 5, insert: '' },
					{ from: 6, to: 7, insert: '' }
				]
			]
		]);
	});
});

describe('a redo once a peer has written', () => {
	it("puts the step back around a peer's write made after the undo", async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abc');
		await m.undo();
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		await m.redo();
		expect(text(m)).toBe('Poneabc\n');
	});

	it("survives a peer's write, and a local step still clears it", async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abc');
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		await m.undo();
		await m.peer([{ from: 0, to: 0, insert: 'Q' }]);
		expect(m.handle.can('history.redo')).toBe(true);
		await m.own(0, 0, 'L');
		expect(m.handle.can('history.redo')).toBe(false);
	});

	it('then an undo again takes the step back once more', async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abc');
		await m.peer([{ from: 4, to: 4, insert: 'P' }]);
		await m.undo();
		await m.redo();
		await m.undo();
		expect(text(m)).toBe('oneP\n');
	});
});

describe('the snapshot route', () => {
	it("installs a step's own snapshot while no peer has written since it", async () => {
		const m = await mounted('one\n\ntwo\n');
		await m.own(3, 3, 'A');
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		await m.own(10, 10, 'B');
		const { snapshot } = m.stacks().undo.at(-1)!;
		await m.undo();
		expect(text(m)).toBe('PoneA\n\ntwo\n');
		expect(m.editor.instance.__test.getDocument().children[1]).toBe(snapshot.children[1]);
	});

	it('is the only one again after a load: no entry keeps a trail', async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'A');
		await m.peer([{ from: 0, to: 0, insert: 'P' }]);
		expect(m.stacks().undo[0].trail).toBeDefined();
		m.handle.load('two\n');
		await m.own(3, 3, 'B');
		await m.peer([{ from: 0, to: 0, insert: 'Q' }]);
		m.handle.load('three\n');
		await m.own(5, 5, 'C');
		expect(m.stacks().undo.map((entry) => entry.trail)).toEqual([undefined]);
		await m.undo();
		expect(text(m)).toBe('three\n');
	});
});

// A peer's write may arrive as one composed set of changes, which places restored text after all
// of it at a tie rather than between its pieces; either way nothing of the peer's is taken.
describe("a peer's composed write", () => {
	it("keeps the peer's letters and drops what it deleted when it is several writes in one", async () => {
		const m = await mounted('one\n');
		await m.own(3, 3, 'abcd');
		await m.peer([
			{ from: 4, to: 4, insert: 'P' },
			{ from: 5, to: 6, insert: '' }
		]);
		expect(text(m)).toBe('oneaPbd\n');
		await m.undo();
		expect(text(m)).toBe('oneP\n');
	});

	it("brings the person's deleted text back through another editor's undo of a burst", async () => {
		const a = await mounted('one\n');
		const b = await mounted('one\n');
		const RELAY = {};
		for (const [from, to] of [
			[a, b],
			[b, a]
		])
			from.handle.on('edit', (e) => {
				if (e.origin !== RELAY) to.handle.applyChanges(e.changes, { origin: RELAY });
			});
		await b.own(1, 2, '');
		typeInto(surfaceAt(a.editor, [0]), 'oQe');
		await a.editor.settle();
		typeInto(surfaceAt(a.editor, [0]), 'oQRe');
		await a.editor.settle();
		await a.undo();
		expect(text(b)).toBe('oe\n');
		await b.undo();
		expect([text(a), text(b)]).toEqual(['one\n', 'one\n']);
	});
});
