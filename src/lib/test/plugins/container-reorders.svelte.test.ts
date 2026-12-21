// @vitest-environment jsdom
// A container type that says `reorders: true` trades its body children by Alt+Arrow and a drop, and
// its title row never moves: at the first and last child the box itself moves.
// Miss-analysis: only marked containers reordered, none had a title row, so no row asked what a
// title row trades with.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { resolveDrop, resolveReorderUnit } from '#lib/tree-operations/reorder-unit.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import {
	blockHostAt,
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	pressKeyAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { REORDERING_SHAPES, boxOf, reorderingBoxes } from './fixtures/reordering-boxes';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const docOf = (...blocks: string[]) => blocks.join('\n\n') + '\n';

const mounted = (source: string) =>
	mountSettled<EditorTestSurface>({ source, plugins: [reorderingBoxes, admonitions] });

const alt = (key: 'ArrowUp' | 'ArrowDown') => ({ key, altKey: true });

const grip = (m: MountedEditor, path: number[]) =>
	blockHostAt(m, path).querySelector(':scope > .block-drag-handle') !== null;

describe.each(REORDERING_SHAPES)('$name that reorders', ({ open, close }) => {
	const box = boxOf(open, close);

	it('trades two body children, and reads back as the same box', async () => {
		const m = await mounted(docOf('before', box, 'after'));
		await pressKeyAt(m, [1, 2], 0, alt('ArrowUp'));
		expect(m.source()).toBe(docOf('before', boxOf(open, close, ['two', 'one', 'three']), 'after'));
		expectParseConverged(m.instance.__test.getDocument(), m.instance.__test.getGrammar());
	});

	it('moves the box whole from its first child upwards', async () => {
		const m = await mounted(docOf('before', box, 'after'));
		await pressKeyAt(m, [1, 1], 0, alt('ArrowUp'));
		expect(m.source()).toBe(docOf(box, 'before', 'after'));
	});

	it('moves the box whole from its title row downwards', async () => {
		const m = await mounted(docOf('before', box, 'after'));
		await pressKeyAt(m, [1, 0], 0, alt('ArrowDown'));
		expect(m.source()).toBe(docOf('before', 'after', box));
	});

	it('moves the box whole from its last child downwards', async () => {
		const m = await mounted(docOf('before', box, 'after'));
		await pressKeyAt(m, [1, 3], 0, alt('ArrowDown'));
		expect(m.source()).toBe(docOf('before', 'after', box));
	});

	it('lands a drop aimed above the title row after it, and makes no unit of the row', async () => {
		const m = await mounted(docOf('before', box, 'after'));
		const doc = m.instance.__test.getDocument();
		expect(resolveDrop(doc, [1, 2], 0)).toEqual({
			unit: { parentPath: [1], index: 2, scope: 'container' },
			to: 1
		});
		expect(resolveReorderUnit(doc, [1, 0])?.parentPath).not.toEqual([1]);
	});

	it('pushes no undo entry for an Alt+Arrow with nowhere to go', async () => {
		const m = await mounted(docOf(box));
		const entries = () => m.instance.__test.getUndoStack().undo.length;
		const before = entries();
		await pressKeyAt(m, [0, 1], 0, alt('ArrowUp'));
		expect([m.source(), entries()]).toEqual([docOf(box), before]);
	});

	it('draws a grip on a body child a reader picks up whole, and none on its title row', async () => {
		const m = await mounted(docOf(boxOf(open, close, ['```\ncode\n```', 'two'])));
		expect([0, 1, 2].map((i) => grip(m, [0, i]))).toEqual([false, true, false]);
		expect(blockHostAt(m, [0, 0]).classList.contains('reorder-host')).toBe(false);
	});
});

describe('a `:::` box that leaves `reorders` out', () => {
	it('moves whole from a body child, and draws no grip inside', async () => {
		const box = boxOf(':::boxed T', ':::', ['one', '```\ncode\n```', 'three']);
		const m = await mounted(docOf('before', box, 'after'));
		expect([0, 1, 2, 3].map((i) => grip(m, [1, i]))).toEqual([false, false, false, false]);
		await pressKeyAt(m, [1, 2], 0, alt('ArrowUp'));
		expect(m.source()).toBe(docOf(box, 'before', 'after'));
	});
});

// The floor runs on every kind that reorders, so the kinds with no title row keep their rows.
const UNTITLED = [
	{
		name: 'an alert',
		of: (body: string[]) => '> [!NOTE]\n' + body.map((b) => `> ${b}`).join('\n>\n'),
		item: (i: number) => [1, i],
		grips: 0
	},
	{
		name: 'a list',
		of: (body: string[]) => body.map((b) => `- ${b}`).join('\n'),
		item: (i: number) => [1, i, 0],
		grips: 3
	}
];

describe.each(UNTITLED)('$name, which reorders with no title row', ({ of, item, grips }) => {
	const doc = (body = ['one', 'two', 'three']) => docOf('TOP', of(body), 'TAIL');

	it('moves whole from its first child upwards and from its last child downwards', async () => {
		const m = await mounted(doc());
		await pressKeyAt(m, item(0), 0, alt('ArrowUp'));
		expect(m.source()).toBe(docOf(of(['one', 'two', 'three']), 'TOP', 'TAIL'));
		await pressKeyAt(m, [0, ...item(2).slice(1)], 0, alt('ArrowDown'));
		expect(m.source()).toBe(docOf('TOP', of(['one', 'two', 'three']), 'TAIL'));
	});

	it('trades its children in between, each with a grip where the reader picks it up', async () => {
		const m = await mounted(doc());
		expect(blockHostAt(m, [1]).querySelectorAll('.block-drag-handle')).toHaveLength(grips);
		await pressKeyAt(m, item(1), 0, alt('ArrowUp'));
		expect(m.source()).toBe(doc(['two', 'one', 'three']));
	});
});
