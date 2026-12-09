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
import { nodeAt } from '#lib/tree-operations/node-primitives.js';

beforeAll(installLayoutStubs);

let mounted: ReturnType<typeof mountEditor> | undefined;
afterEach(async () => {
	await mounted?.destroy();
	mounted = undefined;
});

const TAB = { key: 'Tab' };
const SHIFT_TAB = { key: 'Tab', shiftKey: true };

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

/** The bytes after `keys` on the paragraph reading `text`, each pressed where the item then stands;
 *  the tree the keys left must read back from those bytes as it stands. */
async function tabOn(source: string, text: string, keys = [TAB]): Promise<string> {
	mounted = mountEditor({ source });
	for (const key of keys) await pressKeyAt(mounted, pathOf(mounted.source(), text), 0, key);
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
const LOOSE_ROWS = [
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
	{ doc: 'an item holding a sublist', source: '- a\n\n- b\n  - s\n- c\n', at: 'b' },
	{ doc: 'no final line break', source: '- a\n\n- b', at: 'b' }
];

describe('Tab on the first item of a loose list’s run', () => {
	it.each(LOOSE_ROWS)('in $doc, as in its tight twin', async ({ source, at }) => {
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

/** The first line of the item Tab's edit event names as the new parent: the item before
 *  `itemIndex` in the list at its path, read after the nest. */
async function parentNamed(source: string, text: string): Promise<string | undefined> {
	mounted = mountEditor({ source });
	const parents: (string | undefined)[] = [];
	const test = mounted.instance.__test;
	test.getEventChannel().on('edit', (e) => {
		const detail = e.detail as { itemIndex?: number } | undefined;
		const list = nodeAt(test.getDocument(), e.path);
		const item = list?.children?.[(detail?.itemIndex ?? 0) - 1];
		parents.push(item?.children?.[0]?.raw.trim());
	});
	await pressKeyAt(mounted, pathOf(source, text), 0, TAB);
	await mounted.destroy();
	mounted = undefined;
	expect(parents).toHaveLength(1);
	return parents[0];
}

// Miss-analysis: every row read the bytes the nest left, none its edit event, which named item 0
// of the run above, an item that never moved.
describe('the edit event of Tab on a loose run’s first item', () => {
	it.each(LOOSE_ROWS)('in $doc, names the parent its tight twin names', async ({ source, at }) => {
		const loose = await parentNamed(source, at);
		expect(loose).toBeDefined();
		expect(loose).toBe(await parentNamed(withoutBlankLines(source), at));
	});
});

// Shift+Tab is Tab's mirror: the blank lines above the item stay, so it starts a run again.
describe('Shift+Tab after Tab on a loose run’s first item', () => {
	it.each(LOOSE_ROWS)('in $doc, gives back the bytes it had', async ({ source, at }) => {
		expect(await tabOn(source, at, [TAB, SHIFT_TAB])).toBe(source);
	});
});
