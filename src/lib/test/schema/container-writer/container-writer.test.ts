// The container writer against today's per-kind writers, over named documents for tab columns,
// lazy lines and the container facts, and the law harness's and respelled containers' draws.
// `CONTAINER_WRITER_DIFF=full` adds the behavior corpus and the spec's examples, with more draws.
import { beforeEach, describe, expect, it } from 'vitest';
import { devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { perfEnabled } from '#lib/perf/instruments.js';
import { tryGetBlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import { writeContainerRaw } from '#lib/schema/container-writer.js';
import { COLON_LINES } from '#lib/schema/colon-lines.js';
import { QUOTE_LINES } from '#lib/core/parsers/blockquote.js';
import { LIST_ITEM_LINES } from '#lib/core/parsers/list.js';
import type { AnyBlockKind, CstNode } from '#lib/core/nodes.js';
import { createEditorGrammar } from '#lib/schema/editor-grammar.js';
import { activationFor } from '#lib/schema/plugin-activation.js';
import { memoPlugin } from '../../../../routes/test/plugins/memo/memo-plugin';
import { testLeaf } from '#lib/test/harness/test-kinds.js';
import {
	differentialDocuments,
	rowsOf,
	runDifferential,
	type Mismatch,
	type Writer
} from './differential';
import { todayWriter } from './today-writers';
import {
	useFixturePlugins,
	parseFixture as parse,
	fixtureGrammar
} from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { details } from '#packages/details/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';

const shaped: Writer = (node: CstNode, changed) => writeContainerRaw(node, fixtureGrammar, changed);

beforeEach(() => {
	useFixturePlugins([admonitions, details, footnotes]);
});

describe('the container writer against today’s writers', () => {
	it('gives the same bytes and asks for the same rereads', () => {
		// A region splice compares itself with a full rebuild only under the dev checks.
		expect([devChecksOn, perfEnabled()]).toEqual([true, false]);
		const scale = process.env.CONTAINER_WRITER_DIFF === 'full' ? 'full' : 'quick';
		const tally = runDifferential(differentialDocuments(scale, 20261106), todayWriter, shaped);
		expect(tally.cases).toBeGreaterThan(scale === 'full' ? 100_000 : 1_000);
		expect(tally.throws).toEqual([]);
		expect(tally.warns).toEqual({});
		expect(tally.mismatches.filter((m) => !ruled(m)).slice(0, 3)).toEqual([]);
		// Both ruled changes show up in the run, so the filter above can't hide a quiet writer.
		expect(new Set(tally.mismatches.map((m) => m.kind))).toEqual(
			new Set(['blockquote', 'admonitions/alert'])
		);
	}, 600_000);
});

/** The two ruled changes from the writers before: a quote emptied of all its text keeps its
 *  markers as spelled, and an alert's head line keeps its spelling while it writes the same type. */
function ruled({ kind, before, today, shaped, rereads }: Mismatch): boolean {
	if (rereads[0] !== rereads[1] || (kind !== 'blockquote' && kind !== 'admonitions/alert'))
		return false;
	const [was, old, now] = [before, today, shaped].map((raw) => raw.split('\n'));
	const markerOnly = (line: string) => /^[ \t>]*\r?$/.test(line);
	const markers = (line: string) => line.replace(/[ \t\r]/g, '');
	const emptied = (kind === 'admonitions/alert' ? now.slice(1) : now).every(markerOnly);
	return (
		old.length === now.length &&
		old.every(
			(line, i) =>
				line === now[i] ||
				(emptied && markerOnly(line) && markerOnly(now[i]) && markers(line) === markers(now[i])) ||
				(kind === 'admonitions/alert' && i === 0 && now[0] === was[0])
		)
	);
}

// Today's bytes after one edit, which the container writer gives too. A row whose bytes disagree
// with the container facts says so in its name.
const NAMED_ROWS: [name: string, source: string, edit: string, kind: string, bytes: string][] = [
	[
		'tab after > kept on a changed line',
		'>\tfoo\n>\tbar\n',
		'x on line 0 child 0',
		'blockquote',
		'>\tfoox\n>\tbar\n'
	],
	[
		'two tabs after > read as bytes, not columns',
		'>\t\tfoo\n',
		'line added child 0',
		'blockquote',
		'>\t\tfoo\n> new\n'
	],
	// Miss-analysis: these rows pinned the lost tab as today's bytes, and none typed in a
	// tab-indented nested item, where every keystroke lost it.
	[
		'a straddled tab stays on a line that changes',
		'-\tfoo\n\tbar\n',
		'x on last line child 0',
		'listItem',
		'-\tfoo\n\tbarx\n'
	],
	[
		'a tab-indented nested item keeps its tab when it changes',
		'- a\n\t- b\n',
		'x on line 0 child 1',
		'listItem',
		'- a\n\t- bx\n'
	],
	[
		'an untouched straddled line keeps its tab',
		'-\tfoo\n\tbar\n',
		'x on line 0 child 0',
		'listItem',
		'-\tfoox\n\tbar\n'
	],
	[
		'a three-wide item keeps its straddled tab',
		'1. a\n\n \tb\n',
		'x on line 0 child 1',
		'listItem',
		'1. a\n\n \tbx\n'
	],
	[
		'a tab on the column keeps its byte prefix',
		'  -\ta\n\tb\n',
		'x on last line child 0',
		'listItem',
		'  -\ta\n\tbx\n'
	],
	[
		'a renumber re-indents to the new column',
		'1. a\n\n \tb\n',
		'marker renumbered or swapped',
		'listItem',
		'10. a\n\n     b\n'
	],
	['a lazy quote line stays lazy', '> a\nb\n', 'x on last line child 0', 'blockquote', '> a\nbx\n'],
	[
		'a new line above a lazy one takes the marker',
		'> a\nb\n',
		'line added child 0',
		'blockquote',
		'> a\n> new\nb\n'
	],
	['a lazy item line stays lazy', '- a\nb\n', 'x on last line child 0', 'listItem', '- a\nbx\n'],
	[
		'a lazy footnote line stays lazy',
		'[^1]: a\nb\n',
		'x on last line child 0',
		'footnotes/definition',
		'[^1]: a\nbx\n'
	],
	[
		'a task box is paragraph text to a lazy line below it',
		'- [x]\t> q\nx y\n',
		'x on last line child 0',
		'listItem',
		'- [x]\t> q\nx yx\n'
	],
	[
		'an item marker moves to the new first line',
		'p\n\n- a\n\n  b\n',
		'child 0 removed, next trivia cleared',
		'listItem',
		'- b\n'
	],
	[
		'a footnote marker moves to the new first line',
		'p\n\n[^1]: a\n\n    b\n',
		'child 0 removed, next trivia cleared',
		'footnotes/definition',
		'[^1]: b\n'
	],
	[
		'a quote emptied of all its text keeps its marker as spelled',
		'> quoted',
		'text deleted',
		'blockquote',
		'> '
	],
	['an emptied quote keeps an unspaced marker', '>quoted', 'text deleted', 'blockquote', '>'],
	['an emptied item keeps its marker', '- item', 'body emptied', 'listItem', '- '],
	[
		'an emptied footnote keeps its marker',
		'[^1]: A rock.\n',
		'text deleted',
		'footnotes/definition',
		'[^1]: \n'
	],
	[
		'an alert emptied of all its text keeps its head line and its body line’s marker',
		'> [!NOTE]\n> a\n',
		'text deleted',
		'admonitions/alert',
		'> [!NOTE]\n> \n'
	],
	[
		'an emptied callout keeps its fences',
		':::note Title\nx\n:::\n',
		'body emptied',
		'admonitions/admonition',
		':::note Title\n:::\n'
	],
	[
		'a callout fence grows past a body closer',
		':::note\nx\n:::\n',
		'closer-like line added child 1',
		'admonitions/admonition',
		'::::note\nx\n:::\n::::\n'
	],
	[
		'a quote line holding ::: is text',
		'> :::\n> a\n',
		'closer-like line added child 0',
		'blockquote',
		'> :::\n> :::\n> a\n'
	],
	[
		'the last child ends the file',
		'> a\n> b',
		'line added child 0',
		'blockquote',
		'> a\n> new\n> b'
	],
	[
		'the closing line ends the file',
		':::note\nx\n:::',
		'closer-like line added child 1',
		'admonitions/admonition',
		'::::note\nx\n:::\n::::'
	],
	[
		'an alert head keeps its spelling',
		'>[!NOTE]\n> a\n',
		'x on line 0 child 0',
		'admonitions/alert',
		'>[!NOTE]\n> ax\n'
	],
	[
		'an alert head whose type changed is written the alert’s way',
		'>[!NOTE]\n> a\n',
		'type changed',
		'admonitions/alert',
		'> [!TIP]\n> a\n'
	],
	[
		'an untouched spelled line keeps its bytes',
		'> [!TIP]\n>b\n> c\n',
		'x on last line child 0',
		'admonitions/alert',
		'> [!TIP]\n>b\n> cx\n'
	],
	[
		'a longer closing line is kept',
		':::spoiler\nhidden\n:::::\n',
		'x on line 0 child 1',
		'directiveContainer',
		':::spoiler\nhiddenx\n:::::\n'
	],
	// A last line with no line ending that reads as nothing is held by no child: the writer gives
	// it back under a body line, and a body with no line loses it.
	[
		'an alert’s bare `>` last line with no ending is lost',
		'> [!NOTE]\n>',
		'unchanged',
		'admonitions/alert',
		'> [!NOTE]'
	],
	[
		'an item’s blank last line with no ending is kept',
		'- a\n\n  b\n  ',
		'unchanged',
		'listItem',
		'- a\n\n  b\n  '
	],
	[
		'a details block’s tag lines take its opening line’s ending',
		'<details>\n<summary>T</summary>\r\n\nx\n\n</details>\n',
		'unchanged',
		'details/details',
		'<details>\n<summary>T</summary>\n\nx\n\n</details>\n'
	]
];

// No bundled container states a shape whose lines are never lazy, so a kind made here holds it.
describe('a shape whose lines are never lazy', () => {
	it.each([
		['marked', QUOTE_LINES, '> a\nb\n', '> a\n> b\n'],
		['indented', LIST_ITEM_LINES, '- a\nb\n', '- a\n  b\n']
	] as const)(
		'writes its marker on a line a lazy one left bare (%s)',
		(name, lines, source, bytes) => {
			const kind = testLeaf(`never-lazy-${name}`, {
				mergeRole: 'container',
				container: { lines: { ...lines, lazy: false } }
			});
			// An item is read inside its list.
			const read = parse(source).children[0];
			const node = name === 'indented' ? read.children![0] : read;
			node.kind = kind;
			writeContainerRaw(node, fixtureGrammar);
			expect(node.raw).toBe(bytes);
		}
	);
});

describe('the built-in containers', () => {
	it.each([
		['blockquote', QUOTE_LINES],
		['listItem', LIST_ITEM_LINES],
		['directiveContainer', COLON_LINES]
	])('%s declares its lines and no rebuildRaw', (kind, lines) => {
		const descriptor = tryGetBlockKindDescriptor(kind as AnyBlockKind)!;
		expect([descriptor.lines, descriptor.rebuildRaw]).toEqual([lines, undefined]);
	});
});

describe('named rows', () => {
	it.each(NAMED_ROWS)('%s', (_, source, edit, kind, bytes) => {
		const rows = rowsOf(source, edit, shaped).filter((row) => row.kind === kind);
		expect(rows.map((row) => row.raw)).toEqual([bytes]);
	});

	// The emptied-container rule is for a whole quote: a reorder or a split inside one that still
	// holds text pairs a blank line with a line that had text, which must not lend it `> `.
	it('writes a line it empties in a quote still holding text as a bare `>`', () => {
		const quote = parse('> a\n> b\n> c\n').children[0];
		quote.children = [
			{ kind: 'paragraph', leadingTrivia: '', raw: 'a\n' },
			{ kind: 'paragraph', leadingTrivia: '\n', raw: 'c\n' }
		];
		writeContainerRaw(quote, fixtureGrammar);
		expect(quote.raw).toBe('> a\n>\n> c\n');
	});

	it('writes a blank line it adds to a quote as a bare `>`', () => {
		const quote = parse('> a\n').children[0];
		quote.children = [
			{ kind: 'paragraph', leadingTrivia: '', raw: 'a\n' },
			{ kind: 'paragraph', leadingTrivia: '\n', raw: 'b\n' }
		];
		writeContainerRaw(quote, fixtureGrammar);
		expect(quote.raw).toBe('> a\n>\n> b\n');
	});
});

describe('the editor’s grammar', () => {
	// The writer asks the grammar it's handed, never the built-ins', whether a kept lazy line still
	// continues: where that grammar opens a block on it, the quote's bytes are read again whole.
	it.each([
		['the built-ins’', false],
		['a memo-listing', true]
	])('reads a kept lazy line under %s grammar as it is handed', (_, rereads) => {
		const quote = parse('> a\n%% m\n', {
			grammar: createEditorGrammar({ plugins: activationFor([]) })
		}).children[0];
		quote.children![0].raw = 'ab\n%% m\n';
		useFixturePlugins(rereads ? [memoPlugin] : []);
		expect(writeContainerRaw(quote, fixtureGrammar)).toEqual({ rereads });
		expect(quote.raw).toBe('> ab\n%% m\n');
	});
});
