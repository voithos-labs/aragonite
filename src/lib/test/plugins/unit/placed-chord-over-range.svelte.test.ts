// @vitest-environment jsdom
// A key a block type binds, pressed over a selection across blocks, through the keydown of the
// block the key lands in. The place where typed text lands claims it first when the command there
// asks for the removal; else each command a selected block's type binds it to runs on those blocks.
// Miss-analysis: the per-block rows ran the command through `editor.run`, and the one chord-binding
// type was a container, so no row pressed a one-line type's key landing in another block.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	command,
	definePlugin,
	lineBlock,
	type Block,
	type BlockKey,
	type Command,
	type DraftResult,
	type Editor
} from '#lib/plugin.js';
import type { PluginsProp } from '#lib/schema/plugin-unit.js';
import type { EditorSelection, SelectionPoint } from '#lib/selection/primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { allowDevWarns } from '#lib/test/support/warn-gate.js';

beforeEach(installLayoutStubs);
afterEach(destroyMountedEditors);

type Family = 'eachBlock' | 'afterRemoval';

/** What each run was on: the type's name and the block's text. */
type Ran = [string, string][];

/** `@@ ` pins and `%% ` notes taking no joined text, each binding `chord` to a command of its family
 *  (none where absent) that marks its block (`@@` to `@!`), so writes and undo show in the bytes. */
function typesBinding(
	chord: BlockKey,
	families: { pin?: Family; note?: Family },
	ran: Ran,
	when?: (editor: Editor, block: Block) => boolean
) {
	const typeOf = (name: string, marker: string, family?: Family) => {
		const mark = command<Block<never>>({
			id: `${name}-mark`,
			title: 'Mark',
			overRange: family,
			when,
			run(editor, block) {
				ran.push([name, block.text]);
				void editor
					.edit()
					.replace({ from: block.from + 1, to: block.from + 2 }, '!')
					.commit();
			}
		});
		return lineBlock({
			name,
			label: name,
			match: new RegExp(`^${marker}(?<text>.*)$`),
			sample: `${marker}x`,
			insert: { none: 'a test block type' },
			role: 'object',
			chords: family ? ({ [chord]: mark } as Partial<Record<BlockKey, Command<Block<never>>>>) : {}
		});
	};
	const pin = typeOf('pin', '@@ ', families.pin);
	const note = typeOf('note', '%% ', families.note);
	return definePlugin({
		name: 'marks',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [pin, note] })
	});
}

const at = (path: number[], offset: number): SelectionPoint => ({ path, offset });
const MOD_SHIFT_K = { key: 'K', ctrlKey: true, shiftKey: true };

async function mounted(source: string, plugins: PluginsProp) {
	const editor = mountEditor({ source, plugins });
	await editor.settle();
	return editor;
}

async function select(editor: MountedEditor, selection: EditorSelection) {
	await editor.instance.__test.setPathSelection(selection);
	await editor.settle();
}

/** Presses `key` where the selection's focus is, as a real key lands there. */
async function pressAtFocus(editor: MountedEditor, key: KeyboardEventInit) {
	const focus = editor.instance.__test.getPathSelection()!.focus.path;
	const el = surfaceAt(editor, focus);
	const event = await pressKey(el, key);
	await editor.settle();
	return event;
}

const undo = async (editor: MountedEditor) => {
	await pressAtFocus(editor, { key: 'z', ctrlKey: true });
};

// A pin, a paragraph, a pin, a paragraph.
const DOC = '@@ one\n\nbeta\n\n@@ two\n\ngamma\n';

const POSITIONS: [string, SelectionPoint, SelectionPoint, string[]][] = [
	["starting in the type's block", at([0], 4), at([1], 2), ['@@ one\n']],
	["ending in the type's block", at([1], 2), at([2], 6), ['@@ two\n']],
	["covering the type's block", at([1], 2), at([3], 2), ['@@ two\n']],
	['covering both blocks of the type', at([0], 4), at([3], 2), ['@@ two\n', '@@ one\n']]
];

describe('a per-block key over a selection across blocks', () => {
	describe.each([
		['forwards', false],
		['backwards', true]
	])('made %s', (_, backwards) => {
		it.each(POSITIONS)('runs on each block of the type, %s', async (_, from, to, ranOn) => {
			const ran: Ran = [];
			const editor = await mounted(DOC, [typesBinding('Mod+Shift+K', { pin: 'eachBlock' }, ran)]);
			const selection = backwards ? { anchor: to, focus: from } : { anchor: from, focus: to };
			await select(editor, selection);

			const event = await pressAtFocus(editor, MOD_SHIFT_K);

			expect(ran.map(([, text]) => text)).toEqual(ranOn);
			expect(event.defaultPrevented).toBe(true);
			expect(editor.instance.__test.getPathSelection()).toEqual(selection);
			await undo(editor);
			expect(editor.source()).toBe(DOC);
		});
	});

	it('runs on a block of the type the selection holds whole', async () => {
		const ran: Ran = [];
		const source = 'beta\n\n@@ one\n\n---\n';
		const editor = await mounted(source, [typesBinding('Mod+Shift+K', { pin: 'eachBlock' }, ran)]);
		// From the pin's first byte to the divider held whole: the public selection names text
		// positions, and the editor's restore takes a block held whole too.
		const whole = {
			anchor: at([1], 0),
			focus: { path: [2], wholeBlock: true }
		} as unknown as EditorSelection;
		await select(editor, whole);

		// The divider holds no text, so the page's caret, and the key, are in the pin's text.
		const event = await pressKey(document.activeElement as HTMLElement, MOD_SHIFT_K);
		await editor.settle();
		expect(document.activeElement).toBe(surfaceAt(editor, [1]));
		expect(event.defaultPrevented).toBe(true);

		expect(ran).toEqual([['pin', '@@ one\n']]);
		expect(editor.source()).toBe('beta\n\n@! one\n\n---\n');
	});

	it('is a key the editor claims there', async () => {
		const editor = await mounted(DOC, [typesBinding('Mod+Shift+K', { pin: 'eachBlock' }, [])]);
		await select(editor, { anchor: at([0], 4), focus: at([1], 2) });
		surfaceAt(editor, [1]).focus();

		expect(editor.instance.claims(new KeyboardEvent('keydown', MOD_SHIFT_K))).toBe(true);
	});
});

describe('a key two families bind over one selection', () => {
	// A pin, then a note: text typed over the selection lands at the pin's end.
	const PIN_THEN_NOTE = '@@ one\n\n%% two\n';
	const range = { anchor: at([0], 4), focus: at([1], 4) };

	it('the place asks for the removal: it runs there alone', async () => {
		const ran: Ran = [];
		const plugin = typesBinding('Mod+Shift+K', { pin: 'afterRemoval', note: 'eachBlock' }, ran);
		const editor = await mounted(PIN_THEN_NOTE, [plugin]);
		await select(editor, range);

		await pressAtFocus(editor, MOD_SHIFT_K);

		expect(ran).toEqual([['pin', '@@ o\n']]);
		// The note keeps its marker, which a range across blocks leaves standing.
		expect(editor.source()).toBe('@! o\n%% wo\n');
	});

	it("asks the command's `when` of the place's block before the removal, where a write answers busy", async () => {
		const asked: string[] = [];
		const writes: Promise<DraftResult>[] = [];
		const when = (editor: Editor, block: Block) => {
			asked.push(block.text);
			writes.push(editor.edit().replace({ from: block.from, to: block.from }, 'X').commit());
			return true;
		};
		const ran: Ran = [];
		const plugin = typesBinding('Mod+Shift+K', { pin: 'afterRemoval' }, ran, when);
		const editor = await mounted(PIN_THEN_NOTE, [plugin]);
		await select(editor, range);

		await pressAtFocus(editor, MOD_SHIFT_K);

		expect(new Set(asked)).toEqual(new Set(['@@ one\n']));
		expect(ran).toEqual([['pin', '@@ o\n']]);
		expect((await Promise.all(writes)).map((w) => w.ok || w.reason)).toEqual(
			writes.map(() => 'busy')
		);
		expect(editor.source()).not.toContain('X');
		expect(allowDevWarns(['write-while-asked'])).not.toEqual([]);
	});

	it('the place runs per block: each block of a per-block type runs, the selection kept', async () => {
		const ran: Ran = [];
		const plugin = typesBinding('Mod+Shift+K', { pin: 'eachBlock', note: 'afterRemoval' }, ran);
		const editor = await mounted(PIN_THEN_NOTE, [plugin]);
		await select(editor, range);

		await pressAtFocus(editor, MOD_SHIFT_K);

		expect(ran).toEqual([['pin', '@@ one\n']]);
		expect(editor.instance.__test.getPathSelection()).toEqual(range);
	});

	it('two per-block types: each runs its own command, one undo step', async () => {
		const ran: Ran = [];
		const plugin = typesBinding('Mod+Shift+K', { pin: 'eachBlock', note: 'eachBlock' }, ran);
		const editor = await mounted(PIN_THEN_NOTE, [plugin]);
		await select(editor, range);

		await pressAtFocus(editor, MOD_SHIFT_K);

		expect(ran).toEqual([
			['note', '%% two\n'],
			['pin', '@@ one\n']
		]);
		expect(editor.source()).toBe('@! one\n\n%! two\n');
		await undo(editor);
		expect(editor.source()).toBe(PIN_THEN_NOTE);
	});

	it('the place binds nothing and the types ask for the removal: nothing runs, the key goes on', async () => {
		const ran: Ran = [];
		const plugin = typesBinding('Mod+Shift+K', { pin: 'afterRemoval' }, ran);
		const editor = await mounted(DOC, [plugin]);
		await select(editor, { anchor: at([1], 2), focus: at([2], 4) });

		const event = await pressAtFocus(editor, MOD_SHIFT_K);

		expect(ran).toEqual([]);
		expect(event.defaultPrevented).toBe(false);
		expect(editor.source()).toBe(DOC);
	});

	it("a built-in the key's own block binds runs there, though a selected type binds it per block", async () => {
		const source = '@@ one\n\n- [ ] task\n';
		const toggleOver = async (plugins: PluginsProp) => {
			const editor = await mounted(source, plugins);
			await select(editor, { anchor: at([0], 4), focus: at([1, 0, 0], 6) });
			await pressAtFocus(editor, { key: 'Enter', ctrlKey: true });
			const after = editor.source();
			await destroyMountedEditors();
			return after;
		};
		const ran: Ran = [];

		const withType = await toggleOver([typesBinding('Mod+Enter', { pin: 'eachBlock' }, ran)]);

		expect(ran).toEqual([]);
		expect(withType).toBe(await toggleOver([typesBinding('Mod+Enter', {}, [])]));
	});

	it("the place's own Enter splits, though a selected type binds Enter per block", async () => {
		const source = 'beta\n\n%% two\n';
		const enterOver = async (plugins: PluginsProp) => {
			const editor = await mounted(source, plugins);
			await select(editor, { anchor: at([0], 2), focus: at([1], 4) });
			await pressAtFocus(editor, { key: 'Enter' });
			const after = editor.source();
			await destroyMountedEditors();
			return after;
		};
		const ran: Ran = [];

		const withType = await enterOver([typesBinding('Enter', { note: 'eachBlock' }, ran)]);

		expect(ran).toEqual([]);
		expect(withType).not.toBe(source);
		expect(withType).toBe(await enterOver([typesBinding('Enter', {}, [])]));
	});
});
