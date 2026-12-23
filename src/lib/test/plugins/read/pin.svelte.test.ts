// @vitest-environment jsdom
// Where `editor.view.pin` holds an element through every kind of write, when it comes off and who
// is told, and that a host's own throw stops nothing else. The geometry a browser gives is
// `e2e/tests/plugins/pin.spec.ts`; the bytes under random writes are `pin.property.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { definePluginUnit, type Editor } from '#lib/schema/plugin-unit.js';
import type { EditorInstance } from '#lib/editor-props.js';
import { createEditor } from '#lib/create-editor.js';
import type { EditorError } from '#lib/editor-events.js';
import type { PluginError } from '#lib/schema/plugin-unit.js';
import { rendered } from '#lib/rendered.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	pressKeyAt,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';
import { drawEveryCharacter, pinnedAt } from '#lib/test/harness/pinned-place.js';

beforeAll(installLayoutStubs);
beforeEach(drawEveryCharacter);
afterEach(async () => {
	await destroyMountedEditors();
	vi.restoreAllMocks();
});

const PEER = { peer: true };

async function mounted(source: string) {
	let plugin: Editor | undefined;
	const errors: PluginError[] = [];
	const viewer = definePluginUnit({
		name: 'unit-pinner',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ setup: (e) => void (plugin = e) })
	});
	const m = await mountSettled({
		source,
		plugins: [viewer],
		onError: (error) => errors.push(error)
	});
	const handle = m.instance as unknown as EditorInstance;
	const at = (el: HTMLElement) => pinnedAt(handle, el);
	return { m, handle, plugin: plugin!, errors, at };
}

const element = () => document.createElement('i');

describe('a pin through a write', () => {
	type Mounted = Awaited<ReturnType<typeof mounted>>;
	interface Row {
		source: string;
		/** The text the pin stands before. */
		before: string;
		write(m: Mounted): unknown;
		/** The document's text after, with `|` where the pin stands. */
		after: string;
	}
	const peer = (from: number, to: number, insert: string) => (m: Mounted) =>
		m.handle.applyChanges([{ from, to, insert }], { origin: PEER });
	const ROWS: Record<string, Row> = {
		'a key before it in its block': {
			source: 'one two\n',
			before: 'two',
			write: ({ m }) => typeInto(surfaceAt(m, [0]), 'oneX two'),
			after: 'oneX |two\n'
		},
		'a key after it in its block': {
			source: 'one two\n',
			before: 'two',
			write: ({ m }) => typeInto(surfaceAt(m, [0]), 'one twoX'),
			after: 'one |twoX\n'
		},
		'a peer’s text written at it': {
			source: 'one two\n',
			before: 'two',
			write: peer(4, 4, 'XY'),
			after: 'one XY|two\n'
		},
		'Enter at it': {
			source: 'one two\n',
			before: 'two',
			write: ({ m }) => pressKeyAt(m, [0], 4, { key: 'Enter' }),
			after: 'one \n\n|two\n'
		},
		'Enter above it in a numbered list, which renumbers its item': {
			source: '1. ant\n2. bee\n',
			before: 'ee',
			write: ({ m }) => pressKeyAt(m, [0, 0, 0], 3, { key: 'Enter' }),
			after: '1. ant\n2. \n3. b|ee\n'
		},
		'the text around it deleted': {
			source: 'one two three\n',
			before: 'wo',
			write: peer(4, 8, ''),
			after: 'one |three\n'
		},
		'its own block moved down: the pin is left where the block stood': {
			source: 'one\n\ntwo\n\nthree\n',
			before: 'ne',
			write: ({ m }) => pressKeyAt(m, [0], 0, { key: 'ArrowDown', altKey: true }),
			after: '|two\n\none\n\nthree\n'
		},
		'the block above it moved down past it': {
			source: 'one\n\ntwo\n\nthree\n',
			before: 'wo',
			write: ({ m }) => pressKeyAt(m, [0], 0, { key: 'ArrowDown', altKey: true }),
			after: 't|wo\n\none\n\nthree\n'
		},
		'the text around it deleted, then put back by an undo': {
			source: 'one two three\n',
			before: 'wo',
			write: async ({ m, handle }) => {
				await handle.edit().replace({ from: 4, to: 8 }, '').commit();
				await m.settle();
				handle.run('history.undo');
			},
			after: 'one |two three\n'
		},
		'a peer’s block written above it': {
			source: 'one\n\ntwo\n',
			before: 'wo',
			write: peer(0, 0, 'new\n\n'),
			after: 'new\n\none\n\nt|wo\n'
		}
	};
	it.each(Object.entries(ROWS))('%s', async (_, { source, before, write, after }) => {
		const e = await mounted(source);
		const el = element();
		e.handle.view.pin(el, source.indexOf(before));
		await e.m.settle();
		await write(e);
		await e.m.settle();
		expect(e.m.source()).toBe(after.replace('|', ''));
		expect(e.at(el)).toContain(after.indexOf('|'));
	});

	it('goes with its text through an undo and a redo of a write above it', async () => {
		const e = await mounted('one\n\ntwo\n');
		const el = element();
		e.handle.view.pin(el, 6);
		typeInto(surfaceAt(e.m, [0]), 'oneXYZ');
		await e.m.settle();
		const places = [e.at(el)];
		for (const command of ['history.undo', 'history.redo']) {
			e.handle.run(command);
			await e.m.settle();
			places.push(e.at(el));
		}
		expect(places).toEqual([[9], [6], [9]]);
	});

	// Miss-analysis: a pin mapped by its own `edit` listener was moved past one write twice wherever
	// a listener ahead of it put the pin on the new bytes itself.
	it('a `move` from an `edit` listener stands, whichever side of the pin it was added', async () => {
		const e = await mounted('one two\n');
		const el = element();
		const places: unknown[] = [];
		const early = e.handle.on('edit', () => pin.move(5));
		const pin = e.handle.view.pin(el, 4);
		e.handle.on('edit', () => places.push(e.handle.doc.text.length));
		peer(0, 0, 'XYZ')(e);
		await e.m.settle();
		early();
		expect([places, e.at(el)]).toEqual([[11], [5]]);
	});

	it('takes each write in turn when an `edit` listener writes one of its own', async () => {
		const e = await mounted('one two\n');
		const el = element();
		let wrote = false;
		e.handle.on('edit', () => {
			if (wrote) return;
			wrote = true;
			void e.handle.edit().replace({ from: 0, to: 0 }, '>>>').commit();
		});
		e.handle.view.pin(el, 4);
		peer(2, 2, 'XX')(e);
		await e.m.settle();
		expect(e.m.source()).toBe('>>>onXXe two\n');
		expect(e.at(el)).toEqual([9]);
	});

	it('goes with its text through Replace All, which writes block by block and says so once', async () => {
		const source = 'aa\n\naa bee\n\naa\n';
		const e = await mounted(source);
		const el = element();
		e.handle.view.pin(el, source.indexOf('bee'));
		const search = e.handle.getSearch();
		search.open();
		search.setQuery('aa');
		await e.m.settle();
		search.setReplacement('longer');
		await search.replaceAll();
		await e.m.settle();
		expect(e.m.source()).toBe('longer\n\nlonger bee\n\nlonger\n');
		expect(e.at(el)).toEqual(['longer\n\nlonger '.length]);
	});
});

describe('a pin and its place', () => {
	it('at a byte outside the document is hidden, and off by nobody’s hand, until a `move`', async () => {
		const e = await mounted('one\n');
		const el = element();
		const gone = vi.fn();
		const pin = e.handle.view.pin(el, 6, gone);
		await e.m.settle();
		const places = [e.at(el)];
		// Its text comes, but the caret it stands for hasn't said where it is yet.
		peer(e, 'one\n'.length, '\ntwo\n');
		await e.m.settle();
		places.push(e.at(el));
		for (const at of [6, -1, 2.5, 6]) {
			pin.move(at);
			await e.m.settle();
			places.push(e.at(el));
		}
		expect(places).toEqual(['hidden', 'hidden', [6], 'hidden', 'hidden', [6]]);
		expect(gone).not.toHaveBeenCalled();
	});

	const peer = (e: { handle: EditorInstance }, at: number, insert: string) =>
		e.handle.applyChanges([{ from: at, to: at, insert }], { origin: PEER });

	it('has its caret’s height on it', async () => {
		const e = await mounted('one\n');
		const el = element();
		e.handle.view.pin(el, 1);
		await e.m.settle();
		expect(el.style.getPropertyValue('--editor-pin-height')).toBe('16px');
	});

	it('two hundred pins and moves in one go are placed in one pass', async () => {
		const e = await mounted('one two three\n');
		const first = element();
		e.handle.view.pin(first, 0);
		const layer = vi.spyOn(first.parentElement!, 'getBoundingClientRect');
		const pins = Array.from({ length: 200 }, (_, i) => e.handle.view.pin(element(), i % 13));
		for (const pin of pins) pin.move(5);
		await rendered();
		await rendered();
		expect(layer).toHaveBeenCalledTimes(1);
	});
});

// Miss-analysis: every row mounted through a helper that renders before it returns, so none asked
// for a place in the task `createEditor` returns in, where nothing is drawn yet.
describe('right after `createEditor`, ahead of the first render', () => {
	function created() {
		const target = document.body.appendChild(document.createElement('div'));
		const editor = createEditor(target, { source: 'one two\n' });
		return {
			editor,
			els: { pin: element(), overlay: element() },
			gone: vi.fn(),
			tops: [] as unknown[]
		};
	}

	it('a pin, an overlay and a host’s measure are placed once there is something to place', async () => {
		const { editor, els, gone, tops } = created();
		const pin = editor.view.pin(els.pin, 1, gone);
		editor.view.overlay(els.overlay, 4, gone);
		editor.view.track(() => void tops.push(editor.view.caretBoxAt(4)?.left));
		pin.move(4);
		await rendered();
		await rendered();
		expect([pinnedAt(editor, els.pin), pinnedAt(editor, els.overlay)]).toEqual([[4], [4]]);
		expect(tops).toEqual([undefined, 40]);
		// A picture or a wrap changes the list’s size, which only a watch on the real list hears.
		editor.element.querySelector('.block-list')!.append(document.createElement('p'));
		await rendered();
		await rendered();
		expect(tops).toHaveLength(3);
		expect(gone).not.toHaveBeenCalled();
		editor.destroy();
		await rendered();
		expect(gone).toHaveBeenCalledTimes(2);
	});
});

describe('a pin coming off', () => {
	it('is told once at its own `off`, and takes no `move` after', async () => {
		const e = await mounted('one\n');
		const el = element();
		const gone = vi.fn();
		const pin = e.handle.view.pin(el, 1, gone);
		pin.off();
		pin.off();
		pin.move(2);
		await e.m.settle();
		expect([gone.mock.calls.length, el.isConnected]).toEqual([1, false]);
	});

	it.each([
		['`load`', (e: Awaited<ReturnType<typeof mounted>>) => e.handle.load('new text\n')],
		[
			'a new `source`',
			(e: Awaited<ReturnType<typeof mounted>>) => void (e.m.props.source = 'new text\n')
		]
	])('comes off at %s, and one a listener of it makes stays', async (_, swap) => {
		const e = await mounted('one two\n');
		const [old, made] = [element(), element()];
		const heard: string[] = [];
		e.handle.view.pin(old, 4, () => heard.push(`gone over ${JSON.stringify(e.handle.doc.text)}`));
		e.handle.on('load', () => {
			heard.push('load');
			e.handle.view.pin(made, 4, () => heard.push('the new one went'));
		});
		swap(e);
		await e.m.settle();
		expect(heard).toEqual(['gone over "new text\\n"', 'load']);
		expect([old.isConnected, e.at(made)]).toEqual([false, [4]]);
	});

	it('stays through a change of plugins, which takes the plugin’s own off', async () => {
		const e = await mounted('one two\n');
		const [own, host] = [element(), element()];
		const gone = vi.fn();
		e.plugin.view.pin(own, 4, gone);
		e.handle.view.pin(host, 4);
		e.handle.use([]);
		await e.m.settle();
		expect([own.isConnected, gone.mock.calls.length, e.at(host)]).toEqual([false, 1, [4]]);
	});

	it('is told as the editor unmounts', async () => {
		const e = await mounted('one\n');
		const gone = vi.fn();
		e.handle.view.pin(element(), 1, gone);
		await e.m.destroy();
		expect(gone).toHaveBeenCalledTimes(1);
		// Asked for later, a pin comes straight off and a measure never runs.
		const measure = vi.fn();
		e.handle.view.pin(element(), 1, gone).move(2);
		e.handle.view.track(measure);
		expect([gone.mock.calls.length, measure.mock.calls.length]).toEqual([2, 0]);
	});
});

describe('`track`', () => {
	it('runs now and after a write, and stops at its call, with its plugin and at the unmount', async () => {
		const e = await mounted('one\n\ntwo\n');
		const runs = { stopped: vi.fn(), plugin: vi.fn(), host: vi.fn() };
		const stop = e.handle.view.track(runs.stopped);
		e.plugin.view.track(runs.plugin);
		e.handle.view.track(runs.host);
		const counts = () => Object.values(runs).map((run) => run.mock.calls.length);
		expect(counts()).toEqual([1, 1, 1]);
		stop();
		typeInto(surfaceAt(e.m, [0]), 'oneX');
		await e.m.settle();
		expect(counts()).toEqual([1, 2, 2]);
		e.handle.use([]);
		await e.m.settle();
		const [, plugin, host] = counts();
		typeInto(surfaceAt(e.m, [0]), 'oneXY');
		await e.m.settle();
		expect(counts()).toEqual([1, plugin, host + 1]);
		const stopped = vi.spyOn(MutationObserver.prototype, 'disconnect');
		await e.m.destroy();
		expect(stopped).toHaveBeenCalledTimes(1);
	});
});

describe('a host’s own throw', () => {
	const boom = (what: string) => () => {
		throw new Error(what);
	};

	it('from a measure, its write or `gone` is reported, and the rest still run', async () => {
		const e = await mounted('one two\n');
		const heard: string[] = [];
		e.handle.on('error', (error: EditorError) => heard.push((error.error as Error).message));
		const el = element();
		const wrote = vi.fn();
		const stops = [
			e.handle.view.track(boom('host measure')),
			e.handle.view.track(() => boom('host write')),
			e.handle.view.track(() => wrote)
		];
		const pin = e.handle.view.pin(el, 4);
		expect(wrote).toHaveBeenCalledTimes(1);
		e.handle.applyChanges([{ from: 0, to: 0, insert: 'X' }]);
		await e.m.settle();
		expect(wrote).toHaveBeenCalledTimes(2);
		expect(e.at(el)).toEqual([5]);
		expect(new Set(heard.splice(0))).toEqual(new Set(['host measure', 'host write']));
		stops.forEach((stop) => stop());
		pin.off();
		const last = vi.fn();
		e.handle.view.pin(element(), 1, boom('host gone'));
		e.handle.view.pin(element(), 1, last);
		e.handle.load('new\n');
		await e.m.settle();
		expect([heard, last.mock.calls.length]).toEqual([['host gone'], 1]);
	});

	it('is reported under a plugin’s name for a plugin', async () => {
		const e = await mounted('one two\n');
		const stop = e.plugin.view.track(boom('plugin measure'));
		stop();
		e.plugin.view.track(() => boom('plugin write'))();
		e.plugin.view.pin(element(), 1, boom('plugin gone')).off();
		expect(
			e.errors.map(({ plugin, doing, cause }) => [plugin, doing, (cause as Error).message])
		).toEqual([
			['unit-pinner', 'track', 'plugin measure'],
			['unit-pinner', 'track', 'plugin write'],
			['unit-pinner', 'pin gone', 'plugin gone']
		]);
	});
});
