// @vitest-environment jsdom
// A block type's command made with `overRange: 'afterRemoval'`: run by a host over a selection
// across blocks it removes the selection first and runs once where typed text would land, as its
// key does; and its run is told whether a removal came first.
// Miss-analysis: the after-removal rows pressed keys only, so `run` over the same selection ran the
// command on each block under the live range, and no row read what the command was told.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	command,
	definePlugin,
	lineBlock,
	type Block,
	type CommandRun,
	type Editor
} from '#lib/plugin.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';

beforeEach(installLayoutStubs);
afterEach(destroyMountedEditors);

/** Each run: the block's text and whether a removal came first. */
type Ran = [string, boolean][];

/** `@@ ` pins whose Mod+Shift+K marks the pin (`@@` to `@!`), made with `overRange` as given. */
function pins(ran: Ran, overRange: 'afterRemoval' | 'eachBlock' = 'afterRemoval') {
	const mark = command<Block<never>>({
		id: 'mark',
		title: 'Mark',
		overRange,
		run(editor: Editor, block: Block, _controls: unknown, how: CommandRun) {
			ran.push([block.text, how.afterRemoval]);
			void editor
				.edit()
				.replace({ from: block.from + 1, to: block.from + 2 }, '!')
				.commit();
		}
	});
	const pin = lineBlock({
		name: 'pin',
		label: 'Pin',
		match: /^@@ (?<text>.*)$/,
		sample: '@@ x',
		insert: { none: 'a test block type' },
		role: 'object',
		chords: { 'Mod+Shift+K': mark }
	});
	const plugin = definePlugin({
		name: 'marks',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [pin] })
	});
	return { plugin, mark };
}

const MOD_SHIFT_K = { key: 'K', ctrlKey: true, shiftKey: true };

async function mounted(source: string, ran: Ran, overRange?: 'afterRemoval' | 'eachBlock') {
	const { plugin, mark } = pins(ran, overRange);
	const editor = mountEditor({ source, plugins: [plugin] });
	await editor.settle();
	return { editor, mark };
}

async function select(editor: MountedEditor, anchor: number, head: number) {
	await editor.instance.select({ anchor, head });
	await editor.settle();
}

async function undo(editor: MountedEditor) {
	const at = editor.instance.selection!.head;
	surfaceAt(editor, [0]).focus();
	await pressKey(surfaceAt(editor, [0]), { key: 'z', ctrlKey: true });
	await editor.settle();
	return at;
}

// A pin, then a paragraph: text typed over the pin's end to the paragraph lands at the pin's end.
const PIN_THEN_TEXT = '@@ one\n\ntwo\n';
// From `@@ o|ne` to `t|wo`.
const ACROSS: [number, number] = [4, 9];
// What the key leaves: the paragraph's rest keeps a line of its own, since a pin takes no text.
const KEYED = '@! o\nwo\n';

describe('`run` over a selection across blocks', () => {
	it.each([
		['by id', () => 'marks/mark'],
		['by value', (mark: unknown) => mark]
	])('%s removes it first, then runs once where text lands', async (_, which) => {
		const ran: Ran = [];
		const { editor, mark } = await mounted(PIN_THEN_TEXT, ran);
		await select(editor, ...ACROSS);

		expect(editor.instance.can(which(mark) as string)).toBe(true);
		expect(editor.instance.run(which(mark) as string)).toBe(true);
		await editor.settle();

		expect(ran).toEqual([['@@ o\n', true]]);
		expect(editor.source()).toBe(KEYED);
		await undo(editor);
		expect(editor.source()).toBe(PIN_THEN_TEXT);
	});

	it('where the text would land in no block of the type: false, nothing written', async () => {
		const ran: Ran = [];
		const source = 'one\n\n@@ two\n';
		const { editor } = await mounted(source, ran);
		// From `o|ne` to `@@ t|wo`: the text lands in the paragraph.
		await select(editor, 1, 9);

		expect(editor.instance.can('marks/mark')).toBe(false);
		expect(editor.instance.run('marks/mark')).toBe(false);
		await editor.settle();

		expect(ran).toEqual([]);
		expect(editor.source()).toBe(source);
		expect(editor.instance.selection).toMatchObject({ anchor: 1, head: 9 });
	});
});

describe("a built-in line break's `run` over a selection across blocks", () => {
	const SOURCE = 'one\n\ntwo\n\nthree\n';

	it.each([
		['block.split', { key: 'Enter' }],
		['block.hardBreak', { key: 'Enter', shiftKey: true }]
	])('%s writes what its key writes', async (id, key) => {
		const keyed = mountEditor({ source: SOURCE });
		await keyed.settle();
		await select(keyed, 1, 6);
		await pressKey(surfaceAt(keyed, [1]), key);
		await keyed.settle();

		const run = mountEditor({ source: SOURCE });
		await run.settle();
		await select(run, 1, 6);
		expect(run.instance.run(id)).toBe(true);
		await run.settle();

		expect(run.source()).not.toBe(SOURCE);
		expect(run.source()).toBe(keyed.source());
	});
});

describe('what an after-removal command is told', () => {
	it('true after a key over a selection across blocks', async () => {
		const ran: Ran = [];
		const { editor } = await mounted(PIN_THEN_TEXT, ran);
		await select(editor, ...ACROSS);

		await pressKey(surfaceAt(editor, [1]), MOD_SHIFT_K);
		await editor.settle();

		expect(ran).toEqual([['@@ o\n', true]]);
		expect(editor.source()).toBe(KEYED);
	});

	it('true after a key over a selection inside its block, though text is left', async () => {
		const ran: Ran = [];
		const { editor } = await mounted('@@ alpha\n', ran);
		await editor.settle();
		selectRange(surfaceAt(editor, [0]), 4, 6);

		await pressKey(surfaceAt(editor, [0]), MOD_SHIFT_K);
		await editor.settle();

		expect(ran).toEqual([['@@ aha\n', true]]);
	});

	it.each([['afterRemoval' as const], ['eachBlock' as const]])(
		'false at a caret (%s)',
		async (overRange) => {
			const ran: Ran = [];
			const { editor } = await mounted(PIN_THEN_TEXT, ran, overRange);
			await select(editor, 4, 4);

			await pressKey(surfaceAt(editor, [0]), MOD_SHIFT_K);
			await editor.settle();

			expect(ran).toEqual([['@@ one\n', false]]);
		}
	);

	it('false on each block a per-block command runs on', async () => {
		const ran: Ran = [];
		const { editor } = await mounted(PIN_THEN_TEXT, ran, 'eachBlock');
		await select(editor, ...ACROSS);

		await pressKey(surfaceAt(editor, [1]), MOD_SHIFT_K);
		await editor.settle();

		expect(ran).toEqual([['@@ one\n', false]]);
	});
});
