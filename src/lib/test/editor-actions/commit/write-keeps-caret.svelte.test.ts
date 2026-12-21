// @vitest-environment jsdom
// A write that keeps the caret (a peer's, a host draft with none named) keeps the person's whole
// selection, mapped through its bytes; a second byte splice landing before the first one's caret
// is placed maps that caret and puts it down itself.
// Miss-analysis: every caret row ran one write at a time, so none landed a write between another
// write's bytes and its caret, and a held selection was only ever asked of a caret.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

async function mounted(source: string) {
	const editor = await mountSettled<EditorTestSurface>({
		source,
		presentationMode: 'source',
		plugins: SYNTAX_PLUGINS
	});
	return { editor, handle: editor.instance as unknown as EditorInstance };
}

const point = (path: number[], offset: number) => ({ path, offset });

describe('two peer writes in one task', () => {
	it.each([
		['a paragraph', 'one\n\ntwo\n', [1], 'two', 2],
		['a nested list item', 'x\n\n- a\n  - two\n', [1, 0, 1, 0, 0], 'two', 2]
	])('put the caret in %s where both leave it', async (_, source, path, word, offset) => {
		const { editor, handle } = await mounted(source);
		placeCaret(surfaceAt(editor, path), offset);
		await editor.settle();
		const at = source.indexOf(word);
		handle.applyChanges([{ from: at, to: at, insert: 'A' }]);
		handle.applyChanges([{ from: at + 1, to: at + 1, insert: 'B' }]);
		await editor.settle();
		expect(editor.source()).toBe(source.replace(word, `AB${word}`));
		expect(editor.instance.__test.getPathSelection()?.focus).toEqual(point(path, offset + 2));
	});
});

describe("a host draft made from a write's edit", () => {
	it("puts that write's caret down where the draft leaves it", async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		placeCaret(surfaceAt(editor, [1]), 1);
		await editor.settle();
		let fired = false;
		handle.on('edit', (e) => {
			if (fired || e.op !== 'input') return;
			fired = true;
			void handle.edit().replace({ from: 0, to: 0 }, 'XXXX').commit();
		});
		await editor.instance.__test.spliceSource(
			'one\n\ntwX\n',
			{ at: 8, holds: 'text' },
			{ kind: 'input' }
		);
		await editor.settle();
		expect(editor.source()).toBe('XXXXone\n\ntwX\n');
		expect(editor.instance.__test.getPathSelection()?.focus).toEqual(point([1], 3));
	});
});

describe("a peer write keeps the person's selection", () => {
	it.each([
		['forward, across blocks', { anchor: 1, head: 7 }, 0, 'XX', [point([0], 3), point([1], 2)]],
		['backward, across blocks', { anchor: 7, head: 1 }, 0, 'XX', [point([1], 2), point([0], 3)]],
		['with text written inside it', { anchor: 5, head: 7 }, 6, 'X', [point([1], 0), point([1], 3)]],
		[
			'with text written at its end',
			{ anchor: 5, head: 7 },
			7,
			'X',
			[point([1], 0), point([1], 2)]
		],
		[
			'with text written at its start',
			{ anchor: 5, head: 7 },
			5,
			'X',
			[point([1], 1), point([1], 3)]
		]
	])('%s', async (_, selection, at, insert, [anchor, focus]) => {
		const { editor, handle } = await mounted('one\n\ntwo\n');
		await handle.select(selection);
		await editor.settle();
		handle.applyChanges([{ from: at, to: at, insert }]);
		await editor.settle();
		expect(editor.instance.__test.getPathSelection()).toEqual({ anchor, focus });
	});
});
