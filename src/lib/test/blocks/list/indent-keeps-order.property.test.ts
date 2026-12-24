// @vitest-environment jsdom
// The keys that move list items never change the order the text reads in, and every move, Alt+Arrow's
// reorder included, leaves a tree its bytes read back as.
// Miss-analysis: the generator drew one shape at a time (a tight bullet list, no empty item holding a
// sublist, no block taking in lines) and every sublist at its parent's text column, so no moved item
// ever carried spaces of its own.
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import fc from 'fast-check';
import type { CstNode, Document } from '#lib/core/nodes.js';
import {
	installLayoutStubs,
	mountEditor,
	pressKeyAt,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { freshOrFixedSeed } from '#lib/test/invariants/arbitraries/index.js';
import { drainDevWarns, takeDevWarns } from '#lib/test/support/warn-gate.js';

beforeAll(installLayoutStubs);

type Seam = { getDocument(): Document };
let mounted: MountedEditor<Seam> | null = null;
afterEach(async () => {
	await mounted?.destroy();
	mounted = null;
});

// ── The documents ───────────────────────────────────────────────────────────

/** An item's text is `i<n>`, or empty; `open` puts it in a comment nothing closes, which takes in
 *  whatever lands under it; `more` puts a paragraph `p<n>` after its sublist. */
interface ItemShape {
	empty: boolean;
	open: boolean;
	sublist: ListShape | null;
	more: boolean;
}

/** `pad` is how far past its parent's text the list stands: spaces, or a tab where one reaches no
 *  further than three columns; `mixed` puts the items after its first back at the text. */
interface ListShape {
	ordered: boolean;
	loose: boolean;
	pad: number | 'tab';
	mixed: boolean;
	items: ItemShape[];
}

const arbPad = (depth: number): fc.Arbitrary<number | 'tab'> =>
	depth === 0
		? fc.oneof(
				{ weight: 3, arbitrary: fc.constant(0) },
				{ weight: 1, arbitrary: fc.nat({ max: 3 }) }
			)
		: fc.oneof(
				{ weight: 2, arbitrary: fc.constant(0) },
				{ weight: 2, arbitrary: fc.integer({ min: 1, max: 2 }) },
				{ weight: 1, arbitrary: fc.constant('tab' as const) }
			);

const arbList = (depth: number, open: fc.Arbitrary<boolean>): fc.Arbitrary<ListShape> =>
	fc.record({
		ordered: fc.boolean(),
		loose: fc.boolean(),
		pad: arbPad(depth),
		mixed: fc.boolean(),
		items: fc.array(
			fc.record({
				empty: fc.boolean(),
				open,
				sublist: depth < 2 ? fc.option(arbList(depth + 1, open), { freq: 2 }) : fc.constant(null),
				more: fc.boolean()
			}),
			{ minLength: 1, maxLength: 3 }
		)
	});

const arbDocOf = (open: fc.Arbitrary<boolean>) => {
	const list = arbList(0, open);
	return fc.record({
		lists: fc.oneof(
			list.map((only) => [only]),
			fc.tuple(list, list).map(([a, b]) => [a, { ...b, ordered: !a.ordered }])
		),
		quoted: fc.boolean()
	});
};
const arbDoc = arbDocOf(fc.constant(false));
const arbDocWithComments = arbDocOf(fc.nat({ max: 3 }).map((n) => n === 0));

/** Markdown for the drawn shape, with at most one empty item, so its `E` names one place. The order
 *  comes from the parse, not from here. */
function render({ lists, quoted }: { lists: ListShape[]; quoted: boolean }): string {
	let next = 0;
	let emptyDrawn = false;
	const lines: string[] = [];
	const writeList = (list: ListShape, indent: string, underText: boolean, parentAt = '') => {
		list.items.forEach((item, i) => {
			if (i > 0 && list.loose) lines.push('');
			const marker = list.ordered ? `${i + 1}. ` : '- ';
			// Right under a line of text, a bare marker reads as that text's underline.
			const empty = item.empty && !(i === 0 && underText) && !emptyDrawn;
			emptyDrawn ||= empty;
			const at = i > 0 && list.mixed ? indent : padded(indent, list.pad, parentAt);
			lines.push(`${at}${marker}${empty ? '' : `${item.open ? '<!-- ' : ''}i${next++}`}`);
			const inner = at + ' '.repeat(marker.length);
			if (item.sublist) {
				if (list.loose) lines.push('');
				writeList(item.sublist, inner, !empty && !list.loose, at);
			}
			// An empty item ends at a blank line unless it holds a sublist.
			if (item.more && (!empty || item.sublist)) lines.push('', `${inner}p${next++}`);
		});
	};
	lists.forEach((list, i) => {
		if (i > 0) lines.push('');
		writeList(list, '', false);
	});
	const body = quoted ? lines.map((line) => (line ? `> ${line}` : '>')) : lines;
	return body.join('\n') + '\n';
}

/** Where a list's items start: at `indent`, its parent's text, `pad` spaces past it, or at a tab
 *  after the parent's own line start (`parentAt`), the way a tab-indented file nests. */
function padded(indent: string, pad: number | 'tab', parentAt: string): string {
	if (pad !== 'tab') return indent + ' '.repeat(pad);
	// Under the top level's own indent a tab can stop short of the parent's text.
	return columns(parentAt + '\t') >= columns(indent) ? parentAt + '\t' : indent;
}

const columns = (text: string) =>
	[...text].reduce((c, ch) => (ch === '\t' ? c + 4 - (c % 4) : c + 1), 0);

// ── Reading the order ───────────────────────────────────────────────────────

/** Every text in document order; an empty item reads as `E`, so where it moved still counts. */
function readOrder(doc: Document): string[] {
	const order: string[] = [];
	const walk = (node: CstNode) => {
		if (node.kind === 'listItem' && isEmptyItem(node)) order.push('E');
		if (node.children) return node.children.forEach(walk);
		order.push(...(node.raw.match(/[ip]\d+/g) ?? []));
	};
	doc.children.forEach((child) => walk(child as CstNode));
	return order;
}

/** An item with no text of its own, whether it parsed with an empty paragraph or none. */
function isEmptyItem(item: CstNode): boolean {
	const first = item.children?.[0];
	return !first || (first.kind === 'paragraph' && first.raw.trim() === '');
}

interface Found {
	path: number[];
	offset: number;
	/** How many list items hold it. */
	depth: number;
}

/** Where `token` starts, in the paragraph that holds it. */
function find(doc: Document, token: string): Found | null {
	let found: Found | null = null;
	const walk = (node: CstNode, path: number[], items: number, parent: CstNode | null) => {
		if (found) return;
		if (node.children) {
			const depth = items + (node.kind === 'listItem' ? 1 : 0);
			node.children.forEach((child, i) => walk(child, [...path, i], depth, node));
			return;
		}
		if (token === 'E') {
			if (parent?.kind === 'listItem' && node.raw.trim() === '') {
				found = { path, offset: 0, depth: items };
			}
		} else if (node.raw.match(/[ip]\d+/g)?.includes(token)) {
			found = { path, offset: node.raw.indexOf(token), depth: items };
		}
	};
	doc.children.forEach((child, i) => walk(child as CstNode, [i], 0, null));
	return found;
}

// ── The presses ─────────────────────────────────────────────────────────────

type Press =
	| { kind: 'tab'; from: number; span: number; shift: boolean }
	| { kind: 'backspace'; at: number }
	| { kind: 'enter' }
	| { kind: 'exit'; at: number }
	| { kind: 'reorder'; at: number; up: boolean };

const arbPress: fc.Arbitrary<Press> = fc.oneof(
	{
		weight: 3,
		arbitrary: fc.record({
			kind: fc.constant('tab' as const),
			from: fc.nat(),
			// Zero presses at a caret; more reaches that many items down as a range.
			span: fc.nat({ max: 3 }),
			shift: fc.boolean()
		})
	},
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant('backspace' as const), at: fc.nat() }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant('enter' as const) }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant('exit' as const), at: fc.nat() }) },
	{
		weight: 1,
		arbitrary: fc.record({ kind: fc.constant('reorder' as const), at: fc.nat(), up: fc.boolean() })
	}
);

/** Places the caret or the range a press asks for and presses its key, or skips a press that has
 *  no target in the document as it now stands. */
async function press(editor: MountedEditor<Seam>, step: Press, order: string[]): Promise<void> {
	const doc = editor.instance.__test.getDocument();
	// The items' own texts, the empty one included; `p` paragraphs only end a range.
	const items = order.filter((token) => !token.startsWith('p'));
	if (items.length === 0) return;
	let anchor: Found | null;
	let focus: Found | null;
	let focusToken: string;
	let key: KeyboardEventInit;
	if (step.kind === 'exit') return exitTopLevelItem(editor, doc, items, step.at);
	if (step.kind === 'tab') {
		// Tab's nest keeps a body line's tab under a wider prefix, which moves its tab stop: a known
		// gap outside the property, so no Tab nests over a tab.
		if (!step.shift && editor.source().includes('\t')) return;
		const from = order.indexOf(items[step.from % items.length]);
		focusToken = order[Math.min(from + step.span, order.length - 1)];
		anchor = find(doc, order[from]);
		focus = find(doc, focusToken);
		key = { key: 'Tab', shiftKey: step.shift };
	} else if (step.kind === 'reorder') {
		focusToken = items[step.at % items.length];
		anchor = focus = find(doc, focusToken);
		key = { key: step.up ? 'ArrowUp' : 'ArrowDown', altKey: true };
	} else if (step.kind === 'backspace') {
		focusToken = items[step.at % items.length];
		anchor = focus = find(doc, focusToken);
		// Mid-paragraph, Backspace deletes a character instead of moving an item.
		if (anchor?.offset !== 0) return;
		key = { key: 'Backspace' };
	} else {
		focusToken = 'E';
		anchor = focus = find(doc, 'E');
		// Only a nested empty item lifts; a top-level one leaves the list instead.
		if (!anchor || anchor.depth < 2) return;
		key = { key: 'Enter' };
	}
	if (!anchor || !focus) return;
	// A collapsed pair is a caret, which also ends the range the last press kept.
	const atCaret = anchor.path.join() === focus.path.join();
	const end = atCaret || focusToken === 'E' ? focus.offset : focus.offset + 1;
	await editor.instance.__test.setPathSelection({
		anchor: { path: anchor.path, offset: anchor.offset },
		focus: { path: focus.path, offset: atCaret ? anchor.offset : end }
	});
	await editor.settle();
	await pressKey(surfaceAt(editor, focus.path), key);
}

/** Enter at the end of a top-level item's text hands what the item holds after it to a new empty
 *  item, and Enter there leaves the list with all of it. */
async function exitTopLevelItem(
	editor: MountedEditor<Seam>,
	doc: Document,
	items: string[],
	at: number
): Promise<void> {
	const token = items
		.filter((t) => t !== 'E')
		.find((t, i, all) => {
			const found = find(doc, t);
			return found?.depth === 1 && i >= at % all.length;
		});
	const found = token && find(doc, token);
	if (!found) return;
	const [item, leaf] = found.path
		.reduce<(Document | CstNode)[]>((chain, i) => [...chain, chain.at(-1)!.children![i]], [doc])
		.slice(-2) as CstNode[];
	// Enter in a comment gives it a line of its own rather than opening an item.
	if (leaf.kind !== 'paragraph') return;
	// A caret ends the range the last press kept, which Enter would otherwise replace.
	const caret = { path: found.path, offset: found.offset };
	await editor.instance.__test.setPathSelection({ anchor: caret, focus: caret });
	await editor.settle();
	// The text's end, not the token's: a Backspace join may have carried another item's text after it.
	const leavesAtOnce = isEmptyItem(item);
	await pressKeyAt(editor, found.path, leaf.raw.replace(/\r?\n$/, '').length, { key: 'Enter' });
	if (leavesAtOnce) return;
	// Its new item opens with the empty line, whichever block of the item above Enter split.
	const opened = [...found.path.slice(0, -2), found.path.at(-2)! + 1, 0];
	await pressKeyAt(editor, opened, 0, { key: 'Enter' });
}

/** Presses each of `presses` in turn on `shape`'s document, each leaving the text in its first order
 *  and a tree that reads back as it stands. */
async function keepsOrder(
	shape: { lists: ListShape[]; quoted: boolean },
	presses: Press[]
): Promise<void> {
	await mounted?.destroy();
	// What the last run's teardown warned about is not this run's.
	drainDevWarns();
	const editor = mountEditor<Seam>({ source: render(shape) });
	mounted = editor;
	let first = readOrder(editor.instance.__test.getDocument());
	for (const step of presses) {
		await press(editor, step, readOrder(editor.instance.__test.getDocument()));
		const now = readOrder(editor.instance.__test.getDocument());
		// Backspace in an empty item may delete it, which takes its `E` with it.
		const expected = now.includes('E') ? first : first.filter((t) => t !== 'E');
		// A reorder changes the order on purpose, and is held to reading back alone.
		if (step.kind === 'reorder') first = now;
		else expect(now).toEqual(expected);
		// A move that reads back as another tree is a broken move too.
		expect(takeDevWarns().map((w) => `${w.tag}: ${w.message}`)).toEqual([]);
	}
}

const inTurn = (press: fc.Arbitrary<Press>) => fc.array(press, { minLength: 1, maxLength: 5 });

describe('the keys that move list items keep the order the text reads in', () => {
	it('any sequence, over any lists, reads the text in its first order', async () => {
		await fc.assert(fc.asyncProperty(arbDoc, inTurn(arbPress), keepsOrder), {
			numRuns: 40,
			seed: freshOrFixedSeed(693)
		});
	}, 180_000);

	// At a caret only: a range's own text check (G1.58) counts blocks, and a comment that takes one
	// in leaves fewer.
	it('any sequence at a caret, beside comments nothing closes, does too', async () => {
		const atCaret = arbPress.map((step) => (step.kind === 'tab' ? { ...step, span: 0 } : step));
		await fc.assert(fc.asyncProperty(arbDocWithComments, inTurn(atCaret), keepsOrder), {
			numRuns: 40,
			seed: freshOrFixedSeed(694)
		});
	}, 180_000);
});

// The property's first shrunk counterexample: a range nests two items, then a caret lifts the
// first of them while the second still sits after it.
describe('pinned examples', () => {
	it('Tab over i0 to i2, then Shift+Tab on i1', async () => {
		const editor = mountEditor<Seam>({ source: '- i0\n- i1\n- i2\n- i3\n- i4\n- i5\n' });
		mounted = editor;
		await editor.instance.__test.setPathSelection({
			anchor: { path: [0, 0, 0], offset: 0 },
			focus: { path: [0, 2, 0], offset: 1 }
		});
		await editor.settle();
		await pressKey(surfaceAt(editor, [0, 2, 0]), { key: 'Tab' });
		const at = find(editor.instance.__test.getDocument(), 'i1')!.path;
		await editor.instance.__test.setPathSelection({
			anchor: { path: at, offset: 0 },
			focus: { path: at, offset: 0 }
		});
		await editor.settle();
		await pressKey(surfaceAt(editor, at), { key: 'Tab', shiftKey: true });

		expect(editor.source()).toBe('- i0\n- i1\n  - i2\n- i3\n- i4\n- i5\n');
	});
});

// The widened generator's first shrunk counterexamples: a sublist indented with a tab, its item
// lifted by a range's Shift+Tab, and by Backspace beside comments nothing closes.
describe('pinned deeper indents', () => {
	const item = (open: boolean, sublist: ListShape | null = null): ItemShape => ({
		empty: false,
		open,
		sublist,
		more: false
	});
	const list = (pad: number | 'tab', items: ItemShape[]): ListShape => ({
		ordered: false,
		loose: false,
		pad,
		mixed: false,
		items
	});
	const tabbed = (...after: ItemShape[]) => ({
		lists: [list(0, [item(false, list('tab', [item(false)])), ...after])],
		quoted: false
	});

	it('a range’s Shift+Tab over i0 and i1', async () => {
		await keepsOrder(tabbed(), [{ kind: 'tab', from: 0, span: 1, shift: true }]);
	});

	it('Backspace at i1, then Enter', async () => {
		const presses: Press[] = [{ kind: 'backspace', at: 1 }, { kind: 'enter' }];
		await keepsOrder(tabbed(item(true), item(true)), presses);
	});
});

// Miss-analysis: the exit press took its token's end for the text's end, which holds only until a
// Backspace joins the next item's text onto it.
it('a Backspace join, then the presses that leave the list, keep the order', async () => {
	const editor = mountEditor<Seam>({ source: '- i0\n- i1\n' });
	mounted = editor;
	const order = () => readOrder(editor.instance.__test.getDocument());
	await press(editor, { kind: 'backspace', at: 1 }, order());
	await press(editor, { kind: 'exit', at: 0 }, order());
	expect(order()).toEqual(['i0', 'i1']);
});
