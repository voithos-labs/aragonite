// @vitest-environment jsdom
// A plugin's `container` read by the editors that run its plugin: its lines read through the shape's
// own line syntax, its children drawn where its drawing puts them, its bytes written by the editor.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { definePlugin } from '#lib/schema/plugin-install.js';
import { container } from '#lib/components/block-makers/container.js';
import { builtin } from '#lib/components/block-makers/builtin.js';
import { registerBlockKind } from '#lib/schema/block-kind-descriptor.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { textBlockView } from '#lib/components/blocks/text/text-block-view.js';
import type { ContainerSpec } from '#lib/schema/container-block.js';
import type { ContainerDrawContext } from '#lib/schema/drawing.js';
import type { PluginError } from '#lib/schema/plugin-unit.js';
import { takeDevWarnsOf } from '#lib/test/support/warn-gate.js';
import {
	blockHostAt,
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	pressKeyAt,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

/** A plugin with one container type. */
function boxes<D extends object>(
	spec: Partial<ContainerSpec<D>> & Pick<ContainerSpec<D>, 'lines'>
) {
	return definePlugin({
		name: 'boxes',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				container<D>({
					name: 'box',
					label: 'Box',
					sample: '%> x',
					insert: { none: 'a test block type' },
					...spec
				} as ContainerSpec<D>)
			]
		})
	});
}

const MARKED = { shape: 'marked', first: '%> ', rest: '%> ', reads: /^%> ?/, lazy: true } as const;

const NOTE_LINES = {
	shape: 'indented',
	open: /^\[\^(\w+)\]: ?/,
	data: (match: RegExpExecArray) => ({ label: match[1] }),
	first: (data: { label: string }) => `[^${data.label}]: `,
	rest: () => '    ',
	lazy: true
} as const;

/** A plugin whose container sits under a `%> [!TYPE]` head line that holds no child. */
function headed() {
	return definePlugin({
		name: 'boxes',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				container({
					name: 'alert',
					label: 'Alert',
					sample: '%> [!NOTE]\n%> x',
					insert: { none: 'a test block type' },
					lines: {
						...MARKED,
						head: {
							match: /^\[!(\w+)\]$/,
							data: (match: RegExpExecArray) => ({ type: match[1] }),
							write: (data: { type: string }) => `[!${data.type}]`
						}
					}
				})
			]
		})
	});
}

type Mounted = ReturnType<typeof mountEditor>;

const kinds = (m: Mounted, paths: number[][]) =>
	paths.map((path) => m.instance.getBlockKindAt(path));
const rawAt = (m: Mounted, i: number) =>
	(m.instance.__test as { getDocument(): { children: { raw: string }[] } }).getDocument().children[
		i
	].raw;

describe('a marked container', () => {
	it('holds the blocks its lines hold, a lazy line among them, and ends at a blank line', async () => {
		const source = '%> # Title\n%> some text\nlazy\n\nafter\n';
		const m = mountEditor({ source, plugins: [boxes({ lines: MARKED })] });
		await m.settle();
		expect(kinds(m, [[0], [0, 0], [0, 1], [1]])).toEqual([
			'boxes/box',
			'heading',
			'paragraph',
			'paragraph'
		]);
		expect(rawAt(m, 0)).toBe('%> # Title\n%> some text\nlazy\n');
		expect(m.instance.__test.readSource()).toBe(source);
	});

	it('takes Enter in a child as a new child, a marked blank line between the two', async () => {
		const m = mountEditor({ source: '%> one\n', plugins: [boxes({ lines: MARKED })] });
		await m.settle();
		await pressKeyAt(m, [0, 0], 3, { key: 'Enter' });
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('%> one\n%>\n%>\n');
		expect(kinds(m, [[0, 1]])).toEqual(['paragraph']);
	});

	it('is a paragraph in an editor that does not run its plugin', async () => {
		const m = mountEditor({ source: '%> text\n', plugins: [] });
		await m.settle();
		expect(kinds(m, [[0]])).toEqual(['paragraph']);
	});

	it('draws its children where its drawing puts them, and a child edit writes its markers', async () => {
		const draw = (_block: unknown, ctx: ContainerDrawContext) => {
			const dom = document.createElement('aside');
			dom.className = 'drawn-box';
			dom.append(ctx.children);
			return { dom };
		};
		const m = mountEditor({ source: '%> one\n', plugins: [boxes({ lines: MARKED, draw })] });
		await m.settle();
		expect(
			blockHostAt(m, [0]).querySelector('.drawn-box [data-block-path="[0,0]"]')
		).not.toBeNull();
		typeInto(surfaceAt(m, [0, 0]), 'one two');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('%> one two\n');
	});

	it('under a head line reads its data there and keeps the head as spelled', async () => {
		const m = mountEditor({ source: '%> [!NOTE]\n%> one\n', plugins: [headed()] });
		await m.settle();
		expect(kinds(m, [[0], [0, 0]])).toEqual(['boxes/alert', 'paragraph']);
		typeInto(surfaceAt(m, [0, 0]), 'one two');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('%> [!NOTE]\n%> one two\n');
	});

	// Miss-analysis: a headed container had no child spans until its first rebuild, so no splice
	// inside a freshly read one asked for the window inside it.
	it('under a head line takes a write inside it without its first child read as a table head', async () => {
		const source = '%> [!NOTE]\n%> same\n%>\n%> same\n%>\n%> same\n%>\n%> same\n\nafter\n';
		const m = mountEditor({ source, plugins: [headed()] });
		await m.settle();
		const at = source.lastIndexOf('same');
		const draft = m.instance.edit().replace({ from: at, to: at + 4 }, 'other');
		expect(await draft.commit()).toEqual({ ok: true });
		await m.settle();
		expect(m.instance.__test.readSource()).toBe(source.slice(0, at) + 'other\n\nafter\n');
	});

	it('is tried before the type it names in `before`', async () => {
		const quoteLike = { ...MARKED, first: '> ', rest: '> ', reads: /^ {0,3}> ?/ };
		const m = mountEditor({
			source: '> text\n',
			plugins: [boxes({ lines: quoteLike, before: builtin.blocks.blockquote })]
		});
		await m.settle();
		expect(kinds(m, [[0]])).toEqual(['boxes/box']);
	});
});

describe('an indented container', () => {
	it('reads its data from the first line and takes a blank line only when an indented one follows', async () => {
		const source = '[^a]: first\n\n    second\n\nafter\n';
		const m = mountEditor({ source, plugins: [boxes({ lines: NOTE_LINES })] });
		await m.settle();
		expect(kinds(m, [[0], [0, 0], [0, 1], [1]])).toEqual([
			'boxes/box',
			'paragraph',
			'paragraph',
			'paragraph'
		]);
		expect(rawAt(m, 0)).toBe('[^a]: first\n\n    second\n');
		expect(m.instance.__test.readSource()).toBe(source);
	});

	it('shows its marker ahead of its first child, and writes it back after an edit', async () => {
		const m = mountEditor({ source: '[^a]: first\n', plugins: [boxes({ lines: NOTE_LINES })] });
		await m.settle();
		expect(blockHostAt(m, [0]).textContent).toContain('[^a]: ');
		typeInto(surfaceAt(m, [0, 0]), 'first word');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('[^a]: first word\n');
	});
});

describe("a marked line shape's `reads`", () => {
	it('that stops short of a marker it writes throws where the type registers (G1.191)', () => {
		const kind = declarePluginKind('shortreads');
		expect(() =>
			registerBlockKind(kind, {
				view: textBlockView(),
				label: 'Short',
				editable: true,
				supportsInline: false,
				gapEdges: 'none',
				mergeRole: 'container',
				container: { lines: { ...MARKED, reads: /^%>/ } }
			})
		).toThrow(/must read the marker "%> " whole/);
	});
});

// Miss-analysis: every container in the suites read its data as an object, so none wrote a
// string spread into its characters, which is where `[object Object]` came from.
describe('a container whose data is not an object', () => {
	const INDENTED = {
		...NOTE_LINES,
		data: (match: RegExpExecArray) => match[1],
		first: (label: string) => `[^${label}]: `
	};
	const HEADED = {
		...MARKED,
		head: {
			match: /^\[!(\w+)\]$/,
			data: (match: RegExpExecArray) => match[1],
			write: (type: string) => `[!${type}]`
		}
	};

	// An array spreads into index keys as a string does, and a copy of the node keeps no array.
	const ARRAY = {
		...NOTE_LINES,
		data: (match: RegExpExecArray) => [match[1]],
		first: (data: string[]) => `[^${data[0]}]: `
	};

	it.each([
		['an indented one', INDENTED, '[^a]: first\n', 'a string'],
		['one under a head line', HEADED, '%> [!NOTE]\n%> first\n', 'a string'],
		['one whose data is an array', ARRAY, '[^a]: first\n', 'an array']
	])('leaves its plugin out at install, %s', async (_, lines, source, what) => {
		const errors: PluginError[] = [];
		const plugin = boxes({ lines: lines as never, sample: source });
		const m = mountEditor({ source, plugins: [plugin], onError: (e) => errors.push(e) });
		await m.settle();
		expect(errors.map((e) => [e.doing, (e.cause as Error).message])).toEqual([
			[
				'install',
				`plugin 'boxes' has the block type 'boxes/box', whose data is ${what}: a container's data must be an object`
			]
		]);
		expect(m.instance.plugins).not.toContain('boxes');
		expect(m.instance.__test.readSource()).toBe(source);
	});

	// Miss-analysis: the check runs the author's line reading at install, where nothing parses yet,
	// and no row gave it a reading that throws.
	it.each([
		['its data', { ...NOTE_LINES, data: () => thrown('no data') }, 'Error: no data'],
		['its first marker', { ...NOTE_LINES, first: () => thrown('no marker') }, 'Error: no marker']
	])(
		'whose sample throws in %s leaves its plugin out, the editor mounted',
		async (_, lines, said) => {
			const errors: PluginError[] = [];
			const plugin = boxes({ lines: lines as never, sample: '[^a]: first' });
			const m = mountEditor({
				source: 'plain\n',
				plugins: [plugin],
				onError: (e) => errors.push(e)
			});
			await m.settle();
			expect(errors.map((e) => [e.doing, (e.cause as Error).message])).toEqual([
				[
					'install',
					`plugin 'boxes' has the block type 'boxes/box', which throws reading its sample (${said})`
				]
			]);
			expect(m.instance.plugins).not.toContain('boxes');
			expect(m.instance.__test.readSource()).toBe('plain\n');
		}
	);

	// Miss-analysis: the install check reads the type's sample alone, and no row wrote data read
	// from a line the sample doesn't hold, or handed in by a draft.
	const BY_LINE = {
		...NOTE_LINES,
		data: (match: RegExpExecArray) => (match[1] === 'obj' ? { label: 'obj' } : match[1]),
		first: (data: { label: string } | string) =>
			`[^${typeof data === 'string' ? data : data.label}]: `
	};
	const warned = (what: string) => [
		`boxes/box: its data is ${what}, where a container's data must be an object`
	];

	it.each([
		['a string, in a type with no sample', INDENTED, undefined, 'a string'],
		['a string, from a line its sample reads as an object', BY_LINE, '[^obj]: x', 'a string'],
		['an array, in a type with no sample', ARRAY, undefined, 'an array']
	])('warns in a dev build where its writer is handed %s', async (_, lines, sample, what) => {
		const plugin = boxes({ lines: lines as never, sample: sample as never });
		const m = mountEditor({ source: '[^a]: first\n', plugins: [plugin] });
		await m.settle();
		typeInto(surfaceAt(m, [0, 0]), 'first word');
		await m.settle();
		expect(m.instance.__test.readSource()).toContain('first word');
		expect([...new Set(takeDevWarnsOf('container-data').map((w) => w.message))]).toEqual(
			warned(what)
		);
	});

	it('warns in a dev build where a draft hands its writer a string', async () => {
		const m = mountEditor({ source: '[^a]: first\n', plugins: [boxes({ lines: NOTE_LINES })] });
		await m.settle();
		const [box] = m.instance.doc.blocks;
		const result = await m.instance
			.edit()
			.data(box, 'b' as never)
			.commit();
		await m.settle();
		expect([...new Set(takeDevWarnsOf('container-data').map((w) => w.message))]).toEqual(
			warned('a string')
		);
		// The string spreads under the data its first line reads, which writes the same bytes back.
		expect({ result, source: m.instance.__test.readSource() }).toEqual({
			result: { ok: false, reason: 'empty', message: 'it writes only the bytes already there' },
			source: '[^a]: first\n'
		});
	});
});

function thrown(message: string): never {
	throw new Error(message);
}
