// @vitest-environment jsdom
// Enter in the title of a closed section opens it and goes on as Enter in an open one's does, the
// opening and any line it adds one undo step, for every type that folds.
// Miss-analysis: a row held that Enter there does nothing, and none typed a title and then the
// body, which is how a section with no `open` is written.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { colonLines, container, definePlugin } from '#lib/plugin.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { details } from '#packages/details/src/index.js';
import { foldsPlugin } from '../../../../routes/test/plugins/folds/folds-plugin.js';
import { shrinkPlugin } from '../../../../routes/test/plugins/shrink/shrink-plugin.js';
import { FOLD_LINES, folds, optionalFolds, type FoldData } from '#lib/test/harness/fold-fixture.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { insertBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

type Mounted = MountedEditor<EditorTestSurface>;

const spoilers = definePlugin({
	name: 'spoilers',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container<{ name: string }>({
				name: 'spoiler',
				label: 'Spoiler',
				lines: colonLines({ names: ['spoiler', 'shown'] }),
				closable: {
					closed: (data) => data.name === 'spoiler',
					set: (_data, closed) => ({ name: closed ? 'spoiler' : 'shown' })
				},
				sample: ':::spoiler T\nbody\n:::\n',
				insert: { none: 'a test block type' }
			})
		]
	})
});

const caretOf = (m: Mounted) => m.instance.__test.getPathSelection();

async function pressAt(m: Mounted, path: number[], offset: number, init: KeyboardEventInit) {
	placeCaret(surfaceAt(m, path), offset);
	await pressHardwareKey(surfaceAt(m, path), init);
	await m.settle();
}

async function history(m: Mounted, command: 'history.undo' | 'history.redo') {
	m.instance.run(command);
	await m.settle();
}

const DETAILS_ROWS: [string, string, number[], number, string?][] = [
	['text in its body', '<details>\n<summary>Sum</summary>\n\nbody\n\n</details>\n', [0, 0], 3],
	[
		'the caret inside its title',
		'<details>\n<summary>Sum</summary>\nbody\n</details>\n',
		[0, 0],
		1
	],
	['one empty line', '<details>\n<summary>Sum</summary>\n\n</details>\n', [0, 0], 3],
	[
		'no body line',
		'<details>\n<summary>Sum</summary>\n</details>\n',
		[0, 0],
		3,
		'<details open>\n<summary>Sum</summary>\n\n</details>\n'
	],
	['no summary', '<details>\n\nbody\n\n</details>\n', [0, 0], 0],
	[
		'a picture first',
		'<details>\n<summary>Sum</summary>\n\n![p](p.png)\n\n</details>\n',
		[0, 0],
		3
	],
	['a heading first', '<details>\n<summary>Sum</summary>\n\n# head\n\n</details>\n', [0, 0], 3],
	[
		'a section inside another',
		'<details open>\n<summary>O</summary>\n\n<details>\n<summary>I</summary>\n\nin\n\n</details>\n\n</details>\n',
		[0, 1, 0],
		1
	],
	[
		'a quote around it',
		'> <details>\n> <summary>Sum</summary>\n>\n> body\n>\n> </details>\n',
		[0, 0, 0],
		3
	],
	[
		'a list item around it',
		'- <details>\n  <summary>Sum</summary>\n\n  body\n\n  </details>\n',
		[0, 0, 0, 0],
		3
	],
	['no last line break', '<details>\n<summary>Sum</summary>\n\nbody\n\n</details>', [0, 0], 3],
	['CRLF', '<details>\r\n<summary>Sum</summary>\r\n\r\nbody\r\n\r\n</details>\r\n', [0, 0], 3]
];

const fold = (word: string) => `[${word}]\ntitle: T\n\nbody\n\n[/${word}]\n`;
const OTHER_TYPES: [string, PluginList, string, string, number][] = [
	['the neutral type', [folds], fold('fold'), '[fold open]', 1],
	[
		'a neutral type with no title line',
		[optionalFolds],
		'[fold]\n\nbody\n\n[/fold]\n',
		'[fold open]',
		0
	],
	['the folds harness type', [foldsPlugin], fold('fold'), '[fold open]', 1],
	['the shrink harness type', [shrinkPlugin], fold('shrink'), '[shrink open]', 1],
	['a colon type', [spoilers], ':::spoiler T\nbody\n:::\n', ':::shown T', ':::spoiler T'.length]
];

const ROWS = [
	...DETAILS_ROWS.map(([name, closed, title, offset, after]) => {
		// The innermost closed tag is the one the title belongs to.
		const at = closed.lastIndexOf('<details>');
		const opened = closed.slice(0, at) + '<details open>' + closed.slice(at + 9);
		return { name, plugins: [details], closed, title, offset, opened, after: after ?? opened };
	}),
	...OTHER_TYPES.map(([name, plugins, closed, line, offset]) => {
		const opened = line + closed.slice(closed.indexOf('\n'));
		return { name, plugins, closed, title: [0, 0], offset, opened, after: opened };
	})
];

describe.each(ROWS)('Enter in a closed title: $name', (row) => {
	const { plugins, closed, title, offset, opened, after } = row;
	const mount = (source: string) => mountSettled<EditorTestSurface>({ source, plugins });

	it('opens the section and lands where an open one lands', async () => {
		const m = await mount(closed);
		await pressAt(m, title, offset, { key: 'Enter' });
		expect(m.source()).toBe(after);
		const landed = caretOf(m);
		expect(landed?.focus.path).toEqual([...title.slice(0, -1), 1]);

		const open = await mount(opened);
		// A `:::` row's offsets count its name, which the opening rewrites.
		await pressAt(open, title, Math.min(offset, open.source().indexOf('\n')), { key: 'Enter' });
		expect(landed).toEqual(caretOf(open));
	});

	it('is one undo step, which gives the caret back to the title, and one redo', async () => {
		const m = await mount(closed);
		await pressAt(m, title, offset, { key: 'Enter' });
		const landed = caretOf(m);
		await history(m, 'history.undo');
		expect(m.source()).toBe(closed);
		expect(caretOf(m)?.focus).toEqual({ path: title, offset });
		expect(m.instance.can('history.undo')).toBe(false);
		await history(m, 'history.redo');
		expect(m.source()).toBe(after);
		expect(caretOf(m)?.focus.path).toEqual(landed?.focus.path);
	});
});

describe('a closed section written by hand', () => {
	it.each(['live', 'source'] as const)('(%s) keeps the title and the body apart', async (mode) => {
		const m = await mountSettled<EditorTestSurface>({
			source: '',
			plugins: [details],
			presentationMode: mode
		});
		placeCaret(surfaceAt(m, [0]), 0);
		for (const typed of ['<details>', 'Enter', '</details>', 'Title', 'Enter', 'body']) {
			const el = () => document.activeElement as HTMLElement;
			if (typed === 'Enter') await pressHardwareKey(el(), { key: 'Enter' });
			else for (const letter of typed) await insertBy('hardware key', el(), letter);
			await m.settle();
		}
		expect(m.source()).toBe('<details open>\n<summary>Title</summary>\n\nbody\n</details>\n');
	});
});

describe('what stays as it was', () => {
	const CLOSED = 'above\n\n<details>\n<summary>Sum</summary>\n\nbody\n\n</details>\n\nbelow\n';
	const mount = (source: string) => mountSettled<EditorTestSurface>({ source, plugins: [details] });

	it('Enter in an open section’s title writes nothing', async () => {
		const m = await mount(CLOSED.replace('<details>', '<details open>'));
		await pressAt(m, [1, 0], 3, { key: 'Enter' });
		expect(m.source()).toBe(CLOSED.replace('<details>', '<details open>'));
		expect(caretOf(m)?.focus).toEqual({ path: [1, 1], offset: 0 });
		expect(m.instance.can('history.undo')).toBe(false);
	});

	it.each([
		['ArrowDown', {}, [2]],
		['ArrowRight', {}, [2]],
		['Shift+Enter', { key: 'Enter', shiftKey: true }, [1, 0]]
	])('%s at a closed title opens nothing', async (key, init, path) => {
		const m = await mount(CLOSED);
		await pressAt(m, [1, 0], 3, { key, ...init });
		expect(m.source()).toBe(CLOSED);
		expect(caretOf(m)?.focus.path).toEqual(path);
	});

	it('Enter in reading mode writes nothing', async () => {
		const m = await mount(CLOSED);
		m.props.presentationMode = 'reading';
		await m.settle();
		await pressHardwareKey(surfaceAt(m, [1, 0]), { key: 'Enter' });
		await m.settle();
		expect(m.source()).toBe(CLOSED);
	});

	it('Enter leaves the caret where the type’s own `set` keeps the section closed', async () => {
		const stuck = definePlugin({
			name: 'folds',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({
				blocks: [
					container<FoldData>({
						name: 'fold',
						label: 'Fold',
						lines: FOLD_LINES,
						closable: { closed: (data) => !data.open, set: (data) => data },
						sample: fold('fold'),
						insert: { none: 'a test block type' }
					})
				]
			})
		});
		const m = await mountSettled<EditorTestSurface>({ source: fold('fold'), plugins: [stuck] });
		const errors: unknown[] = [];
		m.instance.on('error', (e) => void errors.push(e));
		await pressAt(m, [0, 0], 1, { key: 'Enter' });
		expect(m.source()).toBe(fold('fold'));
		expect(caretOf(m)?.focus).toEqual({ path: [0, 0], offset: 1 });
		expect(m.instance.can('history.undo')).toBe(false);
		expect(errors).toEqual([]);
	});
});
