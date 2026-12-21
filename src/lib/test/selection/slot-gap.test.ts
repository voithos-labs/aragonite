// A plugin's slot and the editor's gap agree: the boundary `slotGap` names before slot `i` is the one
// before `Block.children[i]`, the title row left out on both sides, and `slotOfGap` reads it back.
// Miss-analysis: no slot reached a gap before; a plugin's index and the tree's child index parted
// by the title row with nothing tying the two counts together.
import { beforeEach, describe, expect, it } from 'vitest';
import { parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { slotGap, slotOfGap } from '#lib/selection/range-bytes.js';
import {
	DETACHED_READING,
	makeBlock,
	pathOfBlock,
	type Block,
	type BlockReading
} from '#lib/schema/doc-view.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { registerCalloutForTests } from './chrome-plugins';

/** The block at `path` as a plugin reads it, its children read through the same document. */
function blockAt(doc: DocumentView, path: number[]): Block {
	const reading: BlockReading = {
		...DETACHED_READING,
		blockOf: (node, at) => makeBlock(node, reading, at),
		find: (_node, seen) => seen.path,
		nodeAt: (at) => blockNodeAt(doc, at)
	};
	return makeBlock(blockNodeAt(doc, path)!, reading, path);
}

describe('a slot and the gap it names', () => {
	beforeEach(registerCalloutForTests);

	// [container, document, its path]
	const BOXES: [string, string, number[]][] = [
		['a box with a title row', 'x\n\n:::callout Title\none\n\ntwo\n:::\n', [1]],
		['a box whose title row has no title', ':::callout\none\n\ntwo\n:::\n', [0]],
		['a quote, which has no title row', '> one\n>\n> two\n', [0]]
	];

	it.each(BOXES)('%s: every slot, the end slot and the slots past it', (_name, source, path) => {
		const doc = parse(source);
		const box = blockAt(doc, path);
		const node = blockNodeAt(doc, path)!;
		expect(box.children.length).toBeGreaterThan(1);
		for (const [slot, child] of box.children.entries()) {
			const gap = { parentPath: path, index: pathOfBlock(child)!.at(-1)! };
			expect(child.index).toBe(slot);
			expect(slotGap(doc, path, slot)).toEqual(gap);
			expect(slotOfGap(doc, gap)).toBe(slot);
		}
		const end = box.children.length;
		expect(slotGap(doc, path, end)).toEqual({ parentPath: path, index: node.children!.length });
		for (const past of [-1, end + 1, 0.5]) expect(slotGap(doc, path, past)).toBe(null);
	});

	// Miss-analysis: the parity rows read every container as holding blocks, and a picture landed
	// at a table's slot was written into its rows.
	it.each([
		['a paragraph, which holds no blocks', 'para\n', [0]],
		['a list, whose children are items', '- one\n- two\n', [0]],
		['a table, whose children are rows', '| a |\n| - |\n| 1 |\n', [0]]
	])('names no slot in %s', (_name, source, path) => {
		for (const slot of [0, 1]) expect(slotGap(parse(source), path, slot)).toBe(null);
	});
});
