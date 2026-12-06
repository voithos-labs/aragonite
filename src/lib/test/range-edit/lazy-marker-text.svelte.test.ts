// @vitest-environment jsdom
// G1.264: a box marker that can't interrupt a paragraph, on that paragraph's lazy line, is text to
// the range core, so an edit near it leaves what the same edit leaves around plain text. Miss-analysis:
// the range rows read plugin markers only on lines inside their box; none put one on a paragraph's
// lazy line, where the core read it as a marker and dropped the empty paragraph a removal kept. The
// list rows: the shape table drew no list item above the marker, whose paragraph takes no lazy box line.
// The parser-read rows: the table held only shapes the line rule had been patched for.
import { definePlugin } from '#lib/plugin.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { container } from '#lib/components/block-makers/container.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { editRange, type Gesture } from '#lib/range-edit/edit-range.js';
import { rangeHost } from '#lib/range-edit/host.js';
import { parse } from '#lib/core/parser.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { noTransforms } from './test-host';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

// The container's default: its marker can't interrupt a paragraph.
const boxes = definePlugin({
	name: 'boxes',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container({
				name: 'quiet',
				label: 'Quiet',
				lines: { shape: 'marked', first: '&> ', rest: '&> ', reads: /^ {0,3}&>[ \t]?/, lazy: true },
				sample: '&> x',
				insert: { none: 'a test block type' }
			})
		]
	})
});

async function hostWithBoxes() {
	const editor = mountEditor<EditorTestSurface>({ source: 'x\n', plugins: [boxes] });
	await editor.settle();
	const grammar = editor.instance.__test.getGrammar();
	return noTransforms(rangeHost(fixtureReading({ grammar }, 'source')));
}

const paste = (text: string): Gesture => ({ paste: text, plain: false, holds: 'text' });

describe('a box marker on a paragraph lazy line reads as text', () => {
	const rows: [string, string, number, number, Gesture][] = [
		[
			'a removal under it keeps the emptied paragraph',
			'para\n&>\n&> x\n\n# h\n',
			8,
			12,
			'backspace'
		],
		['the same by Delete', 'para\n&>\n&> x\n\n# h\n', 8, 12, 'delete'],
		['the same by a cut', 'para\n&>\n&> x\n\n# h\n', 8, 12, 'cut'],
		['a line emptied under it stays a paragraph', 'a\n&>\nb\n\nc\n', 5, 6, 'backspace'],
		[
			'a paste under it stays apart from the paragraph',
			'para\n&>\n&> x\n\n# h\n',
			8,
			14,
			paste('y')
		],
		['the same under a paragraph holding a pipe', 'a | b\n&>\n&> x\n\n# h\n', 9, 15, paste('y')]
	];
	it.each(rows)('%s', async (_name, source, from, to, gesture) => {
		const host = await hostWithBoxes();
		const box = editRange(source, { from, to }, gesture, 'source', host).source;
		const plain = editRange(source.replaceAll('&>', 'zz'), { from, to }, gesture, 'source', host);
		expect(box).toBe(plain.source.replaceAll('zz', '&>'));
	});

	it("a box's own later line still reads its marker", async () => {
		const host = await hostWithBoxes();
		const out = editRange(
			'&> one\n&> two\n\nend\n',
			{ from: 11, to: 13 },
			'backspace',
			'source',
			host
		);
		expect(out.source).toBe('&> one\n&> t\n\nend\n');
	});

	it("a paste into a box under a list item's paragraph stays in the box", async () => {
		const host = await hostWithBoxes();
		const source = '- item\nlazy\n&> x\n\n# h\n';
		const out = editRange(source, { from: 13, to: 16 }, paste('y'), 'source', host);
		expect(out.source).toBe('- item\nlazy\n&> y\n\n# h\n');
	});

	it("a box line indented in a list item's paragraph is its text", async () => {
		const host = await hostWithBoxes();
		const source = '- item\n  &> x\n';
		expect(host.pastMarkers(source, 7)).toBe(9);
	});

	it('a quote line inside a fenced block in a quote reads as it did', async () => {
		const host = await hostWithBoxes();
		const source = '> ```\n> > code\n> ```\n\nend\n';
		const out = editRange(source, { from: 10, to: 14 }, 'backspace', 'source', host);
		expect(out.source).toBe('> ```\n> > \n> ```\n\nend\n');
	});
});

// The marker read asks the parser, so each shape is a row against it: under a paragraph's lazy line
// the box line is text, under any other block it opens the box.
describe('the marker read agrees with the parser under each shape', () => {
	const ABOVE = [
		['a paragraph', 'para'],
		['a blank line', ''],
		['a setext heading', 'Title\n==='],
		['indented code', '    code'],
		['a definition', '[a]: /u'],
		['a table', '| a |\n| - |\n| b |'],
		['a list item', '- item'],
		["a list item's lazy line", '- item\nlazy'],
		["a list item's indented line", '1. item\n   more'],
		["a loose item's second paragraph", '- item\n\n  para'],
		['an item numbered past one', '2. item'],
		['a paragraph under a heading', '# head\npara'],
		['a paragraph under a thematic break', '* * *\npara'],
		['a paragraph indented two spaces', '  para'],
		['an indented paragraph under a heading', '# head\n   para'],
		['a quote', '> text'],
		['a heading', '# head'],
		['a fence left open', '```\ncode'],
		['a box line', '&> box'],
		["a box's lazy line", '&> box\nlazy'],
		['a second box line under a paragraph', 'para\n&> a'],
		['a paragraph holding a pipe', 'a | b'],
		['a paragraph over 64 lines', Array.from({ length: 70 }, (_, i) => `line ${i}`).join('\n')],
		['a lazy line after a nested list', '- a\n  - b\nlazy'],
		['a bare list marker', '-'],
		['a bare list marker over a line', '-\nlazy'],
		['a paragraph indented two spaces after a blank line', 'x\n\n  para'],
		['a paragraph indented three spaces after a blank line', 'x\n\n   para']
	];
	it.each(ABOVE)('under %s', async (_name, above) => {
		const editor = mountEditor<EditorTestSurface>({ source: 'x\n', plugins: [boxes] });
		await editor.settle();
		const grammar = editor.instance.__test.getGrammar();
		const host = rangeHost(fixtureReading({ grammar }, 'source'));
		const source = `${above}\n&> x\n`;
		const at = source.lastIndexOf('&> x');
		const kinds = JSON.stringify(parse(source, { grammar }));
		expect(host.pastMarkers(source, at) - at).toBe(kinds.includes('boxes/quiet') ? 3 : 0);
	});
});
