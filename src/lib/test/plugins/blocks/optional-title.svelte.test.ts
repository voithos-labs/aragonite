// @vitest-environment jsdom
// A fenced container whose title line may be missing, on the opening line or under blank lines:
// each spelling reads, its opening lines stay as written until the title changes, and every byte of
// it maps to a caret and back.
// Miss-analysis: every fenced container a test read held its title alone on the line under the
// opening one, so no row asked for another spelling.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse, serialize } from '#lib';
import type { CstNode, PluginBlockKind } from '#lib/core/nodes.js';
import { READS_LINES } from '#lib/core/strip-lines.js';
import { displayLength, splitLines } from '#lib/core/lines.js';
import { container, definePlugin, fencedLines, type Block } from '#lib/plugin.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { writeContainerRaw } from '#lib/schema/container-writer.js';
import { blockByteOfLeaf, leafAtBlockByte } from '#lib/tree-operations/container-offsets.js';
import { ownLinesRewritten } from '#lib/tree-operations/node-primitives.js';
import { details } from '#packages/details/src/index.js';
import { FOLD_LINES, folds, optionalFolds } from '#lib/test/harness/fold-fixture.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	deleteBy,
	INSERTION_ROUTES,
	insertBy,
	pressHardwareKey
} from '#lib/test/harness/insertion-routes.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

type Mounted = MountedEditor<EditorTestSurface>;

/** One container type's syntax: its tags, and the line `write` spells for a title. */
interface Syntax {
	name: string;
	plugins: PluginList;
	kind: string;
	tag: string;
	openTag: string;
	title(text: string): string;
	close: string;
}

const FOLD: Syntax = {
	name: 'fold',
	plugins: [optionalFolds],
	kind: 'folds/fold',
	tag: '[fold]',
	openTag: '[fold open]',
	title: (text) => `title: ${text}`,
	close: '[/fold]'
};

const DETAILS: Syntax = {
	name: 'details',
	plugins: [details],
	kind: 'details/details',
	tag: '<details>',
	openTag: '<details open>',
	title: (text) => `<summary>${text}</summary>`,
	close: '</details>'
};

const TYPES = [FOLD, DETAILS];

const grammarOf = (plugins: PluginList) =>
	listGrammar(plugins, ({ cause }) => {
		throw cause;
	}).grammar;

/** The spellings each type reads: the opening lines, the title they hold, and the body under them. */
const SPELLINGS: {
	name: string;
	head(s: Syntax, tag: string): string;
	title: string;
	body: string;
}[] = [
	{ name: 'no title', head: (_, tag) => `${tag}\n`, title: '', body: '\nbody\n\n' },
	{ name: 'no title, no blank lines', head: (_, tag) => `${tag}\n`, title: '', body: 'body\n' },
	{
		name: 'the title on the opening line',
		head: (s, tag) => `${tag} ${s.title('Sum')}\n`,
		title: 'Sum',
		body: '\nbody\n\n'
	},
	{
		name: 'an indented title',
		head: (s, tag) => `${tag}\n  ${s.title('Sum')}\n`,
		title: 'Sum',
		body: '\nbody\n\n'
	},
	{
		name: 'a title under blank lines',
		head: (s, tag) => `${tag}\n\n \n${s.title('Sum')}\n`,
		title: 'Sum',
		body: '\nbody\n\n'
	},
	{
		name: 'an empty title line',
		head: (s, tag) => `${tag}\n${s.title('')}\n`,
		title: '',
		body: '\nbody\n\n'
	}
];

const CASES = TYPES.flatMap((syntax) =>
	SPELLINGS.flatMap((spelling) =>
		(['\n', '\r\n'] as const).map((eol) => {
			const ended = (text: string) => text.replace(/\n/g, eol);
			const bytes = (tag: string, body = spelling.body) =>
				ended(spelling.head(syntax, tag) + body + syntax.close + '\n');
			/** The section with its opening lines in the type's own spelling. */
			const own = (title: string) =>
				ended(`${syntax.openTag}\n${syntax.title(title)}\n${spelling.body}${syntax.close}\n`);
			const name = `${syntax.name}, ${spelling.name}${eol === '\n' ? '' : ', CRLF'}`;
			return { name, syntax, spelling, bytes, own, ended };
		})
	)
);

const mount = (source: string, { plugins }: Syntax) =>
	mountSettled<EditorTestSurface>({ source, plugins });

async function typeAt(m: Mounted, path: number[], at: number, text: string): Promise<void> {
	placeCaret(surfaceAt(m, path), at);
	await insertBy('hardware key', surfaceAt(m, path), text);
	await m.settle();
}

async function undoAll(m: Mounted): Promise<void> {
	while (m.instance.can('history.undo')) {
		m.instance.run('history.undo');
		await m.settle();
	}
}

/** The live tree's kinds and bytes, and what a reload of the document reads. */
function liveAndReread(m: Mounted, { plugins }: Syntax) {
	const shape = (node: CstNode): unknown =>
		node.children ? { [node.kind]: node.children.map(shape) } : [node.kind, node.raw];
	return {
		live: m.instance.__test.getDocument().children.map(shape),
		reread: parse(m.source(), { grammar: grammarOf(plugins) }).children.map(shape)
	};
}

describe.each(CASES)('$name', ({ syntax, spelling, bytes, own, ended }) => {
	const source = bytes(syntax.openTag);

	it('reads as one block, byte for byte', () => {
		const doc = parse(source, { grammar: grammarOf(syntax.plugins) });
		expect(serialize(doc)).toBe(source);
		expect(doc.children.map((node) => node.kind)).toEqual([syntax.kind]);
		expect(doc.children[0].children!.map((child) => child.raw)).toEqual([
			ended(`${spelling.title}\n`),
			ended('body\n')
		]);
	});

	it('maps every place in its title and body to a byte and back', () => {
		const [node] = parse(source, { grammar: grammarOf(syntax.plugins) }).children;
		for (const [index, child] of node.children!.entries()) {
			for (let offset = 0; offset <= displayLength(child.raw); offset++) {
				const byte = blockByteOfLeaf(node, [index], offset)!;
				expect(leafAtBlockByte(node, byte)).toEqual({ path: [index], offset });
				expect(source.startsWith(child.raw.slice(offset, displayLength(child.raw)), byte)).toBe(
					true
				);
			}
		}
	});

	it('writes the same bytes from an unchanged block, twice', () => {
		const grammar = grammarOf(syntax.plugins);
		const [node] = parse(source, { grammar }).children;
		for (let i = 0; i < 2; i++) {
			writeContainerRaw(node, grammar);
			expect(node.raw).toBe(source);
		}
	});

	it('keeps its opening lines when its body is typed in, and undoes', async () => {
		const m = await mount(source, syntax);
		await typeAt(m, [0, 1], 4, 'z');
		expect(m.source()).toBe(bytes(syntax.openTag, spelling.body.replace('body', 'bodyz')));
		await undoAll(m);
		expect(m.source()).toBe(source);
	});

	it('changes its tag alone when it folds and opens', async () => {
		const m = await mount(source, syntax);
		const block = () => m.instance.doc.blocks[0] as Block<{ open: boolean }>;
		await m.instance.edit().data(block(), { open: false }).commit();
		await m.settle();
		expect(m.source()).toBe(bytes(syntax.tag));
		await m.instance.edit().data(block(), { open: true }).commit();
		await m.settle();
		expect(m.source()).toBe(source);
	});

	it("writes the type's own title line for a new title, and keeps it once emptied", async () => {
		const m = await mount(source, syntax);
		await typeAt(m, [0, 0], spelling.title.length, 'T');
		expect(m.source()).toBe(own(`${spelling.title}T`));
		for (let left = spelling.title.length + 1; left > 0; left--) {
			placeCaret(surfaceAt(m, [0, 0]), left);
			await deleteBy(surfaceAt(m, [0, 0]), 'Backspace');
			await m.settle();
		}
		expect(m.source()).toBe(own(''));
		await undoAll(m);
		expect(m.source()).toBe(source);
	});
});

describe.each(TYPES)('$name with no title line', (syntax) => {
	const { openTag, title, close } = syntax;
	const bare = `${openTag}\n\nbody\n\n${close}\n`;
	const titled = `${openTag}\n${title('P')}\n\nbody\n\n${close}\n`;

	it.each(INSERTION_ROUTES)('takes a title by %s', async (route) => {
		const m = await mount(bare, syntax);
		placeCaret(surfaceAt(m, [0, 0]), 0);
		await insertBy(route, surfaceAt(m, [0, 0]), 'P');
		await m.settle();
		expect(m.source()).toBe(titled);
		expect(m.instance.__test.getPathSelection()?.focus).toEqual({ path: [0, 0], offset: 1 });
	});

	it.each([
		[
			'a quote',
			[0, 0, 0],
			(text: string) => text.replace(/^(?=.)/gm, '> ').replace(/^$(?=\n)/gm, '>')
		],
		['a list item', [0, 0, 0, 0], (text: string) => `- ${text.replace(/\n(?=.)/g, '\n  ')}`],
		['a section', [0, 1, 0], (text: string) => `${openTag}\n${title('O')}\n\n${text}\n${close}\n`]
	])('writes the title behind the markers of %s', async (_name, path, inside) => {
		for (const route of ['hardware key', 'paste'] as const) {
			const m = await mount(inside(bare), syntax);
			placeCaret(surfaceAt(m, path), 0);
			await insertBy(route, surfaceAt(m, path), 'P');
			await m.settle();
			expect(m.source()).toBe(inside(titled));
		}
	});

	it('opens a body line from the title where it holds none', async () => {
		const m = await mount(`${openTag}\n${close}\n`, syntax);
		placeCaret(surfaceAt(m, [0, 0]), 0);
		await pressHardwareKey(surfaceAt(m, [0, 0]), { key: 'Enter' });
		await m.settle();
		await typeAt(m, [0, 1], 0, 'q');
		expect(m.source()).toBe(`${openTag}\n\nq\n${close}\n`);
	});

	it('writes the empty title above a title line typed first in the body', async () => {
		const m = await mount(bare.replace('body', ''), syntax);
		await typeAt(m, [0, 1], 0, title('x'));
		expect(m.source()).toBe(`${openTag}\n${title('')}\n\n${title('x')}\n${close}\n`);
		const { live, reread } = liveAndReread(m, syntax);
		expect(live).toEqual(reread);
	});

	it.each([
		['pasted over the first body line', bare, title('x')],
		['left first by a delete', bare.replace('body', `body\n\n${title('x')}`), null]
	])('takes a title line %s as its title', async (_name, source, pasted) => {
		const m = await mount(source, syntax);
		const focus = pasted ? { path: [0, 1], offset: 4 } : { path: [0, 2], offset: 0 };
		await m.instance.__test.setPathSelection({ anchor: { path: [0, 1], offset: 0 }, focus });
		await m.settle();
		const el = document.activeElement as HTMLElement;
		if (pasted) await insertBy('paste', el, pasted);
		else await pressHardwareKey(el, { key: 'Backspace' });
		await m.settle();
		expect((m.instance.doc.blocks[0] as Block).title?.text).toBe('x');
		const { live, reread } = liveAndReread(m, syntax);
		expect(live).toEqual(reread);
	});

	it('leaves an edit that wrote the title line as the edit wrote it', () => {
		const grammar = grammarOf(syntax.plugins);
		const [node] = parse(bare, { grammar }).children;
		expect(ownLinesRewritten(node, titled, grammar)).toBe(titled);
	});
});

describe('a title line that may be missing', () => {
	it('is read only where the type says so', () => {
		const grammar = grammarOf([folds]);
		const kinds = (head: string) =>
			parse(`${head}\n\nbody\n\n[/fold]\n`, { grammar }).children.map((node) => node.kind);
		for (const head of ['[fold]', '[fold] title: T', '[fold]\n  title: T', '[fold]\n\ntitle: T'])
			expect(kinds(head)).not.toContain('folds/fold');
		expect(kinds('[fold]\ntitle: T')).toEqual(['folds/fold']);
	});

	/** A box whose `match` reads any line as its title. */
	const greedy = definePlugin({
		name: 'greedy',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				container({
					name: 'box',
					label: 'Box',
					lines: fencedLines({
						open: /^%%%$/,
						data: () => ({}),
						write: () => '%%%',
						title: { match: /^(?<text>.+)$/, write: (text) => text, optional: true },
						close: { match: /^%%\/$/, write: () => '%%/' },
						escape: (line) => `\\${line}`
					}),
					sample: '%%%\n\na\n\n%%/\n',
					insert: { none: 'a test block type' }
				})
			]
		})
	});

	// The guide asks for a `match` that reads no ordinary text; a type that ignores it stays whole.
	it('takes the first body line where its match reads any text', async () => {
		const syntax = { ...FOLD, plugins: [greedy] };
		const m = await mount('%%%\n\nfirst\n\nsecond\n\n%%/\n', syntax);
		expect((m.instance.doc.blocks[0] as Block).title?.text).toBe('first');
		await typeAt(m, [0, 1], 6, '!');
		expect(m.source()).toBe('%%%\n\nfirst\n\nsecond!\n\n%%/\n');
		await typeAt(m, [0, 0], 5, '!');
		expect(m.source()).toBe('%%%\nfirst!\n\nsecond!\n\n%%/\n');
	});

	// A scan to the end finds every opening line nothing closes, so the next one needs no scan.
	it.each(['[fold]\n\n', '[fold]\ntitle: T\n\n', '[fold]\ntext\n\n'])(
		'reads a document of %j lines nothing closes in one pass',
		(line) => {
			let read = 0;
			const counted = definePlugin({
				name: 'folds',
				version: '1.0.0',
				editor: '*',
				contributes: () => ({
					blocks: [
						container({
							name: 'fold',
							label: 'Fold',
							lines: fencedLines({
								open: /^\[fold\]/,
								data: () => (read++, {}),
								write: () => '[fold]',
								title: {
									match: /^title: (?<text>.*)$/,
									write: (t) => `title: ${t}`,
									optional: true
								},
								close: { match: /^\[\/fold\]/, write: () => '[/fold]' },
								escape: (text) => `\\${text}`
							}),
							sample: '[fold]\n\nx\n\n[/fold]\n',
							insert: { none: 'a test block type' }
						})
					]
				})
			});
			const grammar = grammarOf([counted]);
			const reads = (lines: number) => {
				read = 0;
				parse(line.repeat(lines), { grammar });
				return read;
			};
			expect(reads(400)).toBeLessThanOrEqual(reads(200) * 2 + 10);
		}
	);

	// The box above scans past the second one's title, a code fence, which holds its closing line.
	it('reads a box an unclosed one above scanned past, whose title line is a code fence', () => {
		const doc = parse('%%%\nT\n\n%%%\n```\nx\n%%/\n', { grammar: grammarOf([greedy]) });
		expect(doc.children.at(-1)!.children?.map((child) => child.raw)).toEqual(['```\n', 'x\n']);
	});

	it('reads lines again to a later end than the one that left them unclosed', () => {
		const lines = splitLines('[fold]\ntitle: T\n\n[fold]\ntitle: U\n\nx\n[/fold]\n');
		const opener = FOLD_LINES[READS_LINES].opener('folds/fold' as PluginBlockKind, 0, false);
		const consumed = (index: number, end: number) =>
			opener.tryOpen({
				lines,
				index,
				end,
				line: lines[index],
				leadingTrivia: '',
				isDocumentParse: true,
				grammar: grammarOf([folds]),
				depth: 0
			})?.consumed;
		expect(consumed(0, lines.length - 1)).toBeUndefined();
		expect(consumed(3, lines.length)).toBe(5);
	});
});
