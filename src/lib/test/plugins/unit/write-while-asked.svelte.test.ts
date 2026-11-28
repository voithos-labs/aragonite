// @vitest-environment jsdom
// G1.262: while the editor asks a plugin for an answer mid-gesture, every call that writes answers `busy`
// and writes nothing. Miss-analysis: each callback's rows read its answer alone; none wrote through
// the plugin's own editor from inside one, which corrupted a paste, lost a block rewrite's write,
// looped a menu's `accepts` and asked `rows` and `capture` again inside the write.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	blockRewrite,
	builtin,
	command,
	definePlugin,
	menu,
	pasteRewrite,
	type CaretMenu,
	type DraftResult,
	type Editor,
	type MenuRow,
	type SelectionAction
} from '#lib/plugin.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarnsOf } from '#lib/test/support/warn-gate.js';

beforeEach(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

type Answers = {
	commit: Promise<DraftResult>;
	run: boolean;
	select: Promise<boolean>;
	openMenu: boolean;
	openRows: boolean;
};

const SOURCE = 'one two\n\nthree\n';

/** One plugin whose every mid-gesture callback tries each call that writes once, recording the answers. */
function probe() {
	const asked = new Map<string, Answers>();
	let editor!: Editor;
	const writes = command({
		id: 'writes',
		title: 'Writes',
		run: (ed) => void ed.edit().replace({ from: 0, to: 0 }, 'W').commit()
	});
	const other = menu<MenuRow>({ label: 'Other', trigger: '%', rows: () => [], pick: () => {} });
	const plain: SelectionAction = { label: 'Plain', rows: () => [] };
	const tryDoors = (name: string, ed: Editor) => {
		if (asked.has(name)) return;
		asked.set(name, {
			commit: ed.edit().replace({ from: 0, to: 0 }, 'X').commit(),
			run: ed.run(writes),
			select: ed.select(3),
			openMenu: ed.openMenu(other),
			openRows: ed.openRows(plain, { from: 0, to: 3 }, { x: 1, y: 1 }).isOpen
		});
	};
	const guarded = command({
		id: 'guarded',
		title: 'Guarded',
		when: (ed) => (tryDoors('when', ed), true),
		run: () => {}
	});
	const slash: CaretMenu<MenuRow> = menu<MenuRow>({
		label: 'Slash',
		trigger: '/',
		accepts: (_query, { editor: ed }) => (tryDoors('accepts', ed), true),
		rows: (_query, { editor: ed }) => (tryDoors('rows', ed), [{ label: 'Row' }]),
		pick: () => {}
	});
	const action: SelectionAction = {
		label: 'Act',
		capture: (ed, over) => (tryDoors('capture', ed), over),
		rows: () => (tryDoors('action rows', editor), [{ label: 'Row', run: () => {} }])
	};
	const plugin = definePlugin({
		name: 'asker',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			commands: [writes, guarded],
			menus: [slash, other],
			selectionActions: [action, plain],
			pasteRewrites: [
				pasteRewrite({
					name: 'all',
					sample: 'pasted',
					into: (_pasted, { editor: ed }) => (tryDoors('paste rewrite', ed), null)
				})
			],
			blockRewrites: [
				blockRewrite({
					from: builtin.blocks.heading,
					into: (_block, { editor: ed }) => (tryDoors('block rewrite', ed), null)
				})
			],
			setup: (ed) => void (editor = ed)
		})
	});
	return { plugin, asked, guarded, slash, action };
}

async function paste(at: Element, text: string) {
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: {
			types: ['text/plain'],
			getData: (type: string) => (type === 'text/plain' ? text : ''),
			files: [],
			items: []
		}
	});
	at.dispatchEvent(event);
}

describe('a write from inside a plugin callback answers busy', () => {
	const CALLBACKS = [
		'when',
		'paste rewrite',
		'block rewrite',
		'accepts',
		'rows',
		'capture',
		'action rows'
	];

	it.each(CALLBACKS)('from %s, every call', async (name) => {
		const { plugin, asked, guarded, slash, action } = probe();
		const m = mountEditor({ source: SOURCE, plugins: [plugin] });
		await m.settle();
		if (name === 'when') m.instance.can(guarded);
		if (name === 'paste rewrite' || name === 'block rewrite') {
			await m.instance.select(SOURCE.length - 1);
			await m.settle();
			await paste(document.activeElement!, '# heading\n\nbody\n');
		}
		if (name === 'accepts' || name === 'rows') {
			await m.instance.select(3);
			await m.settle();
			m.instance.openMenu(slash, 'q');
		}
		if (name === 'capture' || name === 'action rows')
			m.instance.openRows(action, { from: 0, to: 3 }, { x: 1, y: 1 });
		await m.settle();
		const answers = asked.get(name);
		expect(takeDevWarnsOf('write-while-asked').length).toBeGreaterThanOrEqual(4);
		expect(answers, `${name} was asked`).toBeDefined();
		expect(await answers!.commit).toMatchObject({ ok: false, reason: 'busy' });
		expect(await answers!.select).toBe(false);
		expect([answers!.run, answers!.openMenu, answers!.openRows]).toEqual([false, false, false]);
		await m.settle();
		// Those calls would put an X or a W in; opening the menu types its trigger itself.
		expect(m.instance.__test.readSource()).not.toMatch(/[XW]/);
	});

	it('a callback that throws leaves the calls writing after it', async () => {
		const throws = command({
			id: 'throws',
			title: 'Throws',
			when: () => {
				throw new Error('no answer');
			},
			run: () => {}
		});
		const plugin = definePlugin({
			name: 'thrower',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ commands: [throws] })
		});
		const m = mountEditor({ source: SOURCE, plugins: [plugin] });
		await m.settle();
		expect(m.instance.can(throws)).toBe(false);
		expect(takeDevWarnsOf('plugin-error')).toHaveLength(1);
		expect(await m.instance.edit().replace({ from: 0, to: 0 }, 'X').commit()).toEqual({ ok: true });
	});

	it('outside a callback, the same calls write', async () => {
		const { plugin } = probe();
		const m = mountEditor({ source: SOURCE, plugins: [plugin] });
		await m.settle();
		expect(await m.instance.edit().replace({ from: 0, to: 0 }, 'X').commit()).toEqual({ ok: true });
		await m.settle();
		expect(m.instance.__test.readSource()).toBe(`X${SOURCE}`);
	});
});

// Miss-analysis: every callback row wrote while the callback ran; none deferred the write past its
// return, so a write a microtask later landed inside the paste still going and corrupted it.
describe('a write a paste rewrite defers past its return answers busy', () => {
	const PASTED = '# heading\n\nbody\n';

	/** A plugin whose rewrite of `kind` writes a microtask after it answers, keeping the commit. */
	function deferring(kind: 'paste' | 'block') {
		const late: Promise<DraftResult>[] = [];
		const defer = (ed: Editor) =>
			void Promise.resolve().then(() =>
				late.push(ed.edit().replace({ from: 12, to: 13 }, 'Q!!').commit())
			);
		const plugin = definePlugin({
			name: 'late',
			version: '1.0.0',
			editor: '*',
			contributes: () =>
				kind === 'paste'
					? {
							pasteRewrites: [
								pasteRewrite({
									name: 'all',
									sample: 'pasted',
									into: (_pasted, { editor: ed }) => (defer(ed), null)
								})
							]
						}
					: {
							blockRewrites: [
								blockRewrite({
									from: builtin.blocks.heading,
									into: (_block, { editor: ed }) => (defer(ed), null)
								})
							]
						}
		});
		return { plugin, late };
	}

	async function pasted(plugins: ReturnType<typeof deferring>['plugin'][]) {
		const m = mountEditor({ source: SOURCE, plugins });
		await m.settle();
		await m.instance.select(SOURCE.length - 1);
		await m.settle();
		await paste(document.activeElement!, PASTED);
		await m.settle();
		await m.settle();
		return m;
	}

	it.each(['paste', 'block'] as const)(
		'from a %s rewrite, and the paste lands whole',
		async (kind) => {
			const control = (await pasted([])).source();
			await destroyMountedEditors();
			const { plugin, late } = deferring(kind);
			const m = await pasted([plugin]);
			expect(late).toHaveLength(1);
			expect(await late[0]).toMatchObject({ ok: false, reason: 'busy' });
			expect(takeDevWarnsOf('write-while-asked')).toHaveLength(1);
			expect(m.source()).toBe(control);
		}
	);

	it('once the paste has landed, the same write lands', async () => {
		const { plugin } = deferring('paste');
		const m = await pasted([plugin]);
		takeDevWarnsOf('write-while-asked');
		expect(await m.instance.edit().replace({ from: 0, to: 0 }, 'X').commit()).toEqual({ ok: true });
	});
});
