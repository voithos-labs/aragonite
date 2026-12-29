// @vitest-environment jsdom
// A plugin's wrap: two sides around text in one block, read as one construct that holds the text.
import { describe, expect, it } from 'vitest';
import { definePlugin, grammar, wrap, type Inline } from '#lib/plugin.js';
import { readInline } from '#lib/core/inline/scan/index.js';
import { constructContentRange } from '#lib/core/inline/index.js';
import { renderInlineNodes } from '#lib/core/inline-render.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { installOwnSyntax } from '#lib/schema/own-syntax.js';
import type { InlineNode } from '#lib/core/nodes.js';
import { highlight } from '../../../../routes/test/plugins/highlight-mark/mark-plugin';
import { versions } from '../../../../routes/test/plugins/versions/versions-plugin';
import { expectBoundedGrowth, measureScanGrowth } from '../../harness/scan-growth';

function installed(set: Inline = versions as Inline) {
	const { inlines } = installOwnSyntax(
		[
			{
				name: 'versions',
				plugin: { name: 'versions', version: '1.0.0', editor: '*' },
				contribution: { inlines: [set] }
			}
		],
		() => {}
	);
	const view = createEditorGrammar({ inlines: () => inlines });
	const read = (raw: string) => readInline(raw, 0, raw.length, undefined, view);
	return { grammar: view, read };
}

const OPEN = '<alt>';
const CLOSE = '</alt><!--1 / two -->';
/** `⟨` and `⟩` written as the two sides. */
const sides = (text: string) => text.replaceAll('⟨', OPEN).replaceAll('⟩', CLOSE);
const kinds = (nodes: readonly InlineNode[]) => nodes.map((n) => n.kind);
const SET = 'versions/set';

describe('a wrap, read', () => {
	it('is one construct holding its text, with what each side read', () => {
		const raw = sides('a ⟨one⟩ b');
		const [, set] = installed().read(raw);
		expect(set).toMatchObject({
			kind: SET,
			start: 2,
			content: { start: 7, end: 10 },
			end: raw.length - 2,
			data: { open: {}, close: { at: 1, rest: ['two'] } },
			children: [{ kind: 'text', start: 7, end: 10, text: 'one' }]
		});
	});

	it('reads the text as inline content of its own', () => {
		const { read } = installed();
		const set = read(sides('⟨a **b** [c](u)⟩'))[0];
		expect(kinds(set.children!)).toEqual(['text', 'strong', 'text', 'link']);
		// A link in it stays the editor's, so its edits write GFM.
		expect(set.children![3].syntaxClaim).toBeUndefined();
	});

	it('knows where its text is when there is none', () => {
		const set = installed().read(sides('a ⟨⟩ b'))[1];
		expect(set).toMatchObject({ kind: SET, children: [] });
		expect(constructContentRange(set)).toEqual({ start: 7, end: 7 });
	});

	it.each([
		['an opening side alone', 'use <alt> here', ['text', 'rawHtml', 'text']],
		['a closing side alone', sides('one⟩ b'), ['text', 'rawHtml', 'rawHtml', 'text']],
		['the sides out of order', sides('⟩a⟨'), ['rawHtml', 'rawHtml', 'text', 'rawHtml']],
		['a set after a stray opening side', sides('⟨a ⟨b⟩'), ['rawHtml', 'text', SET]],
		['two sets', sides('⟨a⟩⟨b⟩'), [SET, SET]],
		['one inside code', sides('`⟨a⟩`'), ['inlineCode']],
		['one inside a bold', sides('**⟨a⟩**'), ['strong']]
	])('%s', (_name, raw, expected) => {
		expect(kinds(installed().read(raw))).toEqual(expected);
	});

	it('lets no run or bracket pair across an edge', () => {
		const { read } = installed();
		expect(kinds(read(sides('**a ⟨b** c⟩')))).toEqual(['text', SET]);
		expect(kinds(read(sides('⟨a [b⟩ c](u)')))).toEqual([SET, 'text']);
	});

	it('draws its text in its own element, between two markers', () => {
		const { read, grammar: view } = installed();
		const raw = sides('⟨a **b**⟩');
		const host = document.createElement('div');
		host.append(renderInlineNodes(read(raw), raw, { grammar: view }));
		expect(host.textContent).toBe(raw);
		expect(host.querySelector('.versions-set')?.textContent).toBe('a **b**');
		expect([...host.children].map((el) => el.className)).toEqual([
			'md-marker',
			'versions-set',
			'md-marker'
		]);
	});

	it.each([
		['unclosed openers', '<alt>a '],
		[
			'openers with one far closing side',
			(bytes: number, salt: string) => '<alt>a '.repeat(bytes / 7) + salt + CLOSE
		],
		['closing sides that never end', '</alt><!--x '],
		['openers and closing sides that never end', '<alt>a</alt><!--x ']
	])(
		'a flood of %s scans within a bounded growth ratio',
		(_name, source) => {
			const { read } = installed();
			expectBoundedGrowth(measureScanGrowth((raw) => void read(raw), source, [16, 64]));
		},
		300_000
	);
});

describe('a wrap, as a plugin meets it', () => {
	const plugin = definePlugin({
		name: 'versions',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ inlines: [versions, highlight] })
	});

	it('a piece says where the text between its markers is, empty or not', () => {
		const text = sides(
			'> a ⟨one⟩ ⟨⟩ **b** `c` [d *e*](u) ==f== ![g](h) \\* <https://x.example> i\n'
		);
		const [quote] = grammar([plugin]).parse(text).blocks;
		const pieces = quote.children[0].pieces.filter((piece) => piece.kind !== 'text');
		const spans = pieces.map(({ kind, content }) => [
			kind,
			content && text.slice(content.from, content.to)
		]);
		expect(spans).toEqual([
			[SET, 'one'],
			[SET, ''],
			['strong', 'b'],
			['inlineCode', 'c'],
			['link', 'd *e*'],
			[highlight.name, 'f'],
			['image', 'g'],
			['escape', null],
			['autolink', 'https://x.example']
		]);
		expect(pieces[1].content!.from).toBe(text.indexOf('⟨⟩'.replace('⟨⟩', OPEN + CLOSE)) + 5);
		const [set] = pieces;
		if (!set.is(versions)) throw new Error('not a set');
		expect(set.data.close.rest).toEqual(['two']);
	});

	it('refuses a side nothing could find', () => {
		const side = (prefix: string) => ({ prefix, match: /x/, read: () => 1 });
		const make = (open: string, close: string) => () =>
			wrap({ name: 'x', label: 'X', open: side(open), close: side(close), sample: 'x' });
		expect(make('', '}')).toThrow(/wrap 'x'.*never be reached/);
		expect(make('<', '}')).toThrow(/needs a second character/);
		expect(make('{{', '')).toThrow(/closing side needs a prefix/);
	});
});
