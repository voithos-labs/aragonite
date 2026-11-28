// Miss-analysis (GH #635, #616): each route kept the open last line by hand or not at all, and
// every route's own suite ended its fixtures in a line break, so no route was ever run as a class.

import { describe, it, expect, beforeEach } from 'vitest';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { documentLineEnding } from '#lib/core/lines.js';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { ensureEditableContainers } from '#lib/schema/opened-reading.js';
import { activateDirectiveGrammar } from '#lib/core/directive/activate.js';
import { DIRECTIVE_CONTAINER } from '#lib/core/directive/kinds.js';
import { createFocusActions } from '#lib/editor-actions/focus/focus.js';
import { createBlockEditActions } from '#lib/editor-actions/block-edit.js';
import { buildExitReplacement } from '#lib/tree-operations/list/exit-replacement.js';
import { buildQuoteExitReplacement } from '#lib/tree-operations/blockquote.js';
import {
	makeContainerHarness,
	makeListContextAt,
	makeTopHarness
} from '#lib/test/harness/editor-actions.js';
import { makeHarness, runOp, type Op } from '#lib/test/undo/restoration-ops.js';
import { testDirectiveViews } from '#lib/test/harness/test-view.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { ALERT, admonitionsGrammar } from '#lib/test/support/admonitions-grammar.js';
import type { GrammarView } from '#lib/schema/block-openers.js';

type Route = (source: string) => Promise<Document>;

const top =
	(edit: (h: ReturnType<typeof makeTopHarness>) => unknown): Route =>
	async (source) => {
		const h = makeTopHarness(source);
		await edit(h);
		return h.deps.doc;
	};

/** A structural edit inside the container at `path`, through its own commit scope. */
const inContainer =
	(
		path: number[],
		edit: (bundle: ReturnType<typeof makeContainerHarness>['bundle']) => Promise<unknown>,
		grammar?: GrammarView
	): Route =>
	async (source) => {
		const h = makeContainerHarness(source, path, {
			reading: grammar && fixtureReading({ grammar })
		});
		await edit(h.bundle);
		return h.deps.doc;
	};

/** A table menu action on the document's first table, through the table's own commit. */
const tableOp =
	(op: Op): Route =>
	async (source) => {
		const h = makeHarness(source);
		await runOp(h, op);
		return h.deps.doc;
	};

const listEndEnter: Route = async (source) => {
	const h = makeTopHarness(source);
	const { listContext } = makeListContextAt(h.deps, 1, { controller: h.controller });
	await listContext.insertItemAfter(1);
	return h.deps.doc;
};

/** Enter at the end of the quote's last line, then Enter again on the empty line it made. */
const quoteExit: Route = async (source) => {
	const h = makeContainerHarness(source, [1]);
	await h.bundle.blockEdit.splitBlock(0, 1);
	await createBlockEditActions(h.deps, h.controller).replaceBlock(
		1,
		buildQuoteExitReplacement(h.deps.doc.children[1], h.deps.reading.grammar),
		{ replacementIndex: 1, offset: 0 },
		{ snapshotOffset: 0 }
	);
	return h.deps.doc;
};

const listExit = (itemIndex: number): Route =>
	top((h) => {
		const list = h.deps.doc.children[1];
		const exit = buildExitReplacement(
			list,
			itemIndex,
			documentLineEnding(h.deps.doc),
			defaultGrammarView
		);
		return h.actions.replaceBlock(
			1,
			exit.blocks,
			{
				replacementIndex: exit.paragraphIndex,
				offset: 0
			},
			{ snapshotOffset: 0 }
		);
	});

// Each row's source is LF; the table runs it again mirrored to CRLF.
const ROUTES: { name: string; source: string; after: string; route: Route }[] = [
	// ── through the document's commit ──
	{
		name: 'ArrowDown past the last block appends an empty block, which keeps its break',
		source: 'intro\n\none',
		after: 'intro\n\none\n\n\n',
		route: top((h) => createFocusActions(h.deps, h.controller).moveFocus(2, 'start'))
	},
	{
		name: 'the trailing insert row adds an empty block, which keeps its break',
		source: 'intro\n\none',
		after: 'intro\n\none\n\n\n',
		route: top((h) => h.actions.insertParagraph(2, ''))
	},
	{
		name: 'a typed paragraph inserted past the end stays open',
		source: 'intro\n\none',
		after: 'intro\n\none\n\nx',
		route: top((h) => h.actions.insertParagraph(2, 'x'))
	},
	{
		name: 'deleting the last block leaves the block above open',
		source: 'intro\n\na\n\nb',
		after: 'intro\n\na',
		route: top((h) => h.actions.deleteBlock(2, 'keyless'))
	},
	{
		name: 'Enter mid-line leaves the second half open',
		source: 'intro\n\npara',
		after: 'intro\n\npa\n\nra',
		route: top((h) => h.actions.splitBlock(1, 2))
	},
	{
		name: 'Enter at the end makes an empty last block, which keeps its break',
		source: 'intro\n\npara',
		after: 'intro\n\npara\n\n\n',
		route: top((h) => h.actions.splitBlock(1, 4))
	},
	{
		name: 'a list exit at the last item lands on an empty block, which keeps its break',
		source: 'intro\n\n- a\n- ',
		after: 'intro\n\n- a\n\n\n',
		route: listExit(1)
	},
	{
		name: 'a list exit mid-list leaves the list below open',
		source: 'intro\n\n- a\n- \n- c',
		after: 'intro\n\n- a\n\n\n- c',
		route: listExit(1)
	},
	// ── through a container's commit, on the last line ──
	{
		name: 'Enter at the end of the last list item adds an empty item, which keeps its break',
		source: 'intro\n\n- a\n- b',
		after: 'intro\n\n- a\n- b\n- \n',
		route: listEndEnter
	},
	{
		name: 'a quote exit at the end lands on an empty block, which keeps its break',
		source: 'intro\n\n> a',
		after: 'intro\n\n> a\n\n\n',
		route: quoteExit
	},
	{
		name: 'deleting a last quote child leaves the quote open',
		source: 'intro\n\n> a\n>\n> b',
		after: 'intro\n\n> a',
		route: inContainer([1], (bundle) => bundle.blockEdit.deleteBlock(1, 'keyless'))
	},
	// ── a table row that stops being the last line takes an ending ──
	{
		name: 'deleting the header of a last table ends the row that replaces it',
		source: 'intro\n\n|a|\n|-|\n|1|',
		after: 'intro\n\n|1|\n|-|',
		route: tableOp({ t: 'tableDeleteRow', i: 0 })
	},
	// ── a blank last line stays whole ──
	{
		name: 'a quote’s trailing `>` line gives its break up when the quote becomes last',
		source: 'intro\n\n> q\n>\n\nlast',
		after: 'intro\n\n> q\n>',
		route: top((h) => h.actions.deleteBlock(2, 'keyless'))
	},
	{
		name: 'a quote whose last child is an empty line keeps its break when it becomes last',
		source: 'intro\n\n> q\n>\n>\n\nlast',
		after: 'intro\n\n> q\n>\n>\n',
		route: top((h) => h.actions.deleteBlock(2, 'keyless'))
	},
	{
		name: 'Enter at the end of a last quote line makes an empty line, which keeps its break',
		source: 'intro\n\n> a',
		after: 'intro\n\n> a\n>\n>\n',
		route: inContainer([1], (bundle) => bundle.blockEdit.splitBlock(0, 1))
	},
	{
		name: 'Enter at the end of a quote line in a last list item keeps the empty line’s break',
		source: 'intro\n\n- > a',
		after: 'intro\n\n- > a\n  >\n  >\n',
		route: inContainer([1, 0, 0], (bundle) => bundle.blockEdit.splitBlock(0, 1))
	},
	// Miss-analysis: every row wrote into a document that still held a line, so none typed into an
	// emptied one, which the last-line check read as ending in a line break.
	{
		name: 'a letter typed once the only line is erased stands with no break',
		source: 'one',
		after: 'x',
		route: top(async (h) => {
			await h.actions.updateBlockContent(0, '', 'authored', 'join-typing', 3, 0);
			await h.actions.updateBlockContent(0, 'x', 'authored', 'join-typing', 0, 1);
		})
	}
];

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

type Shape = [kind: string, children: Shape | null][];
const shapeOf = (nodes: readonly CstNode[]): Shape =>
	nodes.map((node) => [node.kind, node.children ? shapeOf(node.children) : null]);

/** The blocks a reload of `doc`'s bytes holds once loaded, an empty container's paragraph included. */
function reloadedShape(doc: Document, grammar?: GrammarView): Shape {
	const reload = parse(serialize(doc), { grammar });
	for (const node of reload.children) ensureEditableContainers(node, documentLineEnding(reload));
	return shapeOf(reload.children);
}

describe('a structural edit keeps an open last line open, unless it is blank (GH #635, #616)', () => {
	describe.each([
		['LF', (text: string) => text],
		['CRLF', crlf]
	])('%s', (_ending, mirror) => {
		it.each(ROUTES)('$name', async ({ source, after, route }) => {
			const doc = await route(mirror(source));
			expect(serialize(doc)).toBe(mirror(after));
			expect(reloadedShape(doc)).toEqual(shapeOf(doc.children));
		});
	});
});

// An opaque container rebuilds its own raw, closer line included, inside the commit's chain rebuild,
// so the release has to run after it for the directive to end open.
describe('a directive container that ends the document', () => {
	it.each([
		[
			'the block below it deleted',
			'intro\n\n:::note\nbody\n:::\n\nlast',
			'intro\n\n:::note\nbody\n:::',
			top((h) => h.actions.deleteBlock(2, 'keyless'))
		],
		[
			'a block split inside it',
			'intro\n\n:::note\nbody\n:::',
			'intro\n\n:::note\nbo\n\ndy\n:::',
			inContainer([1], (bundle) => bundle.blockEdit.splitBlock(1, 2))
		]
	])('%s keeps the closer line open', async (_name, source, after, route) => {
		activateDirectiveGrammar(testDirectiveViews());
		const doc = await route(source);
		expect(doc.children[1].kind).toBe(DIRECTIVE_CONTAINER);
		expect(serialize(doc)).toBe(after);
	});
});

// Miss-analysis: the quote exit row asserted only after its second commit, so no row stopped on
// the empty line an Enter leaves inside a last quote, where the blank check read `>` instead.
describe('Enter at the end of a last alert line', () => {
	let grammar: GrammarView;
	beforeEach(() => {
		grammar = admonitionsGrammar();
	});

	it.each([
		['LF', (text: string) => text],
		['CRLF', crlf]
	])('%s: the empty line keeps its break', async (_ending, mirror) => {
		const route = inContainer([1], (bundle) => bundle.blockEdit.splitBlock(0, 1), grammar);
		const doc = await route(mirror('intro\n\n> [!NOTE]\n> a'));
		expect(doc.children[1].kind).toBe(ALERT);
		expect(serialize(doc)).toBe(mirror('intro\n\n> [!NOTE]\n> a\n>\n>\n'));
		expect(reloadedShape(doc, grammar)).toEqual(shapeOf(doc.children));
	});
});
