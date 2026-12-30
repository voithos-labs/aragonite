// @vitest-environment jsdom
// A details block and the bytes around its summary: a `<summary` line the title row can't hold is
// body text under an empty title, and a drag, a peer's write and Replace All that reach the summary
// line keep the block one.
// Miss-analysis: only `<summary>…</summary>` alone under `<details>` read as a section, so no row
// asked what an edit does beside any other summary.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from '#lib';
import type { CstNode } from '#lib/core/nodes.js';
import type { Block } from '#lib/plugin.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { DETAILS, SUMMARY, detailsGrammar } from '#lib/test/harness/details-grammar.js';
import { makeSearchReplace, scanCompiled } from '#lib/test/harness/search-replace.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { serialize } from '#lib/core/serializer.js';
import { details } from '#packages/details/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { deleteBy, insertBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';

// jsdom lays nothing out, so the point a release names is the one a row sets here.
const RELEASE = vi.hoisted(() => ({ at: null as { path: number[]; offset: number } | null }));
vi.mock('#lib/selection/nearest-block.js', async (original) => {
	const actual = await original<typeof import('#lib/selection/nearest-block.js')>();
	return {
		...actual,
		blockNearPoint: () => RELEASE.at && { endpointHere: () => RELEASE.at }
	};
});

beforeAll(() => {
	installLayoutStubs();
	// jsdom has no `contentEditable` property, which the listener finds a drag's surface by.
	Object.defineProperty(HTMLElement.prototype, 'contentEditable', {
		configurable: true,
		get(this: HTMLElement) {
			return this.getAttribute('contenteditable') ?? 'inherit';
		}
	});
	return () => void delete (HTMLElement.prototype as Partial<HTMLElement>).contentEditable;
});
afterEach(destroyMountedEditors);

type Mounted = MountedEditor<EditorTestSurface>;
const mount = (source: string) => mountSettled<EditorTestSurface>({ source, plugins: [details] });

const shape = (node: CstNode): unknown =>
	node.children ? { [node.kind]: node.children.map(shape) } : [node.kind, node.raw];

/** The document is one section, the tree a reload of its bytes reads. */
function expectOneSection(m: Mounted, at = 0): void {
	const live = m.instance.__test.getDocument().children;
	expect(live[at].kind).toBe(DETAILS);
	const reread = parse(m.source(), { grammar: detailsGrammar() }).children;
	expect(live.map(shape)).toEqual(reread.map(shape));
}

async function selectAcross(m: Mounted, from: number[], to: number[], offset: number) {
	await m.instance.__test.setPathSelection({
		anchor: { path: from, offset: 0 },
		focus: { path: to, offset }
	});
	await m.settle();
}

const focused = () => document.activeElement as HTMLElement;

describe.each([
	['a class on its tag', '<summary class="x">Sum</summary>\n'],
	['no closing tag', '<summary>Sum\n'],
	['its tags on lines of their own', '<summary>\nSum\n</summary>\n']
])('a summary with %s', (_name, summary) => {
	const OPEN = `<details open>\n${summary}\nbody\n\n</details>\n`;

	it('is body text under an empty title', () => {
		const [node] = parse(OPEN, { grammar: detailsGrammar() }).children;
		expect(shape(node)).toEqual({
			[DETAILS]: [
				[SUMMARY, '\n'],
				['htmlBlock', summary],
				['paragraph', 'body\n']
			]
		});
	});

	const type = async (m: Mounted, path: number[], at: number, text: string) => {
		placeCaret(surfaceAt(m, path), at);
		await insertBy('hardware key', surfaceAt(m, path), text);
	};
	const rows: [string, string, (m: Mounted) => Promise<unknown>][] = [
		['a letter in the body', OPEN.replace('body', 'bodyz'), (m) => type(m, [0, 2], 4, 'z')],
		[
			'a fold',
			OPEN.replace('<details open>', '<details>'),
			(m) =>
				m.instance
					.edit()
					.data(m.instance.doc.blocks[0] as Block<{ open: boolean }>, { open: false })
					.commit()
		],
		[
			'a typed title',
			`<details open>\n<summary>T</summary>\n${summary}\nbody\n\n</details>\n`,
			(m) => type(m, [0, 0], 0, 'T')
		],
		[
			'a title typed and emptied',
			`<details open>\n<summary></summary>\n${summary}\nbody\n\n</details>\n`,
			async (m) => {
				await type(m, [0, 0], 0, 'T');
				await m.settle();
				placeCaret(surfaceAt(m, [0, 0]), 1);
				await deleteBy(surfaceAt(m, [0, 0]), 'Backspace');
			}
		],
		[
			'a paste at the body’s start',
			OPEN.replace('<summary', 'P<summary'),
			async (m) => {
				placeCaret(surfaceAt(m, [0, 1]), 0);
				await insertBy('paste', surfaceAt(m, [0, 1]), 'P');
			}
		],
		[
			'a delete from it into the body',
			'<details open>\ndy\n\n</details>\n',
			async (m) => {
				await selectAcross(m, [0, 1], [0, 2], 2);
				await pressHardwareKey(focused(), { key: 'Backspace' });
			}
		]
	];

	it.each(rows)('keeps the section whole through %s', async (_edit, written, edit) => {
		const m = await mount(OPEN);
		await edit(m);
		await m.settle();
		expect(m.source()).toBe(written);
		expectOneSection(m);
	});
});

describe('a dragged word dropped in a section with no summary', () => {
	const BARE = 'drag me\n\n<details open>\n\nbody\n\n</details>\n';

	it.each([
		['its title', [1, 0], 'drag \n\n<details open>\n<summary>me</summary>\n\nbody\n\n</details>\n'],
		['the start of its body', [1, 1], 'drag \n\n<details open>\n\nmebody\n\n</details>\n']
	])('lands in %s', async (_name, path, written) => {
		const m = await mount(BARE);
		const surface = surfaceAt(m, [0]);
		selectRange(surface, 5, 7);
		await m.settle();
		const fire = (type: string) =>
			surface.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
		fire('dragstart');
		RELEASE.at = { path, offset: 0 };
		fire('drop');
		fire('dragend');
		await m.settle();
		expect(m.source()).toBe(written);
		expectOneSection(m, 1);
	});
});

describe('a peer’s write over the summary line', () => {
	const LINE = '<summary>Sum</summary>\n';
	const TAG = '<details open>\n';
	const BODY = '\nbody\n\n</details>\n';

	it.each([
		[
			'removes it',
			TAG + LINE + BODY,
			{ from: TAG.length, to: TAG.length + LINE.length, insert: '' },
			TAG + BODY,
			''
		],
		[
			'adds it',
			TAG + BODY,
			{ from: TAG.length, to: TAG.length, insert: LINE },
			TAG + LINE + BODY,
			'Sum'
		]
	])('%s, the caret in the body kept', async (_name, source, change, written, title) => {
		const m = await mount(source);
		placeCaret(surfaceAt(m, [0, 1]), 2);
		await m.settle();
		m.instance.applyChanges([change]);
		await m.settle();
		expect(m.source()).toBe(written);
		expect((m.instance.doc.blocks[0] as Block).title?.text).toBe(title);
		expect(m.instance.__test.getPathSelection()?.focus).toEqual({ path: [0, 1], offset: 2 });
		expectOneSection(m);
	});
});

describe('Replace All over a summary', () => {
	useFixturePlugins([details]);

	it.each([
		['on the opening line', '<details open><summary>foo</summary>\n\nfoo\n\n</details>\n'],
		['under blank lines', '<details open>\n\n  <summary>foo</summary>\n\nfoo\n\n</details>\n']
	])('%s writes the title where it stands, and the body', async (_name, source) => {
		const h = makeSearchReplace(source);
		await h.sr.replaceAll(scanCompiled(h.doc, 'foo'), 'bar');
		expect(serialize(h.doc)).toBe(source.replaceAll('foo', 'bar'));
	});

	it('leaves a summary with no match as it was written', async () => {
		const h = makeSearchReplace('<details open><summary>S</summary>\n\nfoo\n\n</details>\n');
		await h.sr.replaceAll(scanCompiled(h.doc, 'foo'), 'bar');
		expect(serialize(h.doc)).toBe('<details open><summary>S</summary>\n\nbar\n\n</details>\n');
	});
});
