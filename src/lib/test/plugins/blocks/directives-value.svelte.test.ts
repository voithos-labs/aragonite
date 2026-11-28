// @vitest-environment jsdom
// The generic directive grammar is an editor's own: `directives` reads the `:::` box, the `::` leaf
// and the `:text[]` directive in the editors that list it or a colon type, behind every type listed.
// Miss-analysis: the grammar was turned on for the whole page, so no row held an editor reading it
// by its own list, nor a listed type winning a `::name` line.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	definePlugin,
	directives,
	grammar,
	inline,
	lineBlock,
	type Block,
	type PluginError
} from '#lib/plugin.js';
import { parse } from '#lib/core/parser.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { admonitions, convertGithubAlertsInDocument } from '#packages/admonitions/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	pressKeyAt
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

const TIERS = ':::foo\nx\n:::\n\n::bar\n\na :baz[y] c\n\n:::note\nn\n:::\n';
const READ = ['directiveContainer', 'directiveLeaf', 'paragraph', 'admonitions/admonition'];
const kinds = (blocks: readonly Block[]) => blocks.map((b) => b.type.name);
const textPiece = (blocks: readonly Block[]) => blocks[2].pieces.map((p) => p.kind);

describe('an editor listing only admonitions', () => {
	it('reads the box, the leaf, the text directive and the admonition, and draws them', async () => {
		expect(kinds(grammar([admonitions]).parse(TIERS).blocks)).toEqual(READ);
		const m = mountEditor({ source: TIERS, plugins: [admonitions] });
		await m.settle();
		expect(kinds(m.instance.doc.blocks)).toEqual(READ);
		expect(textPiece(m.instance.doc.blocks)).toContain('directiveText');
		expect(m.target.querySelector('.directive-block')).not.toBeNull();
		expect(m.target.querySelector('.directive-text-widget')).not.toBeNull();
		// The leaf's own Enter opens a paragraph below it, as a leaf never holds a line break.
		await pressKeyAt(m, [1], 5, { key: 'Enter' });
		await m.settle();
		expect(kinds(m.instance.doc.blocks).slice(1, 3)).toEqual(['directiveLeaf', 'paragraph']);
		expect(m.source().startsWith(':::foo\nx\n:::\n\n::bar\n\n')).toBe(true);
	});
});

describe('an editor listing no colon type', () => {
	const PROSE = ['paragraph', 'paragraph', 'paragraph', 'paragraph'];
	const pageWide = () => parse(TIERS, { grammar: defaultGrammarView }).children.map((c) => c.kind);

	it('reads the same before and after another editor on the page lists admonitions', async () => {
		const quiet = mountEditor({ source: TIERS, plugins: [] });
		const bare = mountEditor({ source: TIERS });
		await quiet.settle();
		expect(kinds(quiet.instance.doc.blocks)).toEqual(PROSE);
		expect(kinds(grammar([]).parse(TIERS).blocks)).toEqual(PROSE);
		expect(pageWide()).toEqual(PROSE);

		const listing = mountEditor({ source: TIERS, plugins: [admonitions] });
		await listing.settle();
		expect(kinds(listing.instance.doc.blocks)).toEqual(READ);
		// A key re-reads the quiet editor's text, so a grammar turned on since would show.
		await pressKeyAt(quiet, [3], 0, { key: 'Enter' });
		await quiet.settle();
		expect(kinds(quiet.instance.doc.blocks)).toEqual([...PROSE, 'paragraph']);
		expect(textPiece(quiet.instance.doc.blocks)).not.toContain('directiveText');
		expect(kinds(bare.instance.doc.blocks)).toEqual(PROSE);
		expect(kinds(grammar([]).parse(TIERS).blocks)).toEqual(PROSE);
		expect(pageWide()).toEqual(PROSE);
	});

	it('reads `:::` as text beside a document conversion, with no warning', async () => {
		const quiet = mountEditor({ source: ':::note\nx\n:::\n', plugins: [] });
		await quiet.settle();
		expect(convertGithubAlertsInDocument('> [!NOTE]\n> x\n').converted).toBe(':::note\nx\n:::\n');
		await pressKeyAt(quiet, [0], 0, { key: 'Enter' });
		await quiet.settle();
		expect(kinds(quiet.instance.doc.blocks)).toEqual(['paragraph', 'paragraph']);
	});
});

describe('the directives value', () => {
	it('alone brings the three tiers', async () => {
		const read = ['directiveContainer', 'directiveLeaf', 'paragraph', 'directiveContainer'];
		expect(kinds(grammar([directives]).parse(TIERS).blocks)).toEqual(read);
		const m = mountEditor({ source: TIERS, plugins: [directives] });
		await m.settle();
		expect(kinds(m.instance.doc.blocks)).toEqual(read);
		expect(textPiece(m.instance.doc.blocks)).toContain('directiveText');
		expect(m.instance.plugins).toEqual(['directives']);
	});

	it('listed beside admonitions installs once, with no error', async () => {
		for (const plugins of [
			[admonitions, directives],
			[directives, admonitions]
		]) {
			const errors: PluginError[] = [];
			const m = mountEditor({ source: TIERS, plugins, onError: (e) => errors.push(e) });
			await m.settle();
			expect(kinds(m.instance.doc.blocks)).toEqual(READ);
			expect(errors).toEqual([]);
			await m.destroy();
		}
	});

	it('is a name no plugin can take', () => {
		const taking = () =>
			definePlugin({ name: 'directives', version: '1.0.0', editor: '*', contributes: () => ({}) });
		expect(taking).toThrow(/directives/);
	});
});

describe('a listed type before the generic readings', () => {
	// No `before`: the leaf sits where every unplaced type does, and still takes its line.
	const shout = lineBlock({
		name: 'shout',
		label: 'Shout',
		match: (line) => (line.startsWith('::bar') ? { text: [5, line.length] } : null),
		sample: '::bar',
		insert: { none: 'a test block type' }
	});
	// One character of prefix, as the text directive's, and a name sorting after it.
	const tag = inline({
		name: 'tag',
		label: 'Tag',
		prefix: ':',
		match: /:baz\[[^\]]*\]/,
		read: () => ({}),
		sample: ':baz[y]',
		class: 'probe-tag'
	});
	const probe = definePlugin({
		name: 'probe',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ blocks: [shout], inlines: [tag] })
	});

	it('takes a `::name` line and a `:name[` run with no ordering', () => {
		const doc = grammar([admonitions, probe]).parse(TIERS);
		expect(kinds(doc.blocks)).toEqual([
			'directiveContainer',
			'probe/shout',
			'paragraph',
			'admonitions/admonition'
		]);
		expect(textPiece(doc.blocks)).toContain('probe/tag');
		expect(textPiece(doc.blocks)).not.toContain('directiveText');
	});

	it('leaves every other spelling to the generic readings', () => {
		const doc = grammar([admonitions, probe]).parse('::qux\n\na :qux[y] c\n');
		expect(kinds(doc.blocks)).toEqual(['directiveLeaf', 'paragraph']);
		expect(doc.blocks[1].pieces.map((p) => p.kind)).toContain('directiveText');
	});
});
