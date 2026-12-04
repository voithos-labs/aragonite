// @vitest-environment jsdom
// Miss-analysis: every Tab row nested an item of a tight list, so none reached the first item of a
// run after a blank line, which the tree holds as a list node of its own.
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { parse } from '#lib/core/parser.js';
import type { NodeView } from '#lib/core/node-views.js';
import {
	installLayoutStubs,
	mountEditor,
	pressKeyAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { parseConverges } from '#lib/test/harness/parse-converged.js';

beforeAll(installLayoutStubs);

let mounted: ReturnType<typeof mountEditor> | undefined;
afterEach(async () => {
	await mounted?.destroy();
	mounted = undefined;
});

const TAB = { key: 'Tab' };

/** The path of the paragraph reading `text` in `source`'s tree. */
function pathOf(source: string, text: string): number[] {
	const walk = (node: NodeView, path: number[]): number[] | null => {
		if (!node.children) return node.raw.replace(/\r?\n$/, '') === text ? path : null;
		for (let i = 0; i < node.children.length; i++) {
			const found = walk(node.children[i], [...path, i]);
			if (found) return found;
		}
		return null;
	};
	const doc = parse(source);
	for (let i = 0; i < doc.children.length; i++) {
		const found = walk(doc.children[i], [i]);
		if (found) return found;
	}
	throw new Error(`no paragraph reads ${text}`);
}

/** The bytes after Tab on the paragraph reading `text`; the tree the keys left
 *  must read back from those bytes as it stands. */
async function tabOn(source: string, text: string): Promise<string> {
	mounted = mountEditor({ source });
	await pressKeyAt(mounted, pathOf(source, text), 0, TAB);
	const test = mounted.instance.__test;
	expect(parseConverges(test.getDocument(), test.getGrammar())).toBe(true);
	const bytes = mounted.source();
	await mounted.destroy();
	mounted = undefined;
	return bytes;
}

const BLANK_LINE = /^[ \t>]*\r?$/;
const withoutBlankLines = (source: string) =>
	source
		.split('\n')
		.filter((line, i, lines) => i === lines.length - 1 || !BLANK_LINE.test(line))
		.join('\n');
const blankLinesOf = (source: string) =>
	source.split('\n').flatMap((line, i) => (BLANK_LINE.test(line) && line !== '' ? [i] : []));

// A blank line between items makes one loose list, so Tab on a run's first item does what it does
// on the same item with no blank line: only the item's lines change, and every blank line stays.
describe('Tab on the first item of a loose list’s run', () => {
	it.each([
		{ doc: 'bullet runs', source: '- a\n\n- b\n\n- c\n', at: 'b' },
		{ doc: 'the last run', source: '- a\n\n- b\n\n- c\n', at: 'c' },
		{ doc: 'a run of two', source: '- a\n\n- b\n- c\n', at: 'b' },
		{ doc: 'a tight run above', source: '- a\n- b\n\n- c\n', at: 'c' },
		{ doc: 'ordered runs', source: '1. a\n\n2. b\n\n3. c\n4. d\n', at: 'b' },
		{ doc: 'CRLF', source: '- a\r\n\r\n- b\r\n\r\n- c\r\n', at: 'b' },
		{ doc: 'a nested list', source: '- p\n  - a\n\n  - b\n', at: 'b' },
		{ doc: 'task items', source: '- [ ] a\n\n- [x] b\n', at: 'b' },
		{ doc: 'a sublist the item above holds', source: '1. a\n   1. x\n\n2. b\n\n3. c\n', at: 'b' },
		{ doc: 'a quote', source: '> - a\n>\n> - b\n', at: 'b' },
		{ doc: 'two blank lines', source: '- a\n\n\n- b\n', at: 'b' },
		{ doc: 'no final line break', source: '- a\n\n- b', at: 'b' }
	])('in $doc, as in its tight twin', async ({ source, at }) => {
		const loose = await tabOn(source, at);
		const tight = await tabOn(withoutBlankLines(source), at);

		expect(tight).not.toBe(withoutBlankLines(source));
		expect(withoutBlankLines(loose)).toBe(tight);
		expect(blankLinesOf(loose)).toEqual(blankLinesOf(source));
	});

	it.each([
		{ doc: 'another bullet', source: '- a\n\n* b\n' },
		{ doc: 'another delimiter', source: '1. a\n\n1) b\n' }
	])('does nothing where $doc starts a list of its own', async ({ source }) => {
		expect(await tabOn(source, 'b')).toBe(source);
	});
});
