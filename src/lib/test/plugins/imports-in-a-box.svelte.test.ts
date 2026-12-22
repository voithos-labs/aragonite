// @vitest-environment jsdom
// A box's drawing lists a picture import from the moment it starts until it settles, whichever way
// it settles, never past its document, and an import starting or settling redraws no other block.
// Miss-analysis: the listing rows ran one import that landed, so none asked what a declined, a
// failed or a refused one leaves listed, nor what an import costs the blocks it isn't in.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	colonLines,
	container,
	definePlugin,
	type Block,
	type ContainerDrawContext
} from '#lib/plugin.js';
import type { PasteImageHook } from '#lib/host-hooks.js';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
beforeEach(enablePerfInstruments);
afterEach(async () => {
	disablePerfInstruments();
	await destroyMountedEditors();
});

const N = '![N](n.png)';
const boxOf = (title: string, ...body: string[]) =>
	`:::slides ${title}\n\n${body.map((b) => `${b}\n\n`).join('')}:::`;
const PROSE = Array.from({ length: 40 }, (_, i) => `line ${i}`);
const docOf = (...blocks: string[]) => blocks.join('\n\n') + '\n';
const DOC = docOf(boxOf('One', 'a', 'b'), ...PROSE, boxOf('Two', 'c'));

/** A `:::slides` box whose drawing keeps, by title, its context and how often it was updated. */
function slides() {
	const drawn = new Map<string, { ctx: ContainerDrawContext; updates: number }>();
	const plugin = definePlugin({
		name: 'slides',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				container<{ name: string }>({
					name: 'slides',
					label: 'Slides',
					lines: colonLines({ names: ['slides'], title: { label: 'Slides title' } }),
					sample: boxOf('T', 'one') + '\n',
					insert: { none: 'a test block type' },
					takesChildren: () => true,
					draw(block: Block, ctx: ContainerDrawContext) {
						const own = { ctx, updates: 0 };
						drawn.set(block.title!.text.trim(), own);
						return { dom: ctx.children, update: () => void own.updates++ };
					}
				})
			]
		})
	});
	const listed = (title: string) => drawn.get(title)!.ctx.imports.map((ticket) => ticket.slot());
	return { plugin, listed, updates: (title: string) => drawn.get(title)!.updates };
}

/** An editor over `source` whose image hook waits until `answer` is called with its outcome. */
async function open(source = DOC) {
	const box = slides();
	let settle: { done(md: string | null): void; fail(error: Error): void };
	const onPasteImage: PasteImageHook = () => new Promise((done, fail) => (settle = { done, fail }));
	const errors: unknown[] = [];
	const m = await mountSettled({ source, plugins: [box.plugin], onPasteImage });
	m.instance.on('error', (event) => errors.push(event.error));
	/** Hands the picture `n.png` to slot `slot` of the first box. */
	const add = async (slot: number) => {
		const into = m.instance.doc.blocks[0];
		m.instance.importImages([new File(['x'], 'n.png', { type: 'image/png' })], { into, slot });
		await m.settle();
	};
	return {
		m,
		box,
		add,
		errors,
		land: async (md: string | null) => (settle.done(md), await m.settle()),
		fail: async () => (settle.fail(new Error('no')), await m.settle())
	};
}

const rewrite = async (m: MountedEditor, from: number, to: number, text: string) => {
	expect((await m.instance.edit().replace({ from, to }, text).commit()).ok).toBe(true);
	await m.settle();
};

type Opened = Awaited<ReturnType<typeof open>>;

describe('a box lists an import until it settles', () => {
	// [how it settles, the act, the document after, whether the host hears an error]
	const ENDS: [string, (e: Opened) => Promise<unknown>, string, boolean][] = [
		['landed', (e) => e.land(N), DOC.replace('b\n', `${N}\n\nb\n`), false],
		['declined by the host', (e) => e.land(null), DOC, false],
		['failed', (e) => e.fail(), DOC, true]
	];
	for (const [name, end, after, reported] of ENDS)
		it(`${name}: listed at its slot, then gone`, async () => {
			const e = await open();
			await e.add(1);
			expect(e.box.listed('One')).toEqual([1]);
			expect(e.box.listed('Two')).toEqual([]);
			await end(e);
			expect(e.box.listed('One')).toEqual([]);
			expect(e.m.source()).toBe(after);
			expect(e.errors.length > 0).toBe(reported);
		});

	it('follows its slot past a child written above it', async () => {
		const e = await open();
		await e.add(1);
		await rewrite(e.m, DOC.indexOf('a\n'), DOC.indexOf('a\n'), 'z\n\n');
		expect(e.box.listed('One')).toEqual([2]);
		await e.land(N);
		expect(e.m.source()).toBe(DOC.replace('a\n\nb\n', `z\n\na\n\n${N}\n\nb\n`));
	});

	it('another document loaded: no box lists it, and its picture lands nowhere', async () => {
		const e = await open();
		await e.add(1);
		const next = docOf(boxOf('One', 'a', 'b'), 'end');
		e.m.props.source = next;
		await e.m.settle();
		expect(e.box.listed('One')).toEqual([]);
		await e.land(N);
		expect(e.m.source()).toBe(next);
		expect(e.box.listed('One')).toEqual([]);
		expect(e.errors).toHaveLength(1);
	});
});

it('an import starting and settling redraws its own box alone', async () => {
	const e = await open();
	const was = [e.box.updates('One'), e.box.updates('Two')];
	resetPerfInstruments();
	await e.add(1);
	expect(e.box.updates('One')).toBe(was[0] + 1);
	await e.land(null);
	expect(e.box.updates('One')).toBe(was[0] + 2);
	expect(e.box.updates('Two')).toBe(was[1]);
	expect(perfSnapshot().blockRenderCount).toBe(0);
});
