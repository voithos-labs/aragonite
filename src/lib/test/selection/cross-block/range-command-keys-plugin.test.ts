// @vitest-environment jsdom
// A plugin command bound to run after a range's removal is a command key over a range in its own
// kind's blocks, on Enter and on a chord no built-in kind binds alike. Enter over whole blocks under
// one runs where text typed over them would land, not in the plugin's block.
// Miss-analysis: every command-key row bound a built-in command, so no row asked a plugin's; then
// a value command read no `overRange`, so its rows were never written.
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { command, definePlugin, lineBlock, type Block } from '#lib/plugin.js';
import type { EditorSelection } from '#lib/selection/primitives.js';
import type { PluginsProp } from '#lib/schema/plugin-unit.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

type Seam = { ownsRange(): boolean };

/** An `@@ ` line as a plugin value whose block type binds two keys, each recording its text. */
function valuePin(ran: (text: string) => void) {
	const run = (_: unknown, block: Block) => void ran(block.text);
	const enter = command<Block<never>>({
		id: 'enter',
		title: 'Enter',
		overRange: 'afterRemoval',
		run
	});
	const mark = command<Block<never>>({ id: 'mark', title: 'Mark', overRange: 'afterRemoval', run });
	const pin = lineBlock({
		name: 'pin',
		label: 'Pin',
		match: /^@@ (?<text>.*)$/,
		sample: '@@ x',
		insert: { none: 'a test block type' },
		// Takes no joined text.
		role: 'object',
		chords: { Enter: enter, 'Mod+Shift+Enter': mark }
	});
	return definePlugin({
		name: 'pin',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [pin] })
	});
}

describe('a value command that runs after the removal, over a range', () => {
	const pinLeafPlugin = valuePin;
	for (const [name, key] of [
		['Enter', { key: 'Enter' }],
		['Mod+Shift+Enter', { key: 'Enter', ctrlKey: true, shiftKey: true }]
	] as const) {
		it(`${name} removes the range, then runs in the plugin's block`, async () => {
			const ran = vi.fn();
			const mounted = mountEditor<Seam>({
				source: '@@ one\n\nbeta\n',
				plugins: [pinLeafPlugin(ran)]
			});
			await mounted.settle();
			await mounted.instance.__test.setPathSelection({
				anchor: { path: [0], offset: 4 },
				focus: { path: [1], offset: 2 }
			});
			await mounted.settle();

			await pressKey(surfaceAt(mounted, [1]), key);

			// The kind takes no joined text, so what follows the range keeps its own line.
			expect(mounted.source()).toBe('@@ o\nta\n');
			expect(ran).toHaveBeenCalledTimes(1);
			expect(ran).toHaveBeenCalledWith('@@ o\n');
		});
	}

	// Over whole blocks the place a line break takes is a paragraph opened where they stood, so the
	// keymap read is that paragraph's, not the plugin block's above.
	it('Enter over whole blocks under the plugin block opens a line where they stood', async () => {
		const enterOverWholeBlocks = async (plugins: PluginsProp) => {
			const source = '@@ one\n\n---\n\n***\n';
			const mounted = mountEditor<Seam>({ source, plugins });
			await mounted.settle();
			// The public selection names text positions; the editor's restore takes blocks held whole too.
			const dividers = {
				anchor: { path: [1], wholeBlock: true },
				focus: { path: [2], wholeBlock: true }
			} as unknown as EditorSelection;
			await mounted.instance.__test.setPathSelection(dividers);
			await mounted.settle();
			// A key over blocks held whole is pressed where focus is: the editor's hidden input.
			await pressKey(document.activeElement as HTMLElement, { key: 'Enter' });
			const after = mounted.source();
			await destroyMountedEditors();
			return after;
		};
		const ran = vi.fn();

		const withPlugin = await enterOverWholeBlocks([pinLeafPlugin(ran)]);

		expect(ran).not.toHaveBeenCalled();
		expect(withPlugin).toBe('@@ one\n\n\n');
		expect(withPlugin).toBe(await enterOverWholeBlocks([]));
	});
});
