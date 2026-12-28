// @vitest-environment jsdom
// A write that keeps the caret (a peer's, a host draft with none named) keeps the person's whole
// selection, mapped through its bytes; a second byte splice landing before the first one's caret
// is placed maps that caret and puts it down itself.
// Miss-analysis: every caret row ran one write at a time, so none landed a write between another
// write's bytes and its caret, and a held selection was only ever asked of a caret.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { createEditor } from '#lib/create-editor.js';
import type { EditorInstance } from '#lib/editor-props.js';
import { definePlugin, lineBlock } from '#lib/plugin.js';
import { rendered } from '#lib/rendered.js';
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

async function mounted(source: string, plugins = SYNTAX_PLUGINS) {
	const editor = await mountSettled<EditorTestSurface>({
		source,
		presentationMode: 'source',
		plugins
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

// Miss-analysis: every peer row handed over the bytes that changed, and none the whole document, the
// simplest way to call `applyChanges`.
describe('the whole document handed over for one edit', () => {
	it.each([
		['a letter before the caret', 'one two\n', 'oXne two\n', { anchor: 5, head: 5 }, 6, 6],
		['a letter after a selection', 'one two\n', 'one twoX\n', { anchor: 1, head: 3 }, 1, 3],
		['a list item above', '- a\n- b\n', '- new\n- a\n- b\n', { anchor: 7, head: 7 }, 13, 13],
		['CRLF', 'one\r\n\r\ntwo\r\n', 'oneX\r\n\r\ntwo\r\n', { anchor: 8, head: 8 }, 9, 9]
	])('keeps the caret or the selection: %s', async (_, source, next, selection, anchor, head) => {
		const { editor, handle } = await mounted(source);
		await handle.select(selection);
		await editor.settle();
		handle.applyChanges([{ from: 0, to: source.length, insert: next }]);
		await editor.settle();
		expect(editor.source()).toBe(next);
		expect(handle.selection).toMatchObject({ anchor, head });
	});

	it('takes a caret between two far edits to the end of what they replace', async () => {
		const { editor, handle } = await mounted('one two three\n');
		await handle.select({ anchor: 6, head: 6 });
		await editor.settle();
		handle.applyChanges([{ from: 0, to: 14, insert: 'one X two Y three\n' }]);
		await editor.settle();
		expect(handle.selection).toMatchObject({ anchor: 11, head: 11 });
	});

	it("takes back only the person's own typing afterwards", async () => {
		const { editor, handle } = await mounted('one two\n');
		await handle.edit().replace({ from: 0, to: 3 }, 'ONE').commit();
		handle.applyChanges([{ from: 0, to: 8, insert: 'ONE two three\n' }]);
		await editor.settle();
		editor.instance.run('history.undo');
		await editor.settle();
		expect(editor.source()).toBe('one two three\n');
	});
});

// Miss-analysis: "away" was asked of the page's own fields, and no row wrote beside a block whose
// editing surface is a form field, so the caret in an open diagram's source went to its end.
describe('a peer write into a box with a field of its own', () => {
	/** A note drawn as a field; `claims` says where its caret is, as a box's `focus` does. */
	const fielded = (claims: boolean) =>
		definePlugin({
			name: 'fielded',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({
				blocks: [
					lineBlock({
						name: 'note',
						label: 'Note',
						match: /^%%note (?<text>.*)$/,
						sample: '%%note hi',
						insert: { none: 'a test block type' },
						edit: 'box',
						draw(block) {
							const dom = document.createElement('div');
							const field = dom.appendChild(document.createElement('textarea'));
							field.value = block.text;
							const focus = {
								enter(at: object) {
									field.focus();
									if ('offset' in at) field.setSelectionRange(Number(at.offset), Number(at.offset));
								},
								offset: () => (document.activeElement === field ? field.selectionStart : null)
							};
							return {
								dom,
								update: (next) => ((field.value = next.text), true),
								...(claims && { focus })
							};
						}
					})
				]
			})
		});

	it.each([
		['that says where its caret is: the caret stays', '%%note abcd\n', true, 2],
		['that says so inside a quote: the caret stays', '> one\n>\n> %%note abcd\n', true, 2],
		// The browser's own answer to a field's new value: its end.
		[
			'that says nothing: the focus stays in the field',
			'%%note abcd\n',
			false,
			'%%note abcdX\n'.length
		]
	])('%s', async (_, source, claims, caret) => {
		const { editor, handle } = await mounted(source, [fielded(claims)]);
		const field = editor.target.querySelector('textarea')!;
		field.focus();
		field.setSelectionRange(2, 2);
		const at = source.indexOf('abcd') + 4;
		handle.applyChanges([{ from: at, to: at, insert: 'X' }]);
		await editor.settle();
		expect(field.value).toContain('abcdX');
		expect(field.selectionStart).toBe(caret);
		expect(document.activeElement).toBe(field);
	});

	it('beside a range held across blocks: the range stays held and the focus in the field', async () => {
		const { editor, handle } = await mounted('one\n\ntwo\n\n%%note abcd\n', [fielded(true)]);
		await handle.select({ anchor: 1, head: 7 });
		const field = editor.target.querySelector('textarea')!;
		field.focus();
		handle.applyChanges([{ from: 0, to: 0, insert: 'XX' }]);
		await editor.settle();
		expect(document.activeElement).toBe(field);
		expect(handle.selection).toMatchObject({ anchor: 3, head: 9 });
	});
});

// Miss-analysis: the rows left the editor for form fields, so none sat on a header's button.
it('a peer write leaves the focus on a button in the host’s header, and the range held', async () => {
	const header = document.createElement('div');
	const button = header.appendChild(document.createElement('button'));
	const target = document.body.appendChild(document.createElement('div'));
	const editor = createEditor(target, { source: 'one\n\ntwo\n', header });
	await rendered();
	await editor.select({ anchor: 1, head: 7 });
	button.focus();
	editor.applyChanges([{ from: 0, to: 0, insert: 'XX' }]);
	await rendered();
	await rendered();
	expect(document.activeElement).toBe(button);
	expect(editor.selection).toMatchObject({ anchor: 3, head: 9 });
	editor.destroy();
});
