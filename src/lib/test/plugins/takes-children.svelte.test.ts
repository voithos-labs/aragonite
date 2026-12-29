// @vitest-environment jsdom
// Where a box's type takes pasted blocks as children, the places a paste stays in the line: plain
// text, code, a block nested deeper in the box, a range, and an answer that throws.
// Miss-analysis: a type had no say in a paste inside it, so no row asked which carets keep the line.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { colonLines, container, definePlugin, type Doc } from '#lib/plugin.js';
import type { PluginError } from '#lib/schema/plugin-unit.js';
import type { SelectionPoint } from '#lib/selection/primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

/** A `:::slides` type taking every paste as children, or answering with `takes`. */
const slides = (takes: (pasted: Doc) => boolean = () => true) =>
	definePlugin({
		name: 'slides',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				container<{ name: string }>({
					name: 'slides',
					label: 'Slides',
					lines: colonLines({ names: ['slides'], title: { label: 'Slides title' } }),
					sample: ':::slides T\n\none\n\n:::\n',
					insert: { none: 'a test block type' },
					takesChildren: takes
				})
			]
		})
	});

const boxOf = (...body: string[]) => `:::slides T\n\n${body.join('\n\n')}\n\n:::\n`;

async function pasteAt(
	m: MountedEditor,
	anchor: SelectionPoint,
	text: string,
	{ focus = anchor, plain = false } = {}
) {
	await m.instance.__test.setPathSelection({ anchor, focus });
	await m.settle();
	await pasteInto(m, text, plain);
}

/** Pastes `text` into the focused block. */
async function pasteInto(m: MountedEditor, text: string, plain = false) {
	const at = document.activeElement as HTMLElement;
	if (plain) await pressKey(at, { key: 'V', ctrlKey: true, shiftKey: true });
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: { types: ['text/plain'], getData: () => text, files: [], items: [] }
	});
	at.dispatchEvent(event);
	await m.settle();
}

const point = (path: number[], offset: number): SelectionPoint => ({ path, offset });

describe('a paste in a box that takes children', () => {
	it('lands after the caret’s child', async () => {
		const m = await mountSettled({ source: boxOf('one', 'two'), plugins: [slides()] });
		await pasteAt(m, point([0, 1], 3), 'new');
		expect(m.source()).toBe(boxOf('one', 'new', 'two'));
	});

	const STAYS: [string, string, SelectionPoint, string, Parameters<typeof pasteAt>[3]][] = [
		['plain text', boxOf('one', 'two'), point([0, 1], 3), boxOf('onenew', 'two'), { plain: true }],
		['code', boxOf('```\nx\n```', 'two'), point([0, 1], 5), boxOf('```\nxnew\n```', 'two'), {}],
		['a quote inside', boxOf('> one', 'two'), point([0, 1, 0], 3), boxOf('> onenew', 'two'), {}],
		[
			'a range',
			boxOf('one', 'two'),
			point([0, 1], 0),
			boxOf('new', 'two'),
			{ focus: point([0, 1], 3) }
		]
	];
	for (const [name, source, at, after, options] of STAYS)
		it(`stays in the line from ${name}`, async () => {
			const m = await mountSettled({ source, plugins: [slides()] });
			await pasteAt(m, at, 'new', options);
			expect(m.source()).toBe(after);
		});

	it('replaces a picture selected whole, since the box stacks its children', async () => {
		const m = await mountSettled({ source: boxOf('![a](a.png)', 'two'), plugins: [slides()] });
		m.instance.__test.getBlockComponent([0, 1])!.enterEdgeWidget!('start');
		await m.settle();
		await pasteInto(m, '![n](n.png)');
		expect(m.source()).toBe(boxOf('![n](n.png)', 'two'));
	});

	it('stays in the line where the type throws, which is reported', async () => {
		const errors: PluginError[] = [];
		const throws = slides(() => {
			throw new Error('boom');
		});
		const m = await mountSettled({
			source: boxOf('one', 'two'),
			plugins: [throws],
			onError: (error: PluginError) => errors.push(error)
		});
		await pasteAt(m, point([0, 1], 3), 'new');
		expect(m.source()).toBe(boxOf('onenew', 'two'));
		expect(errors.map(({ plugin, doing }) => [plugin, doing])).toEqual([
			['slides', 'take children']
		]);
	});
});
