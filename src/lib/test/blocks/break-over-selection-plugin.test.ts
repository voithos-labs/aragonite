// @vitest-environment jsdom
// A plugin command bound to run after the removal takes a selection inside its block away first,
// then runs on the block the removal left; one bound without runs with the selection kept.
// Miss-analysis: the in-block removal is a dispatch step, so a row on built-in commands alone
// would pass with plugin commands skipping it; then a value command had no such option at all.
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey, settleEditor } from '#lib/test/harness/settle.js';
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

/** The text of the block each run was on. */
type Ran = string[];

/** An `@@ ` line as a plugin value whose block type binds two commands. */
function valueVerse(ran: Ran) {
	const run = (_: unknown, block: Block) => void ran.push(block.text);
	const brk = command<Block<never>>({
		id: 'break',
		title: 'Break',
		overRange: 'afterRemoval',
		run
	});
	const mark = command<Block<never>>({ id: 'mark', title: 'Mark', run });
	const verse = lineBlock({
		name: 'verse',
		label: 'Verse',
		match: /^@@ (?<text>.*)$/,
		sample: '@@ x',
		insert: { none: 'a test block type' },
		chords: { 'Mod+Shift+Enter': brk, 'Mod+Shift+L': mark }
	});
	return definePlugin({
		name: 'verse',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [verse] })
	});
}

describe('a value command over a selection inside its block', () => {
	const pluginOf = valueVerse;
	// jsdom types nothing over the browser's range, so the typed twin's bytes are written out here;
	// `placed-chord-over-range.spec.ts` computes them in Chromium.
	it('bound to run after the removal: the key removes the selection, then runs', async () => {
		const twin = '@@ aha\n';
		const ran: Ran = [];
		const editor = mountEditor({ source: '@@ alpha\n', plugins: [pluginOf(ran)] });
		await settleEditor();
		selectRange(surfaceAt(editor, [0]), 4, 6);

		await pressKey(surfaceAt(editor, [0]), { key: 'Enter', ctrlKey: true, shiftKey: true });
		await settleEditor();

		expect(editor.source()).toBe(twin);
		expect(ran).toEqual([twin]);
	});

	it('bound without it: the key runs with the selection kept', async () => {
		const ran: Ran = [];
		const editor = mountEditor({ source: '@@ alpha\n', plugins: [pluginOf(ran)] });
		await settleEditor();
		selectRange(surfaceAt(editor, [0]), 4, 6);

		await pressKey(surfaceAt(editor, [0]), { key: 'L', ctrlKey: true, shiftKey: true });
		await settleEditor();

		expect(editor.source()).toBe('@@ alpha\n');
		expect(ran).toEqual(['@@ alpha\n']);
	});
});

describe('a value command run by id over a selection inside its block', () => {
	it.each([
		['verse/break', '@@ aha\n'],
		['verse/mark', '@@ alpha\n']
	])('%s runs as its key does', async (id, text) => {
		const ran: Ran = [];
		const editor = mountEditor({ source: '@@ alpha\n', plugins: [valueVerse(ran)] });
		await settleEditor();
		selectRange(surfaceAt(editor, [0]), 4, 6);

		expect(editor.instance.run(id)).toBe(true);
		await settleEditor();

		expect(editor.source()).toBe(text);
		expect(ran).toEqual([text]);
	});
});
