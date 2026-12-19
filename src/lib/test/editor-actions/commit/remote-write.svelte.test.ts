// @vitest-environment jsdom
// A remote write (`applyChanges`) lands exactly the bytes it is given, heard as one `edit` with its
// origin, with no undo entry, in reading mode too; a malformed call throws and writes nothing. A
// peer's bytes outside the editor's own form (an unclosed opener, a stranded break, an unended last
// line, a line feed for a CRLF) trip the dev checks holding the editor's own writes to that form, so
// those rows prove a remote write skips them; the tree's own checks stay on.
// Miss-analysis: no write route took bytes as given, so no row asked whether one could.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { Change } from '#lib/core/change.js';
import type { EditInfo } from '#lib/editor-events.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

const PEER = { peer: 'one' };

async function mounted(source: string, presentationMode: PresentationMode = 'source') {
	const editor = await mountSettled<EditorTestSurface>({
		source,
		presentationMode,
		plugins: SYNTAX_PLUGINS
	});
	return { editor, handle: editor.instance as unknown as EditorInstance };
}

/** `changes` applied as a peer's, the editor settled, and what its `edit` listener heard. */
async function applied(
	{ editor, handle }: { editor: MountedEditor<EditorTestSurface>; handle: EditorInstance },
	changes: Change[]
) {
	const heard: EditInfo[] = [];
	const off = handle.on('edit', (e) => heard.push(e));
	handle.applyChanges(changes, { origin: PEER });
	await editor.settle();
	off();
	return { text: editor.source(), heard };
}

describe('a remote write', () => {
	it('writes an opener exactly, with no closer under it', async () => {
		const { text } = await applied(await mounted('a\n\nb\n'), [
			{ from: 0, to: 0, insert: '```\n' }
		]);
		expect(text).toBe('```\na\n\nb\n');
	});

	it('is heard once, as applyChanges with its origin and the changes cut to what differs', async () => {
		const { text, heard } = await applied(await mounted('one\n\ntwo\n'), [
			{ from: 5, to: 9, insert: 'tWo\n' }
		]);
		expect(text).toBe('one\n\ntWo\n');
		expect(heard).toHaveLength(1);
		expect(heard[0].op).toBe('applyChanges');
		expect(heard[0].origin).toBe(PEER);
		expect(heard[0].changes).toEqual([{ from: 6, to: 7, insert: 'W' }]);
	});

	it("leaves a local write's origin unset", async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		const heard: EditInfo[] = [];
		handle.on('edit', (e) => heard.push(e));
		await handle.edit().replace({ from: 0, to: 0 }, 'Z').commit();
		await editor.settle();
		expect(heard.map((e) => e.origin)).toEqual([undefined]);
	});

	it("keeps the author's caret where a whole block was relayed for one letter", async () => {
		const m = await mounted('one\n\ntwo\n');
		placeCaret(surfaceAt(m.editor, [0]), 2);
		await applied(m, [{ from: 0, to: 5, insert: 'oXne\n\n' }]);
		const caret = { path: [0], offset: 3 };
		expect(m.editor.instance.__test.getPathSelection()).toEqual({ anchor: caret, focus: caret });
	});

	it('writes and announces nothing when its changes are the bytes already there', async () => {
		const { text, heard } = await applied(await mounted('one\n'), [
			{ from: 0, to: 3, insert: 'one' }
		]);
		expect(text).toBe('one\n');
		expect(heard).toEqual([]);
	});

	it('pushes no undo entry and keeps the redo stack', async () => {
		const m = await mounted('one\n\ntwo\n');
		const stacks = () => m.editor.instance.__test.getUndoStack();
		await m.handle.edit().replace({ from: 0, to: 3 }, 'ONE').commit();
		await m.editor.settle();
		m.editor.instance.run('history.undo');
		await m.editor.settle();
		expect([stacks().undo.length, stacks().redo.length]).toEqual([0, 1]);
		await applied(m, [{ from: 5, to: 5, insert: 'X' }]);
		expect([stacks().undo.length, stacks().redo.length]).toEqual([0, 1]);
	});

	it('lands in reading mode', async () => {
		const { text } = await applied(await mounted('one\n\ntwo\n', 'reading'), [
			{ from: 5, to: 5, insert: 'X' }
		]);
		expect(text).toBe('one\n\nXtwo\n');
	});

	it("moves an open draft's range past it", async () => {
		const m = await mounted('one\n\ntwo\n');
		const draft = m.handle.edit().replace({ from: 5, to: 8 }, 'TWO');
		await applied(m, [{ from: 0, to: 0, insert: 'XX' }]);
		expect(await draft.commit()).toEqual({ ok: true });
		expect(m.editor.source()).toBe('XXone\n\nTWO\n');
	});

	it('runs untracked inside a host effect, so the effect does not run again', async () => {
		const { editor, handle } = await mounted('one\n');
		let pass = $state(0);
		let runs = 0;
		const stop = $effect.root(() => {
			$effect(() => {
				runs++;
				if (pass === 1) handle.applyChanges([{ from: 0, to: 0, insert: 'Z' }]);
			});
		});
		flushSync();
		pass = 1;
		flushSync();
		await editor.settle();
		stop();
		expect([runs, editor.source()]).toEqual([2, 'Zone\n']);
	});
});

describe("a peer's bytes outside the editor's own form land as given", () => {
	it.each([
		['a stranded break', 'a\\\nb\n', [{ from: 3, to: 5, insert: '' }], 'a\\\n'],
		['an unended last line', 'a\n\nb\n', [{ from: 4, to: 5, insert: '' }], 'a\n\nb'],
		['a line feed for a CRLF', 'a\r\nb\r\n', [{ from: 1, to: 3, insert: '\n' }], 'a\nb\r\n'],
		['no text at all', 'a\n\nb\n', [{ from: 0, to: 5, insert: '' }], ''],
		['an empty quote', 'x\n\n> a\n', [{ from: 5, to: 6, insert: '' }], 'x\n\n> \n'],
		['an empty item', 'x\n\n- a\n', [{ from: 5, to: 6, insert: '' }], 'x\n\n- \n']
	])('%s', async (_, source, changes, expected) => {
		const m = await mounted(source);
		expect((await applied(m, changes)).text).toBe(expected);
		expect(m.editor.instance.__test.getBlockIds().length).toBeGreaterThan(0);
	});
});

describe('a malformed call', () => {
	it.each([
		['past the end', [{ from: 4, to: 5, insert: 'x' }]],
		['backwards', [{ from: 2, to: 1, insert: 'x' }]],
		[
			'out of order',
			[
				{ from: 2, to: 2, insert: 'x' },
				{ from: 1, to: 1, insert: 'y' }
			]
		],
		[
			'overlapping',
			[
				{ from: 0, to: 2, insert: 'x' },
				{ from: 1, to: 3, insert: 'y' }
			]
		],
		['not an integer', [{ from: 0.5, to: 1, insert: 'x' }]],
		['inside a CRLF pair', [{ from: 3, to: 3, insert: 'x' }]]
	])('throws and writes nothing: %s', async (_, changes) => {
		const { editor, handle } = await mounted('ab\r\n');
		const heard: EditInfo[] = [];
		handle.on('edit', (e) => heard.push(e));
		expect(() => handle.applyChanges(changes)).toThrow();
		await editor.settle();
		expect([editor.source(), heard]).toEqual(['ab\r\n', []]);
	});

	it('throws on a change splitting a surrogate pair', async () => {
		const { editor, handle } = await mounted('a😀\n');
		expect(() => handle.applyChanges([{ from: 2, to: 2, insert: 'x' }])).toThrow();
		expect(editor.source()).toBe('a😀\n');
	});
});
