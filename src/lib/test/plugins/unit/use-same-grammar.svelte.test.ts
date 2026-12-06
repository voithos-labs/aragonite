// @vitest-environment jsdom
// `use` reads the document again only when the list's grammar changes. A list that adds or drops a
// paint, a menu, a command or a listener keeps the tree and the selection; one that changes the
// grammar keeps the bytes and the undo history and drops the selection.
// Miss-analysis: every `use` row changed the grammar, so none saw a paint-only list lose the caret.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { command, definePlugin, lineBlock, menu, type Plugin } from '#lib/plugin.js';
import type { DecorationEngine } from '#lib/decorations/decoration-state.svelte.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

type Seam = { getDecorationEngine(): DecorationEngine; getDocument(): DocumentView };

const SOURCE = 'one two\n\nthree\n';

const valueOf = (name: string, contributes: () => object): Plugin =>
	definePlugin({ name, version: '1.0.0', editor: '*', contributes: contributes as never });

const painter = valueOf('painter', () => ({
	paint: (block: { text: string; byteAt(i: number): number }) => {
		const from = block.byteAt(0);
		return [{ type: 'mark', from, to: from + 3, class: 'painted' }];
	}
}));

const SAME_GRAMMAR: [string, Plugin][] = [
	['a paint', painter],
	[
		'a menu',
		valueOf('tagger', () => ({
			menus: [menu({ label: 'Tags', trigger: '#', rows: () => [], pick: () => {} })]
		}))
	],
	[
		'a command',
		valueOf('logger', () => ({ commands: [command({ id: 'log', title: 'Log', run: () => true })] }))
	],
	[
		'a listener',
		valueOf('listener', () => ({
			setup: (e: { on(n: 'edit', f: () => void): void }) => e.on('edit', () => {})
		}))
	]
];

const memo = valueOf('memos', () => ({
	blocks: [
		lineBlock({
			name: 'memo',
			label: 'Memo',
			match: /^%%(?<text>.*)$/,
			sample: '%%x',
			insert: { none: 'a fixture of the use suite' }
		})
	]
}));

async function mounted() {
	const m = mountEditor<Seam>({ source: SOURCE });
	await m.settle();
	await m.instance.select({ anchor: 4, head: 7 });
	await m.settle();
	return m;
}

describe('a `use` whose grammar does not change', () => {
	it.each(SAME_GRAMMAR)('adding %s keeps the tree and the selection', async (_name, plugin) => {
		const m = await mounted();
		const tree = m.instance.__test.getDocument();
		const before = m.instance.selection;

		m.instance.use([plugin]);
		await m.settle();

		expect(m.instance.__test.getDocument()).toBe(tree);
		expect(m.instance.selection).toEqual(before);
		expect(m.instance.plugins).toEqual([plugin.name]);
	});

	it('shows the paint it adds, and drops it again keeping the selection', async () => {
		const m = await mounted();
		const before = m.instance.selection;
		const marks = () => {
			const node = blockNodeAt(m.instance.__test.getDocument(), [0])!;
			return m.instance.__test.getDecorationEngine().paintOf(node, [0]).marks.length;
		};

		m.instance.use([painter]);
		await m.settle();
		expect(marks()).toBe(1);

		m.instance.use([]);
		await m.settle();
		expect(marks()).toBe(0);
		expect(m.instance.selection).toEqual(before);
	});

	it('leaves undo the step before it', async () => {
		const m = await mounted();
		await m.instance.edit().replace({ from: 0, to: 3 }, 'ONE').commit();
		await m.settle();

		m.instance.use([painter]);
		await m.settle();
		m.instance.run('history.undo');
		await m.settle();

		expect(m.instance.doc.text).toBe(SOURCE);
	});
});

describe('a `use` that changes the grammar', () => {
	it('keeps the bytes and the undo history, and drops the selection', async () => {
		const m = await mounted();
		await m.instance.edit().replace({ from: 0, to: 3 }, 'ONE').commit();
		await m.settle();
		const tree = m.instance.__test.getDocument();

		m.instance.use([memo]);
		await m.settle();

		expect(m.instance.__test.getDocument()).not.toBe(tree);
		expect(m.instance.doc.text).toBe('ONE two\n\nthree\n');
		expect(m.instance.selection).toBeNull();
		m.instance.run('history.undo');
		await m.settle();
		expect(m.instance.doc.text).toBe(SOURCE);
	});
});
