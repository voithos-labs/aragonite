// @vitest-environment jsdom
// A plugin's container under a marker of its own, found in the document's bytes: every text
// position has its byte, and a range in it is cut and removed as the same range in a quote is,
// through the editor's routes and over the range-edit core's named rows.
// Miss-analysis: every byte map and removal row drew a built-in's or a bundled plugin's marker,
// which the map read by a pattern of its own, so no row held a marker only a line shape states.
import { definePlugin } from '#lib/plugin.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { displayLength } from '#lib/core/lines.js';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { container } from '#lib/components/block-makers/container.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import { documentByteMap } from '#lib/tree-operations/container-offsets.js';
import { editRange, type Gesture } from '#lib/range-edit/edit-range.js';
import { rangeHost } from '#lib/range-edit/host.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	mountSettled,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { deleteBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { createPasteCoordinator } from '#lib/editor-actions/paste-coordinator.js';
import { readAsOpened } from '#lib/schema/opened-reading.js';
import { mermaid } from '#packages/mermaid/src/index.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';
import { syntaxGrammar } from '../../harness/syntax-grammar';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { NAMED_ROWS, rangeOf, unmark } from '../../range-edit/named-rows';
import { noTransforms } from '../../range-edit/test-host';
import { allBlockPaths } from '../../invariants/arbitraries/index';
import { clipboardGesture, pasteGesture, placeRange, type Editor } from '../../range-laws/gestures';
import { at } from '#lib/test/harness/editor-selection.js';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

/** A quote's lines under `%>`: the same indent before the marker, the same space or tab after. */
const BOX = {
	shape: 'marked',
	first: '%> ',
	rest: '%> ',
	reads: /^ {0,3}%>[ \t]?/,
	lazy: true
} as const;

/** One container type under each line shape, none of whose markers a built-in writes; `joining`
 *  takes a pasted one of its own in, as a quote does, and `quiet` interrupts no paragraph. */
const boxes = definePlugin({
	name: 'boxes',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container({
				name: 'box',
				label: 'Box',
				lines: BOX,
				interrupts: true,
				sample: '%> x',
				insert: { none: 'a test block type' }
			}),
			container({
				name: 'joining',
				label: 'Joining',
				lines: { ...BOX, first: '$> ', rest: '$> ', reads: /^ {0,3}\$>[ \t]?/ },
				merges: {},
				interrupts: true,
				sample: '$> x',
				insert: { none: 'a test block type' }
			}),
			container({
				name: 'headed',
				label: 'Headed',
				interrupts: true,
				lines: {
					...BOX,
					first: '%! ',
					rest: '%! ',
					reads: /^%! ?/,
					head: {
						match: /^\[!(\w+)\]$/,
						data: (match: RegExpExecArray) => ({ type: match[1] }),
						write: (data: { type: string }) => `[!${data.type}]`
					}
				},
				sample: '%! [!NOTE]\n%! x',
				insert: { none: 'a test block type' }
			}),
			container({
				name: 'quiet',
				label: 'Quiet',
				lines: { ...BOX, first: '&> ', rest: '&> ', reads: /^ {0,3}&>[ \t]?/ },
				sample: '&> x',
				insert: { none: 'a test block type' }
			}),
			container({
				name: 'note',
				label: 'Note',
				joins: false,
				lines: {
					shape: 'indented',
					open: /^@(\w+): ?/,
					data: (match: RegExpExecArray) => ({ label: match[1] }),
					first: (data: { label: string }) => `@${data.label}: `,
					rest: () => '    ',
					lazy: true
				},
				sample: '@a: x',
				insert: { none: 'a test block type' }
			})
		]
	})
});

const PLUGINS = [...SYNTAX_PLUGINS, mermaid, boxes];

async function mounted(source: string): Promise<Editor> {
	return mountSettled<EditorTestSurface>({ source, plugins: PLUGINS });
}

const withoutSpans = (node: CstNode): CstNode =>
	({ ...node, childSpans: undefined, children: node.children?.map(withoutSpans) }) as CstNode;

/** Each text position of `doc` whose byte holds another character, or reads back as another. */
function misplaced(doc: Document): string[] {
	const source = serialize(doc);
	const map = documentByteMap(measured(doc));
	const out: string[] = [];
	for (const path of allBlockPaths(doc)) {
		const node = blockNodeAt(doc, path)!;
		if (node.children) continue;
		for (let offset = 0; offset <= displayLength(node.raw); offset++) {
			// No text position sits between a line's `\r` and its `\n`.
			if (node.raw[offset - 1] === '\r' && node.raw[offset] === '\n') continue;
			const byte = map.byteOf(path, offset);
			const held = byte === null ? undefined : source[byte];
			const back = byte === null ? null : map.leafAt(byte);
			const here = offset < displayLength(node.raw) ? node.raw[offset] : held;
			if (held !== here || JSON.stringify(back) !== JSON.stringify({ path, offset })) {
				out.push(`[${path}]@${offset}: byte ${byte} holds ${JSON.stringify(held)}`);
			}
		}
	}
	return out;
}

describe('the byte map finds the text of a container under its own marker', () => {
	it.each([
		[
			'a quote, as the built-in reads it',
			'> one\r\n> more\r\n>\r\n> two\r\nlazy\r\n',
			'blockquote'
		],
		['marked', 'para\n\n%> one\n%> more\n%>\n%> two\nlazy\n\ntail\n', 'boxes/box'],
		['marked, CRLF', 'para\r\n\r\n%> one\r\n%>\r\n%> two\r\n\r\ntail\r\n', 'boxes/box'],
		['a quote in it', '%> one\n%>\n%> > two\n%> > three\n', 'boxes/box'],
		['in a quote', '> %> one\n> %>\n> %> two\n', 'blockquote'],
		['under a head line', '%! [!NOTE]\n%!\n%! one\n%!\n%! two\n\ntail\n', 'boxes/headed'],
		['indented', 'para\n\n@a: one\nlazy\n\n    two\n\n    - item\n\ntail\n', 'boxes/note']
	])('%s', async (_name, source, kind) => {
		const doc = (await mounted(source)).instance.__test.getDocument() as unknown as Document;
		expect(doc.children.map((block) => block.kind)).toContain(kind);
		expect(misplaced(doc)).toEqual([]);
		expect(misplaced({ ...doc, children: doc.children.map(withoutSpans) })).toEqual([]);
	});
});

describe('a container under its own marker keeps its child spans as a quote does', () => {
	// Miss-analysis: the span rows drew quotes, so a closing line read by the quote's own pattern
	// kept every drawn container's spans and dropped a box's.
	it.each([
		['ending on a marker with no line ending', '> one\n>\n> two\n> '],
		['ending on a bare marker with none', '> one\n>\n> two\n>'],
		['ending on a line of text', '> one\n>\n> two\n']
	])('%s', async (_name, source) => {
		const spans = async (text: string) => {
			const doc = (await mounted(text)).instance.__test.getDocument();
			return doc.children[0].childSpans?.length;
		};
		expect(await spans(source)).toBe(4);
		expect(await spans(boxed(source))).toBe(4);
	});
});

/** `text` with each line's opening run of quote markers, behind a list marker too, written as
 *  `mark` (the box's), or only the markers at `depths` of each run, outermost 0. */
const boxing =
	(depths?: readonly number[], mark = '%>') =>
	(text: string): string =>
		text.replace(
			/^( {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+)?((?: {0,3}>[ \t]?)+)/gm,
			(_line, item: string | undefined, run: string) => {
				let depth = 0;
				const marks = run.replace(/>/g, () => (!depths || depths.includes(depth++) ? mark : '>'));
				return (item ?? '') + marks;
			}
		);
const boxed = boxing();
const quoted = (text: string) => /^ {0,3}>/m.test(text);
const headed = (text: string) => text.replace(/^>/gm, '%!');
const noted = (text: string) => text.replace(/\[\^a\]:/g, '@a:');

const ALERT = 'para\n\n> [!NOTE]\n> one\n>\n> two\n\ntail\n';
const FOOTNOTE = 'para\n\n[^a]: one\n    more\n\n    two\n\ntail\n';

type Point = [path: number[], offset: number];

/** Ranges over a quote's lines, each run again with `%>` for the quote's `>`; over an alert's and a
 *  footnote's, with the marker `twin` writes for theirs. */
const RANGES: Record<
	string,
	[source: string, from: Point, to: Point, twin?: (text: string) => string]
> = {
	'all its text, mid-document': ['para\n\n> one\n>\n> two\n\ntail\n', [[1, 0], 0], [[1, 1], 3]],
	'all its text, ending the document': ['para\n\n> one\n>\n> two', [[1, 0], 0], [[1, 1], 3]],
	'all its text, alone': ['> one\n>\n> two\n', [[0, 0], 0], [[0, 1], 3]],
	'part of two children': ['para\n\n> one\n> more\n>\n> two\n> end\n', [[1, 0], 5], [[1, 1], 2]],
	'its first child whole': ['para\n\n> one\n>\n> two\n\ntail\n', [[1, 0], 0], [[1, 1], 0]],
	'from the paragraph above': ['para\n\n> one\n>\n> two\n\ntail\n', [[0], 2], [[1, 0], 1]],
	'into the paragraph below': ['para\n\n> one\n>\n> two\n\ntail\n', [[1, 1], 1], [[2], 2]],
	'into a list it holds': [
		'> one\n>\n> - two\n> - three\n\ntail\n',
		[[0, 0], 1],
		[[0, 1, 1, 0], 2]
	],
	CRLF: ['para\r\n\r\n> one\r\n>\r\n> two\r\n\r\ntail\r\n', [[1, 0], 1], [[1, 1], 2]],
	// Each of the next three reads a line of markers alone: the closing line a fence keeps, the
	// blank line above the start, and the blank line of the container around under the end.
	'out of a fenced block it holds': [
		'> :::note\n> ***\n>\n> body\n> :::\n>\n> para\n> more\n',
		[[0, 0, 1], 0],
		[[0, 1], 4]
	],
	'from a block under its blank line': [
		'intro\n\n> above\n>\n> # text\n> below\n\n# h\n',
		[[1, 1], 0],
		[[1, 2], 5]
	],
	'to the end of one inside another, a blank line below': [
		'> > above\n> > # text\n> > below\n>\n> more\n',
		[[0, 0, 1], 0],
		[[0, 0, 2], 5]
	],
	'under a head line, all its text': [ALERT, [[1, 0], 0], [[1, 1], 3], headed],
	'under a head line, into the paragraph below': [ALERT, [[1, 1], 1], [[2], 2], headed],
	'indented, part of two children': [FOOTNOTE, [[1, 0], 5], [[1, 1], 2], noted],
	'indented, from the paragraph above': [FOOTNOTE, [[0], 2], [[1, 0], 1], noted]
};

/** What `route` leaves of `source` and writes to the clipboard, over the range `from`..`to`. */
async function removed(
	source: string,
	from: Point,
	to: Point,
	route: 'Backspace' | 'Delete' | 'cut'
): Promise<{ source: string; copy: string }> {
	await destroyMountedEditors();
	const editor = await mounted(source);
	expect(await placeRange(editor, { anchor: at(...from), focus: at(...to) })).toBe(true);
	if (route === 'cut') {
		const copy = (await clipboardGesture(editor, 'cut', 'key'))['text/plain'] ?? '';
		return { source: editor.source(), copy };
	}
	await pressHardwareKey(document.activeElement as HTMLElement, { key: route });
	await editor.settle();
	return { source: editor.source(), copy: '' };
}

describe('a range in a container under its own marker goes as under a built-in’s', () => {
	for (const route of ['Backspace', 'Delete', 'cut'] as const) {
		it.each(Object.entries(RANGES))(`${route}: %s`, async (_name, row) => {
			const [source, from, to, twin = boxed] = row;
			const known = await removed(source, from, to, route);
			expect(known.source, 'the range went').not.toBe(source);
			const own = await removed(twin(source), from, to, route);
			expect(own).toEqual({ source: twin(known.source), copy: twin(known.copy) });
		});
	}
});

/** A clipboard pasted by key at a caret in a quote's text. One holding a quote runs again under
 *  `$>`, the container that takes a pasted one of its own in; the others under `%>`. */
const PASTES: Record<string, [source: string, caret: Point, clip: string]> = {
	'a line ending at a line’s end over more text': ['> one\n> two\n> three\n', [[0, 0], 3], 'o\n'],
	'a line ending at an item’s line end over its next line': [
		'> - one\n>   two\n> - b\n',
		[[0, 0, 0, 0], 3],
		'o\n'
	],
	'a heading at a link definition’s end': ['> [a]: /url\n>\n> text\n', [[0, 0], 9], '# h\n'],
	'one ending on a fence at a line’s text start': [
		'> a\n\n> b\n',
		[[0, 0], 0],
		'> q\n> ```\n> c\n> ```\n'
	],
	'one ending on a bare marker at a line’s text start': [
		'> a\n\n> b\n',
		[[0, 0], 0],
		'> x\n>\n>     co\n> '
	]
};

/** `source` after `clip` is pasted by key at `caret`, and after a letter typed next. */
async function pasted(source: string, caret: Point, clip: string): Promise<string[]> {
	await destroyMountedEditors();
	const editor = await mounted(source);
	expect(await placeRange(editor, { anchor: at(...caret), focus: at(...caret) })).toBe(true);
	await pasteGesture(editor, { 'text/plain': clip }, 'key');
	await editor.settle();
	const after = editor.source();
	await pressHardwareKey(document.activeElement as HTMLElement, { key: 'y' });
	await editor.settle();
	return [after, editor.source()];
}

// Miss-analysis: the mounted twin rows removed ranges and typed keys, and none pasted, so the reads
// a pasted line ending and a pasted container make were held under a quote's marker alone.
describe('a paste in a container under its own marker lands as under a built-in’s', () => {
	it.each(Object.entries(PASTES))('%s', async (_name, [source, caret, clip]) => {
		const twin = quoted(clip) ? boxing(undefined, '$>') : boxed;
		const known = await pasted(source, caret, clip);
		expect(known[0], 'the paste landed').not.toBe(source);
		expect(await pasted(twin(source), caret, twin(clip))).toEqual(known.map(twin));
	});
});

type Key = 'x' | 'Enter' | 'Backspace' | 'Delete';

/** A selection in a container's text that a key then writes over, each ending or emptying its
 *  container where the writer reads a line of markers alone. */
const WRITES: Record<
	string,
	[source: string, path: number[], from: number, to: number, twin?: (text: string) => string]
> = {
	'ending on a marker with no line ending': ['> ab\n>\n> ', [0, 0], 1, 1],
	'ending on a bare marker line, its text emptied': ['> ab\n>\n', [0, 0], 0, 2],
	'indented, ending on its indent with no line ending': ['[^a]: ab\n\n    ', [0, 0], 1, 1, noted],
	'indented, its text emptied over a table': ['[^a]: ab\n \t \n| H |\n| - |\n', [0, 0], 0, 2, noted]
};

/** `source` after `key` over `from`..`to` of the block at `path`, and after a letter typed next. */
async function written(
	source: string,
	path: number[],
	from: number,
	to: number,
	key: Key
): Promise<string[]> {
	await destroyMountedEditors();
	const editor = await mounted(source);
	selectRange(surfaceAt(editor, path), from, to);
	await editor.settle();
	const focused = () => document.activeElement as HTMLElement;
	if (key === 'Backspace' || key === 'Delete') await deleteBy(focused(), key);
	else await pressHardwareKey(focused(), { key });
	await editor.settle();
	const after = editor.source();
	await pressHardwareKey(focused(), { key: 'y' });
	await editor.settle();
	return [after, editor.source()];
}

// Miss-analysis: the twin rows removed ranges and none typed, so a writer reading a quote's `>`
// by hand at a container's last line or first line passed under every box.
describe('a key in a container under its own marker writes as under a built-in’s', () => {
	for (const key of ['x', 'Enter', 'Backspace', 'Delete'] as const) {
		it.each(Object.entries(WRITES))(`${key}: %s`, async (_name, row) => {
			const [source, path, from, to, twin = boxed] = row;
			const known = await written(source, path, from, to, key);
			expect(known[0], 'the key wrote').not.toBe(source);
			expect(await written(twin(source), path, from, to, key)).toEqual(known.map(twin));
		});
	}
});

/** Where byte `at` of `source` sits once `twin` boxed its quote markers. */
const twinAt = (twin: (text: string) => string, source: string, at: number) =>
	twin(source.slice(0, at) + '\u0001' + source.slice(at)).indexOf('\u0001');

/** What the range-edit core answers over the marked range of `marked` with its quote markers boxed
 *  by `twin`, and that answer as the quote's, boxed the same way. */
async function twinAnswers(
	marked: string,
	gesture: Gesture,
	mode: 'source' | 'live',
	twin = boxed
) {
	const grammar = syntaxGrammar(PLUGINS);
	const host = noTransforms(rangeHost(fixtureReading({ grammar }, mode)));
	const source = unmark(marked);
	const range = rangeOf(marked);
	const quote = editRange(source, range, gesture, mode, host);
	const moved = (text: string, at: number) => twinAt(twin, text, at);
	const twinned =
		typeof gesture === 'string'
			? gesture
			: 'paste' in gesture
				? { ...gesture, paste: twin(gesture.paste) }
				: 'text' in gesture
					? { text: twin(gesture.text) }
					: { ...gesture, drop: moved(source, gesture.drop) };
	const box = editRange(
		twin(source),
		{ from: moved(source, range.from), to: moved(source, range.to) },
		twinned,
		mode,
		host
	);
	return {
		got: { source: box.source, clipboard: box.clipboard, caret: box.caret },
		want: {
			source: twin(quote.source),
			clipboard: quote.clipboard === undefined ? undefined : twin(quote.clipboard),
			caret: { ...quote.caret, at: moved(quote.source, quote.caret.at) }
		}
	};
}

/** The row whose quote leaves its caret where the removal began, inside the marker of the line a
 *  parting line pushed down; the box's sits inside its own wider marker, so only the line maps. */
const CARET_INSIDE_A_MARKER =
	'L4 a line the text above still opens keeps its quote’s marker on the blank line before it';

const caretLine = (answer: { source: string; caret: { at: number; holds: string } }) => ({
	...answer,
	caret: {
		line: answer.source.slice(0, answer.caret.at).split('\n').length,
		...answer.caret,
		at: 0
	}
});

const pasting = (paste: string): Gesture => ({ paste, plain: false, holds: 'text' });

/** Shapes whose answer reads a line's markers: the blank line keeping two blocks apart, a paste into
 *  an empty block beside a blank line, and a box and a quote held one in the other. */
const TWIN_ROWS: [name: string, marked: string, gesture: Gesture, depths?: number[]][] = [
	['a rule taken from between a paragraph and code', '> a\n> ⟦***⟧\n>     code\n', 'backspace'],
	['a rule taken from above a table', '> a\n> ⟦***⟧\n> | h |\n> | - |\n', 'backspace'],
	['a rule taken from under a blank line above code', '> a\n>\n> ⟦***⟧\n>     code\n', 'backspace'],
	[
		'a paste into an emptied heading under a blank line',
		'> a\n>\n> #⟦⟧\n>\n> b\n',
		{ paste: '# h\n', plain: false, holds: 'text' }
	],
	[
		'a paste into an empty list item above an empty first line',
		'- ⟦⟧\n>\n> x\n',
		{ paste: '# h\n', plain: false, holds: 'text' }
	],
	[
		'a paste into an empty paragraph above code',
		'> para\n>\n> ⟦⟧\n>     code\n',
		{ paste: 'p', plain: false, holds: 'text' }
	],
	['a box in a quote', '> > ⟦a⟧\n> >\n> > b\n>\n> c\n', 'backspace', [1]],
	['a quote in a box', '> > ⟦a⟧\n> >\n> > b\n>\n> c\n', 'backspace', [0]],
	// The start's line goes where a blank line of the box around parts it from the block below.
	[
		'out of a box in a box to its end, a blank line below',
		'> > above\n> > ⟦# text\n> > below⟧\n>\n> more\n',
		'backspace'
	],
	// Pastes ending in a list, whose landing reads the line the caret is left on and the one above
	// the block below.
	[
		'a paste ending in a list over the text of a line',
		'a\n> ⟦b⟧\n',
		{ paste: 'para\n\n- a\n- b\n', plain: false, holds: 'text' }
	],
	[
		'a paste ending in a list at a line’s text start',
		'> ⟦⟧a\n> b\n',
		{ paste: 'para\n\n- a\n- b\n', plain: false, holds: 'text' }
	],
	[
		'a paste ending in a list into an empty line over text',
		'> a\n>\n> ⟦⟧\n> b\n',
		{ paste: 'para\n\n- a\n- b\n', plain: false, holds: 'text' }
	],
	[
		'a paste ending in a list into an empty line over a list',
		'> a\n>\n> ⟦⟧\n> - b\n',
		{ paste: '1. one\n', plain: false, holds: 'text' }
	],
	// Miss-analysis: no twin row pasted a line ending, and no twin container took a pasted one in,
	// so the reads those make of the line under the caret were held by quote rows alone.
	[
		'a line ending pasted at a line’s end over more text',
		'> one⟦⟧\n> two\n> three\n',
		pasting('o\n')
	],
	[
		'a line ending pasted at an item’s line end over its next line',
		'> - one⟦⟧\n>   two\n> - b\n',
		pasting('o\n')
	],
	['a heading pasted at a link definition’s end', '> [a]: /url⟦⟧\n>\n> text\n', pasting('# h\n')],
	[
		'a line ending and text pasted at a heading’s text start',
		'> # ⟦⟧Title here\n>\n> After\n',
		pasting('\nx')
	],
	[
		'a box ending on a fence pasted at a line’s text start',
		'> ⟦⟧a\n\n> b\n',
		pasting('> q\n> ```\n> c\n> ```\n')
	],
	[
		'a box ending on a bare marker pasted at a line’s text start',
		'> ⟦⟧a\n\n> b\n',
		pasting('> x\n>\n>     co\n> ')
	],
	['a box’s list pasted at an item’s empty row', '> - a\n>\n>   ⟦⟧\n', pasting('> - l')],
	// Miss-analysis: no twin row typed text over a range or pasted a list into an empty line over a
	// nested block, so the marker reads those make were held by quote rows alone.
	[
		'a typed `>` over a box’s text, between blank lines',
		'> x\n>\n> ⟦a\n>\n> b⟧\n>\n> c\n',
		{ text: '>' }
	],
	['a typed `>` over a rule flush above a box', '⟦***\n\n⟧> one\n', { text: '>' }],
	['a list pasted into a box’s empty line over a box in it', '> ⟦⟧\n> > b\n', pasting('1. one')],
	[
		'a copy dropped at an item’s end, a blank line over its list',
		'> one⟦\n>\n> - ⟧two\n> - three\n>\n> four\n',
		{ drop: 15, copy: true, holds: 'text' }
	]
];

const clipOf = (gesture: Gesture) =>
	typeof gesture === 'string'
		? ''
		: 'paste' in gesture
			? gesture.paste
			: 'text' in gesture
				? gesture.text
				: '';

describe.each([
	['the box’s marker', '%>', false],
	['the marker of a box that takes a pasted one in', '$>', true]
] as const)(
	'the range-edit core answers a named quote row alike under %s',
	(_kind, mark, merges) => {
		// A quote takes a pasted quote in, which only a container that declares `merges` mirrors.
		const mirrored = (gesture: Gesture) => merges || !quoted(clipOf(gesture));
		const rows = NAMED_ROWS.filter(
			(row) =>
				(typeof row.gesture === 'string' || 'paste' in row.gesture) &&
				(quoted(unmark(row.source)) || quoted(clipOf(row.gesture))) &&
				// An alert's head line is the quote's own; under another marker it is text.
				!(row.source + clipOf(row.gesture)).includes('[!') &&
				mirrored(row.gesture)
		);
		for (const mode of ['source', 'live'] as const) {
			it.each(rows)(`${mode}: $name`, async (row) => {
				const twin = boxing(undefined, mark);
				const { got, want } = await twinAnswers(row.source, row.gesture, row.mode ?? mode, twin);
				if (row.name === CARET_INSIDE_A_MARKER) expect(caretLine(got)).toEqual(caretLine(want));
				else expect(got).toEqual(want);
			});
		}

		it.each(TWIN_ROWS.filter((row) => mirrored(row[2])))(
			'%s',
			async (_name, marked, gesture, depths) => {
				const { got, want } = await twinAnswers(marked, gesture, 'source', boxing(depths, mark));
				expect(got).toEqual(want);
			}
		);
	}
);

describe('the range-edit core reads a marker the editor’s list turned on', () => {
	// Miss-analysis: every twin row mounted its editor with the box on, so none read a marker the
	// editor's list turned on after a range edit had read the markers once.
	it('after `use` turns the box on in an editor that has made a range edit', async () => {
		const editor = mountEditor<EditorTestSurface>({
			source: 'x\n',
			plugins: PLUGINS.filter((plugin) => plugin !== boxes)
		});
		await editor.settle();
		const reading = fixtureReading({ grammar: editor.instance.__test.getGrammar() });
		const marked = '%> a\n%> ⟦***⟧\n%>     code\n';
		// A host per gesture, as the editor builds one: it keeps the trees it read by their bytes.
		const answer = () =>
			editRange(
				unmark(marked),
				rangeOf(marked),
				'backspace',
				'source',
				noTransforms(rangeHost(reading))
			);
		answer();
		editor.instance.use(PLUGINS);
		await editor.settle();
		expect(answer().source).toBe('%> a\n%>\n%>     code\n');
	});
});

const outline = (nodes: readonly CstNode[]): string =>
	nodes.map((n) => (n.children?.length ? `${n.kind}(${outline(n.children)})` : n.kind)).join(' ');

/** `lines` as a document, at top level or inside a container, an empty line its own way. */
const DEPTHS: Record<string, (lines: string[]) => string> = {
	'top level': (lines) => lines.join('\n'),
	quote: (lines) => lines.map((l) => (l ? `> ${l}` : '>')).join('\n'),
	'list item': (lines) => lines.map((l, i) => (i === 0 ? `- ${l}` : l && `  ${l}`)).join('\n'),
	box: (lines) => lines.map((l) => (l ? `%> ${l}` : '%>')).join('\n')
};

/** A box that interrupts no paragraph under a block an edit leaves above it: a rule taken from
 *  between them or pasted over (`left` stands in its place), or a paste into an empty paragraph. */
const QUIET_BELOW = Object.entries(DEPTHS).flatMap(([depth, write]) =>
	[['&> x'], ['&>', '&> x']].flatMap((box) => {
		const taken = write(['para', '⟦***⟧', ...box]) + '\n';
		const empty = write(['para', '', '⟦⟧', ...box]) + '\n';
		const rows: [Gesture, string, left?: string][] = [
			['backspace', taken],
			['cut', taken],
			[{ paste: 'p\n', plain: false, holds: 'text' }, taken, ' paragraph'],
			[{ paste: 'p', plain: false, holds: 'text' }, empty]
		];
		return rows.map(([gesture, marked, left = '']) => ({
			name: `${depth}, ${JSON.stringify(gesture)}: ${JSON.stringify(marked)}`,
			gesture,
			marked,
			left
		}));
	})
);

describe('a box that interrupts no paragraph stays a box under the block an edit leaves above it', () => {
	it.each(QUIET_BELOW)('$name', async ({ gesture, marked, left }) => {
		const grammar = syntaxGrammar(PLUGINS);
		const host = noTransforms(rangeHost(fixtureReading({ grammar })));
		const source = unmark(marked);
		const out = editRange(source, rangeOf(marked), gesture, 'source', host).source;
		const kinds = (text: string) => outline(parse(text, { grammar }).children as CstNode[]);
		expect(kinds(out), out).toBe(kinds(source).replace(' thematicBreak', left));
	});
});

// Miss-analysis: the parity rows for the core's empty paragraph held built-in and `:::` containers,
// none under a marker of its own, so nothing set the core's spelling beside the editor's in a box.
describe('the core opens the paragraph the caret between blocks opens, in a box', () => {
	it.each([
		['marked', 'para\n\n%> first\n%>\n%> ***\n%>\n%> last\n\nafter\n', 'boxes/box'],
		['indented', 'para\n\n@a: first\n\n    ***\n\n    last\n\nafter\n', 'boxes/note']
	])('%s', async (_name, source, kind) => {
		const grammar = syntaxGrammar(PLUGINS);
		const reading = fixtureReading({ grammar });
		const read = () => readAsOpened(source, { grammar, scope: 'document' });
		const doc = read();
		expect(doc.children[1].kind).toBe(kind);
		for (let index = 0; index <= doc.children[1].children!.length; index++) {
			const core = rangeHost(reading).openedAt(doc, [1], index);
			const harness = makeEditorActionsDeps(read(), { reading });
			const coordinator = createPasteCoordinator(harness.deps, createUndoController(harness.deps));
			const opened = await coordinator.insertParagraph([1, index], '');
			expect(core?.source ?? null, `slot ${index}`).toBe(
				opened ? serialize(harness.deps.doc) : null
			);
		}
	});
});

// The core's rows read the list's grammar with no editor mounted, so it must read as a mounted one's.
it('the grammar read with no editor reads each row’s source as the mounted editor’s', async () => {
	const mountedGrammar = (await mounted('x\n')).instance.__test.getGrammar();
	const read = (source: string, grammar: GrammarView) =>
		readAsOpened(source, { grammar, scope: 'document' });
	const named = NAMED_ROWS.map((row) => unmark(row.source));
	const sources = [
		...named,
		...['%>', '$>'].flatMap((mark) => named.map(boxing(undefined, mark))),
		...QUIET_BELOW.map((row) => unmark(row.marked))
	];
	const unmountedGrammar = syntaxGrammar(PLUGINS);
	for (const source of sources)
		expect(read(source, unmountedGrammar), source).toEqual(read(source, mountedGrammar));
});
