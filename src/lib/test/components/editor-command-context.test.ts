// @vitest-environment jsdom
// Every chord in a mounted editor dispatches against the editor's one command context: a throwing
// plugin command reaches the `error` event, and `keybindings` set after mount apply at once.
// Miss-analysis: no unit test changed `keybindings` after mount or checked the error event.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { command, definePlugin } from '#lib/plugin.js';
import type { EditorError } from '#lib/editor-events.js';
import type { PluginError } from '#lib/schema/plugin-unit.js';

beforeEach(() => {
	installLayoutStubs();
});
afterEach(async () => {
	await destroyMountedEditors();
});

describe("a mounted editor's command context", () => {
	// Miss-analysis: the one row here pinned what the editor did, not what `EditorError` promises.
	it.each([
		['its chord', 'fire', 'chord'],
		['a run by id', 'fire', 'run'],
		['a rejected promise', 'later', 'run'],
		['a throwing `when`', 'asks', 'can']
	] as const)('reports %s as a command naming it and its plugin, once', async (_, id, how) => {
		const kaboom = () => {
			throw new Error('kaboom');
		};
		const commands = [
			command({ id: 'fire', title: 'Fire', chord: 'Mod+Shift+9', run: kaboom }),
			command({ id: 'later', title: 'Later', run: () => Promise.reject(new Error('later')) }),
			command({ id: 'asks', title: 'Asks', when: kaboom, run: () => {} })
		];
		const boom = definePlugin({
			name: 'boom',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ commands })
		});
		const plugins: PluginError[] = [];
		const mounted = mountEditor({
			source: 'alpha\n',
			plugins: [boom],
			onError: (e: PluginError) => plugins.push(e)
		});
		await mounted.settle();
		const errors: EditorError[] = [];
		mounted.instance.__test.getEventChannel().on('error', (e) => errors.push(e));
		selectRange(surfaceAt(mounted, [0]), 0, 0);

		if (how === 'chord')
			await pressKey(surfaceAt(mounted, [0]), { key: '9', ctrlKey: true, shiftKey: true });
		else if (how === 'run') mounted.instance.run(`boom/${id}`);
		else mounted.instance.can(`boom/${id}`);
		await mounted.settle();

		expect(errors.map((e) => [e.origin, e.context])).toEqual([
			['command', { command: `boom/${id}`, plugin: 'boom' }]
		]);
		expect(plugins.map((e) => [e.plugin, e.doing])).toEqual([['boom', `run boom/${id}`]]);
	});

	it('applies keybindings changed after mount on the next press', async () => {
		const mounted = mountEditor({ source: 'alpha\n' });
		mounted.props.keybindings = [{ chord: 'Mod+Shift+9', command: 'format.toggleStrong' }];
		await mounted.settle();
		selectRange(surfaceAt(mounted, [0]), 0, 5);

		await pressKey(surfaceAt(mounted, [0]), { key: '9', ctrlKey: true, shiftKey: true });

		expect(mounted.source()).toBe('**alpha**\n');
	});
});
