// Miss-analysis: every renumber fixture was a list counting up by one, where restarting the count
// at item 1 or stepping by one writes the bytes the author wrote.
// The renumber rule over every tree route that numbers an ordered list: it starts at the route's
// own index, items above keep their bytes, and the step is 0 when the first two numbers match.
import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { asDocPath } from '#lib/core/coordinate-spaces.js';
import { serialize } from '#lib/core/serializer.js';
import type { CstNode } from '#lib/core/nodes.js';
import { registerBlockListState } from '#lib/block-lists/state-registry.js';
import {
	makeBlockListState,
	makeEditorActionsDeps,
	makeListContextAt,
	makeNestedHarness,
	makeTopHarness
} from '#lib/test/harness/editor-actions.js';
import { mergeListItemIntoPrevious } from '#lib/test/harness/list-merge.js';
import { fixtureGrammar, fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { dissolveItem } from '#lib/tree-operations/list/item-partition.js';
import { makeReorderContainer } from './reorder-harness';
import { SPELLINGS, expectedMarkers, listOf, topMarkers } from './ordered-renumber-spellings';

/** Mounts the top-level list at `at` and its items, as the editor does before a list gesture. */
function mountList(source: string, at = 0) {
	const { deps } = makeEditorActionsDeps(parse(source).children);
	const list = () => deps.doc.children[at];
	list().children!.forEach((_, i) => {
		const item = () => list().children![i];
		registerBlockListState(item(), makeBlockListState(item));
	});
	return { deps, ...makeListContextAt(deps, at) };
}

type Route = (source: string) => Promise<string>;

const ROUTES: { gesture: string; from: number; items: number; run: Route }[] = [
	{
		gesture: 'Enter at the end of b',
		from: 2,
		items: 5,
		run: async (source) => {
			const h = mountList(source);
			await h.listContext.insertItemAfter(1);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Enter at the end of a',
		from: 1,
		items: 5,
		run: async (source) => {
			const h = mountList(source);
			await h.listContext.insertItemAfter(0);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Enter inside b',
		from: 2,
		items: 5,
		run: async (source) => {
			const h = mountList(source);
			await h.listContext.splitItemAtOffset(1, 0, 1);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Backspace at the start of c',
		from: 2,
		items: 3,
		run: async (source) => {
			const doc = parse(source);
			const list = doc.children[0];
			mergeListItemIntoPrevious(
				list,
				list.children!.slice(),
				2,
				createSharingState(),
				fixtureReading()
			);
			return serialize(doc);
		}
	},
	{
		gesture: 'removing b whole',
		from: 1,
		items: 3,
		run: async (source) => {
			const h = makeNestedHarness(source, { index: 0 });
			await h.bundle.blockEdit.deleteBlock(1, 'Delete');
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'removing a whole',
		from: 0,
		items: 3,
		run: async (source) => {
			const h = makeNestedHarness(source, { index: 0 });
			await h.bundle.blockEdit.deleteBlock(0, 'Delete');
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Tab on c',
		from: 2,
		items: 3,
		run: async (source) => {
			const h = mountList(source);
			await h.listContext.indentItem(2);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Tab on b',
		from: 1,
		items: 3,
		run: async (source) => {
			const h = mountList(source);
			await h.listContext.indentItem(1);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'moving c above b',
		from: 1,
		items: 4,
		run: async (source) => {
			const h = makeReorderContainer(source);
			await h.reorder.moveReorderUnit([0, 2, 0], 1);
			return serialize(h.doc);
		}
	},
	{
		gesture: 'dissolving a (unwrap)',
		from: 0,
		items: 3,
		run: async (source) => serializeBlocks(dissolveItem(listOf(source), 0, fixtureGrammar).blocks)
	},
	{
		gesture: 'dissolving an emptied c (Enter out)',
		from: 2,
		items: 3,
		run: async (source) => {
			const list = listOf(source.replace(/ cc\n/, ' \n'));
			return serializeBlocks(dissolveItem(list, 2, fixtureGrammar).blocks);
		}
	}
];

const serializeBlocks = (blocks: CstNode[]) => blocks.map((b) => b.leadingTrivia + b.raw).join('');

describe('a renumber continues the numbering the author wrote', () => {
	for (const route of ROUTES) {
		describe(route.gesture, () => {
			it.each(SPELLINGS)('%s', async (spelling) => {
				const markers = spelling.split(' ');
				const source =
					['aa', 'bb', 'cc', 'dd'].map((t, i) => `${markers[i]} ${t}`).join('\n') + '\n';
				const out = await route.run(source);
				expect(topMarkers(out)).toEqual(expectedMarkers(markers, route.from, route.items));
			});
		});
	}
});

// ── Loose lists ─────────────────────────────────────────────────────────────

// Miss-analysis: every spelling was one tight list, so a renumber that stopped at its own list node
// wrote the bytes the author wrote; a blank line between items makes one node per run.
/** The four items with a blank line between each (`loose`), or between the second and third. */
const SHAPES = {
	loose: { gap: [true, true, true], at: (k: number): [number, number] => [k, 0] },
	'two runs': {
		gap: [false, true, false],
		at: (k: number): [number, number] => (k < 2 ? [0, k] : [1, k - 2])
	}
};

/** A gesture on item `k` of the loose list, found in its own run. */
const LOOSE_ROUTES: {
	gesture: string;
	k: number;
	from: number;
	items: number;
	shapes: (keyof typeof SHAPES)[];
	run: (source: string, list: number, item: number) => Promise<string>;
}[] = [
	{
		gesture: 'Enter at the end of a',
		k: 0,
		from: 1,
		items: 5,
		shapes: ['loose', 'two runs'],
		run: async (source, list, item) => {
			const h = mountList(source, list);
			await h.listContext.insertItemAfter(item);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Enter at the end of b',
		k: 1,
		from: 2,
		items: 5,
		shapes: ['loose', 'two runs'],
		run: async (source, list, item) => {
			const h = mountList(source, list);
			await h.listContext.insertItemAfter(item);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'Enter inside b',
		k: 1,
		from: 2,
		items: 5,
		shapes: ['loose', 'two runs'],
		run: async (source, list, item) => {
			const h = mountList(source, list);
			await h.listContext.splitItemAtOffset(item, 0, 1);
			return serialize(h.deps.doc);
		}
	},
	{
		gesture: 'removing a whole',
		k: 0,
		from: 0,
		items: 3,
		shapes: ['loose', 'two runs'],
		run: removeItem
	},
	{
		gesture: 'removing b whole',
		k: 1,
		from: 1,
		items: 3,
		shapes: ['loose', 'two runs'],
		run: removeItem
	},
	{
		gesture: 'Tab on b',
		k: 1,
		from: 1,
		items: 3,
		shapes: ['two runs'],
		run: async (source, list, item) => {
			const h = mountList(source, list);
			await h.listContext.indentItem(item);
			return serialize(h.deps.doc);
		}
	}
];

/** Removes item `item` of the run at `list`: the run whole, block and all, where it is the only one. */
async function removeItem(source: string, list: number, item: number): Promise<string> {
	if (parse(source).children[list].children!.length === 1) {
		const top = makeTopHarness(source);
		await top.actions.deleteBlock(list, 'Delete');
		return serialize(top.deps.doc);
	}
	const h = makeNestedHarness(source, { index: list });
	await h.bundle.blockEdit.deleteBlock(item, 'Delete');
	return serialize(h.deps.doc);
}

describe('a renumber counts on across the runs of a loose list', () => {
	for (const route of LOOSE_ROUTES) {
		for (const shape of route.shapes) {
			describe(`${route.gesture}, ${shape}`, () => {
				it.each(SPELLINGS)('%s', async (spelling) => {
					const markers = spelling.split(' ');
					const { gap, at } = SHAPES[shape];
					const source = ['aa', 'bb', 'cc', 'dd']
						.map((t, i) => (i > 0 && gap[i - 1] ? '\n' : '') + `${markers[i]} ${t}\n`)
						.join('');
					const out = await route.run(source, ...at(route.k));
					expect(topMarkers(out)).toEqual(expectedMarkers(markers, route.from, route.items));
				});
			});
		}
	}

	// GFM reads these as two lists, so the second keeps the numbers its author wrote.
	it.each([
		['another delimiter', '1. aa\n\n1) bb\n', '1. aa\n2. \n\n1) bb\n'],
		['a paragraph between', '1. aa\n\npara\n\n1. bb\n', '1. aa\n2. \n\npara\n\n1. bb\n'],
		['a bullet between', '1. aa\n\n- x\n\n1. bb\n', '1. aa\n2. \n\n- x\n\n1. bb\n']
	])('no run after %s', async (_name, source, after) => {
		const h = mountList(source);
		await h.listContext.insertItemAfter(0);
		expect(serialize(h.deps.doc)).toBe(after);
	});

	// The carry follows the commit's own report: a list write that changed no item leaves the runs.
	it('carries nothing when the list reports no change', async () => {
		const source = '1. aa\n\n7. bb\n';
		const h = mountList(source);
		await h.controller.commitMultiScope({
			scopes: [{ node: h.getNode(), state: h.state, path: [0] }],
			snapshot: { path: asDocPath([0]), offset: 0 },
			mutate: () => [{ op: 'noop' }]
		});
		expect(serialize(h.deps.doc)).toBe(source);
	});
});
