// @vitest-environment jsdom
// A block type's command made with `overRange: 'afterRemoval'`: run by a host over a selection
// across blocks it removes the selection first and runs once where typed text would land, as its
// key does; its `when` is asked there before anything is removed; and its run is told whether a
// removal came first.
// Miss-analysis: the after-removal rows pressed keys only, so `run` over the same selection ran the
// command on each block under the live range, and no row read what the command was told; and no
// row had a `when` refuse, so every route removed the range before asking it.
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
import { dispatchBeforeInput, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';

beforeEach(installLayoutStubs);
afterEach(destroyMountedEditors);

/** Each run: the block's text and whether a removal came first. */
type Ran = [string, boolean][];

/** `@@ ` pins whose Mod+Shift+K, Shift+Enter and Enter mark the pin (`@@` to `@!`), made with `overRange`
 *  and `when` as given; `bound` false binds no key. */
function pins(
	ran: Ran,
	overRange: 'afterRemoval' | 'eachBlock' = 'afterRemoval',
	when?: (block: Block) => boolean,
	bound = true
) {
	const mark = command<Block<never>>({
		id: 'mark',
		title: 'Mark',
		overRange,
		...(when && { when: (_editor: Editor, block: Block) => when(block) }),
		run(editor: Editor, block: Block, _controls: unknown, how: CommandRun) {
			ran.push([block.text, how.afterRemoval]);
			void editor
				.edit()
				.replace({ from: block.from + 1, to: block.from + 2 }, '!')
				.commit();
		}
	});
	const pin = lineBlock({
		// A type's keys are one of its facts, so the unbound pin is a type of its own.
		name: bound ? 'pin' : 'bare-pin',
		label: 'Pin',
		match: /^@@ (?<text>.*)$/,
		sample: '@@ x',
		insert: { none: 'a test block type' },
		role: 'object',
		chords: bound ? { 'Mod+Shift+K': mark, 'Shift+Enter': mark, Enter: mark } : {}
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

async function mounted(
	source: string,
	ran: Ran,
	overRange?: 'afterRemoval' | 'eachBlock',
	when?: (block: Block) => boolean,
	bound?: boolean
) {
	const { plugin, mark } = pins(ran, overRange, when, bound);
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

describe('a `when` that refuses at the place text would land', () => {
	/** A pin whose `when` refuses, recording the text of each block it is asked of. */
	async function refusing() {
		const ran: Ran = [];
		const asked: string[] = [];
		const { editor } = await mounted(PIN_THEN_TEXT, ran, 'afterRemoval', (block) => {
			asked.push(block.text);
			return false;
		});
		await select(editor, ...ACROSS);
		return { editor, ran, asked };
	}

	function unchanged(editor: MountedEditor, ran: Ran, asked: string[]) {
		expect(ran).toEqual([]);
		expect(editor.source()).toBe(PIN_THEN_TEXT);
		expect(editor.instance.selection).toMatchObject({ anchor: ACROSS[0], head: ACROSS[1] });
		// Asked of the pin as it stands, before the removal would shorten it.
		expect(asked.length).toBeGreaterThan(0);
		expect(new Set(asked)).toEqual(new Set(['@@ one\n']));
	}

	it('`can` answers false, nothing written', async () => {
		const { editor, ran, asked } = await refusing();
		expect(editor.instance.can('marks/mark')).toBe(false);
		await editor.settle();
		unchanged(editor, ran, asked);
	});

	it('`run` answers false, nothing written', async () => {
		const { editor, ran, asked } = await refusing();
		expect(editor.instance.run('marks/mark')).toBe(false);
		await editor.settle();
		unchanged(editor, ran, asked);
	});

	it('its key Mod+Shift+K goes unclaimed, nothing written', async () => {
		const { editor, ran, asked } = await refusing();
		expect(editor.instance.claims(new KeyboardEvent('keydown', MOD_SHIFT_K))).toBe(false);
		expect(await pressHardwareKey(surfaceAt(editor, [1]), MOD_SHIFT_K)).toBe('browser');
		await editor.settle();
		unchanged(editor, ran, asked);
	});
});

// Miss-analysis: the refusal rows read only that nothing ran, so a refused key doing nothing at all
// passed where the key with no plugin binding removes the selection and breaks the line.
describe('a refused key over a selection across blocks does what it does with no plugin binding', () => {
	type Arrival = (el: HTMLElement) => Promise<unknown>;
	const arrivals = (key: KeyboardEventInit, inputType: string): [string, Arrival][] => [
		['a keydown', (el) => pressHardwareKey(el, key)],
		['input with no keydown', async (el) => dispatchBeforeInput(el, inputType).defaultPrevented]
	];
	// Shift+Enter's break at a pin's end writes no bytes, so its rows tell the fall-through from
	// doing nothing but not from the removal alone; Enter's opened paragraph shows.
	const ROWS = [
		...arrivals({ key: 'Enter' }, 'insertParagraph').map(
			([way, go]) => ['Enter', way, go] as const
		),
		...arrivals({ key: 'Enter', shiftKey: true }, 'insertLineBreak').map(
			([way, go]) => ['Shift+Enter', way, go] as const
		)
	];

	/** What `arrive` answers and leaves over {@link ACROSS}, the pin's keys bound or not. */
	async function after(arrive: Arrival, bound: boolean, overRange: 'afterRemoval' | 'eachBlock') {
		const ran: Ran = [];
		const { editor } = await mounted(PIN_THEN_TEXT, ran, overRange, () => false, bound);
		await select(editor, ...ACROSS);
		const answer = await arrive(surfaceAt(editor, [0]));
		await editor.settle();
		expect(ran).toEqual([]);
		const { anchor, head } = editor.instance.selection!;
		return { answer, source: editor.source(), anchor, head };
	}

	it.each(ROWS)('%s, by %s', async (_, __, arrive) => {
		const bare = await after(arrive, false, 'afterRemoval');
		expect(bare.source).not.toBe(PIN_THEN_TEXT);
		expect(await after(arrive, true, 'afterRemoval')).toEqual(bare);
	});

	it.each(ROWS)('%s over a per-block command, by %s', async (_, __, arrive) => {
		const bare = await after(arrive, false, 'eachBlock');
		expect(bare.source).not.toBe(PIN_THEN_TEXT);
		expect(await after(arrive, true, 'eachBlock')).toEqual(bare);
	});
});

describe('a line break with no key over a selection across blocks', () => {
	// Miss-analysis: the keyless rows held refused commands only, so a line break with no key that
	// removed the selection and then ran an admitted per-block command passed beside its key.
	it.each([
		['Enter', { key: 'Enter' }, 'insertParagraph'],
		['Shift+Enter', { key: 'Enter', shiftKey: true }, 'insertLineBreak']
	])(
		'a break with no key runs a per-block %s on its block as the key does',
		async (_, key, input) => {
			const after = async (arrive: (el: HTMLElement) => unknown) => {
				const ran: Ran = [];
				const { editor } = await mounted(PIN_THEN_TEXT, ran, 'eachBlock', () => true);
				await select(editor, ...ACROSS);
				await arrive(surfaceAt(editor, [0]));
				await editor.settle();
				const { anchor, head } = editor.instance.selection!;
				return { ran, source: editor.source(), anchor, head };
			};
			const byKey = await after((el) => pressHardwareKey(el, key));
			expect(byKey.ran).toEqual([['@@ one\n', false]]);
			expect(await after((el) => dispatchBeforeInput(el, input))).toEqual(byKey);
		}
	);
});

// Miss-analysis: the refused-key rows held a range across blocks only, so a refused Enter at a
// caret, left to the browser, passed; and none read `claims` against the twin.
describe('a refused key at a caret does what it does with no plugin binding', () => {
	const ENTER = { key: 'Enter' };

	/** What `key` answers, claims and leaves at `@@ o|ne`, the pin's keys bound or not. */
	async function after(key: KeyboardEventInit, bound: boolean) {
		const ran: Ran = [];
		const { editor } = await mounted('@@ one\n', ran, 'afterRemoval', () => false, bound);
		await select(editor, 4, 4);
		const el = surfaceAt(editor, [0]);
		const claims = editor.instance.claims(new KeyboardEvent('keydown', key));
		const answer = await pressHardwareKey(el, key);
		await editor.settle();
		expect(ran).toEqual([]);
		return { answer, claims, source: editor.source(), head: editor.instance.selection!.head };
	}

	it('Enter breaks the line as in a pin binding nothing, and is claimed alike', async () => {
		const bare = await after(ENTER, false);
		expect(bare.source).toBe('@@ o\nne\n');
		expect(await after(ENTER, true)).toEqual(bare);
	});

	// Miss-analysis: the caret row bound Enter, which always has a binding beneath, so `claims`
	// was never read for a refused key the browser then gets.
	it('Mod+Shift+K, with nothing beneath, goes to the browser unclaimed alike', async () => {
		const bare = await after(MOD_SHIFT_K, false);
		expect(bare).toMatchObject({ answer: 'browser', claims: false, source: '@@ one\n' });
		expect(await after(MOD_SHIFT_K, true)).toEqual(bare);
	});
});

describe('a `when` asked before the removal', () => {
	it('inside one block: refused, its key goes unclaimed and `run` writes nothing', async () => {
		const ran: Ran = [];
		const asked: string[] = [];
		const { editor } = await mounted('@@ alpha\n', ran, 'afterRemoval', (block) => {
			asked.push(block.text);
			return false;
		});
		selectRange(surfaceAt(editor, [0]), 4, 6);

		expect(editor.instance.claims(new KeyboardEvent('keydown', MOD_SHIFT_K))).toBe(false);
		expect(await pressHardwareKey(surfaceAt(editor, [0]), MOD_SHIFT_K)).toBe('browser');
		expect(editor.instance.run('marks/mark')).toBe(false);
		await editor.settle();

		expect(ran).toEqual([]);
		expect(editor.source()).toBe('@@ alpha\n');
		expect(new Set(asked)).toEqual(new Set(['@@ alpha\n']));
	});

	it.each([
		['by its key', (editor: MountedEditor) => pressKey(surfaceAt(editor, [1]), MOD_SHIFT_K)],
		['by `run`', (editor: MountedEditor) => editor.instance.run('marks/mark')]
	])('its answer stands once the removal changed the block (%s)', async (_, invoke) => {
		const ran: Ran = [];
		// Admits the pin as it stands, and would refuse it once the removal shortened it.
		const { editor } = await mounted(PIN_THEN_TEXT, ran, 'afterRemoval', (block) =>
			block.text.includes('one')
		);
		await select(editor, ...ACROSS);

		await invoke(editor);
		await editor.settle();

		expect(ran).toEqual([['@@ o\n', true]]);
		expect(editor.source()).toBe(KEYED);
	});

	it('is asked of the block text lands in, with a pin at either end', async () => {
		const ran: Ran = [];
		const asked: string[] = [];
		const { editor } = await mounted('@@ one\n\n@@ two\n', ran, 'afterRemoval', (block) => {
			asked.push(block.text);
			return true;
		});
		// From `@@ o|ne` to `@@ t|wo`: the text lands at the first pin's end.
		await select(editor, 4, 12);

		expect(editor.instance.run('marks/mark')).toBe(true);
		await editor.settle();

		expect(ran).toEqual([['@@ o\n', true]]);
		expect(new Set(asked)).toEqual(new Set(['@@ one\n']));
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
