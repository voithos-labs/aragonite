// Replace All over several leaves of one container writes the bytes a replace leaf by leaf would,
// in every container kind, and rebuilds that container's bytes once rather than once per leaf.
// Miss-analysis: the replace suites asserted bytes in quotes and lists only, and never counted the
// container rebuilds, so a rebuild per replaced leaf (537 in one big quote) ran unseen.
// Miss-analysis, the empty rows: no row emptied a title over a nested list, where a chain walked
// after another chain's rebuild re-read its ancestor found it gone and threw, or wrote nowhere.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { createHistoryActions } from '#lib/editor-actions/commit/history.js';
import { createSearchReplace } from '#lib/editor-actions/search-replace.js';
import { rebuildContainerRaw } from '#lib/schema/container-raw.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { scanCompiled } from '#lib/test/harness/search-replace.js';
import { rangeSelectionOf } from '#lib/test/harness/undo-entry.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { directives } from '#lib/components/blocks/directive/directives.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { details } from '#packages/details/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';

vi.mock('#lib/schema/container-raw.js', async (original) => {
	const real = await original<typeof import('#lib/schema/container-raw.js')>();
	return { ...real, rebuildContainerRaw: vi.fn(real.rebuildContainerRaw) };
});

beforeEach(() => {
	useFixturePlugins([admonitions, details, footnotes, directives]);
	vi.mocked(rebuildContainerRaw).mockClear();
});

function replaceAllOver(source: string) {
	const harness = makeEditorActionsDeps(source);
	const controller = createUndoController(harness.deps);
	const sr = createSearchReplace(harness.deps, controller);
	return { ...harness, sr, undo: createHistoryActions(harness.deps, controller).requestUndo };
}

const MULTI = 'p\n\nq';

/** Every `foo` replaced by `xyzw`, by `MULTI` and, where listed, by nothing. */
const ROWS: { name: string; source: string; xyzw: string; multi: string; empty?: string }[] = [
	{
		name: 'nested quotes',
		source: '> foo one\n>\n> > foo two\n> > - foo three\n>\n> foo four\n',
		xyzw: '> xyzw one\n>\n> > xyzw two\n> > - xyzw three\n>\n> xyzw four\n',
		multi:
			'> p\n>\n> q one\n>\n> > p\n> >\n> > q two\n> > - p\n> >\n> >   q three\n>\n> p\n>\n> q four\n',
		empty: '>  one\n>\n> >  two\n> > -  three\n>\n>  four\n'
	},
	{
		name: 'nested lists',
		source: '- foo a\n  - foo b\n    1. foo c\n- foo d\n\n  foo e\n',
		xyzw: '- xyzw a\n  - xyzw b\n    1. xyzw c\n- xyzw d\n\n  xyzw e\n',
		multi: '- p\n\n  q a\n  - p\n\n    q b\n    1. p\n\n       q c\n- p\n\n  q d\n\n  p\n\n  q e\n',
		empty: '-  a\n  -  b\n    1.  c\n-  d\n\n   e\n'
	},
	{
		name: 'a quote holding a list holding a quote',
		source: '> - foo a\n>   1. foo b\n>      > foo c\n',
		xyzw: '> - xyzw a\n>   1. xyzw b\n>      > xyzw c\n',
		multi: '> - p\n>\n>   q a\n>   1. p\n>\n>      q b\n>      > p\n>      >\n>      > q c\n',
		empty: '> -  a\n>   1.  b\n>      >  c\n'
	},
	{
		name: 'an alert, its title row among the matches',
		source: '> [!NOTE] foo title\n> foo body\n>\n> - foo item\n>   > foo deep\n',
		xyzw: '> [!NOTE] xyzw title\n> xyzw body\n>\n> - xyzw item\n>   > xyzw deep\n',
		multi:
			'> [!NOTE] p\n>\n> q title\n> p\n>\n> q body\n>\n> - p\n>\n>   q item\n>   > p\n>   >\n>   > q deep\n',
		empty: '> [!NOTE]  title\n>  body\n>\n> -  item\n>   >  deep\n'
	},
	{
		name: 'an alert holding a quote holding nested lists',
		source: '> [!WARNING]\n> > - foo a\n> >   - foo b\n> >     1. foo c\n> > - foo d\n> foo e\n',
		xyzw: '> [!WARNING]\n> > - xyzw a\n> >   - xyzw b\n> >     1. xyzw c\n> > - xyzw d\n> xyzw e\n',
		multi:
			'> [!WARNING]\n> > - p\n> >\n> >   q a\n> >   - p\n> >\n> >     q b\n> >     1. p\n> >\n> >        q c\n> > - p\n> >\n> >   q d\n> p\n>\n> q e\n',
		empty: '> [!WARNING]\n> > -  a\n> >   -  b\n> >     1.  c\n> > -  d\n>  e\n'
	},
	{
		name: 'an alert inside a list item',
		source: '- > [!TIP] foo\n  > foo body\n  > - foo deep\n',
		xyzw: '- > [!TIP] xyzw\n  > xyzw body\n  > - xyzw deep\n',
		multi: '- > [!TIP] p\n  >\n  > q\n  > p\n  >\n  > q body\n  > - p\n  >\n  >   q deep\n',
		empty: '- > [!TIP] \n  >  body\n  > -  deep\n'
	},
	{
		name: 'an alert, its title row and a nested list among the matches',
		source: '> [!NOTE] foo\n> - a\n>   - foo b\n>     > foo c\n',
		xyzw: '> [!NOTE] xyzw\n> - a\n>   - xyzw b\n>     > xyzw c\n',
		multi: '> [!NOTE] p\n>\n> q\n> - a\n>   - p\n>\n>     q b\n>     > p\n>     >\n>     > q c\n',
		empty: '> [!NOTE] \n> - a\n>   -  b\n>     >  c\n'
	},
	{
		name: 'an admonition box',
		source: ':::note foo title\nfoo body\n\n- foo item\n  - foo nested\n:::\n',
		xyzw: ':::note xyzw title\nxyzw body\n\n- xyzw item\n  - xyzw nested\n:::\n',
		multi: ':::note p q title\np\n\nq body\n\n- p\n\n  q item\n  - p\n\n    q nested\n:::\n',
		empty: ':::note  title\n body\n\n-  item\n  -  nested\n:::\n'
	},
	{
		name: 'a box inside a list item',
		source: '- :::note foo\n  - foo a\n    - foo b\n  :::\n',
		xyzw: '- :::note xyzw\n  - xyzw a\n    - xyzw b\n  :::\n',
		multi: '- :::note p q\n  - p\n\n    q a\n    - p\n\n      q b\n  :::\n',
		empty: '- :::note \n  -  a\n    -  b\n  :::\n'
	},
	{
		name: 'a directive',
		source: ':::custom foo\nfoo body\n\n> foo quoted\n:::\n',
		xyzw: ':::custom xyzw\nxyzw body\n\n> xyzw quoted\n:::\n',
		multi: ':::custom p q\np\n\nq body\n\n> p\n>\n> q quoted\n:::\n',
		empty: ':::custom \n body\n\n>  quoted\n:::\n'
	},
	{
		name: "a directive's name among the matches",
		source: ':::foo\nfoo body\n\n- foo item\n  > foo deep\n:::\n',
		xyzw: ':::xyzw\nxyzw body\n\n- xyzw item\n  > xyzw deep\n:::\n',
		multi: ':::p q\np\n\nq body\n\n- p\n\n  q item\n  > p\n  >\n  > q deep\n:::\n',
		empty: ':::\n body\n\n-  item\n  >  deep\n:::\n'
	},
	{
		name: 'nested directives',
		source: '::::outer foo\n:::inner foo\nfoo body\n:::\n::::\n',
		xyzw: '::::outer xyzw\n:::inner xyzw\nxyzw body\n:::\n::::\n',
		multi: '::::outer p q\n:::inner p q\np\n\nq body\n:::\n::::\n',
		empty: '::::outer \n:::inner \n body\n:::\n::::\n'
	},
	{
		name: 'details, its summary among the matches',
		source:
			'<details>\n<summary>foo title</summary>\n\nfoo body\n\n- foo item\n  - foo nested\n\n</details>\n',
		xyzw: '<details>\n<summary>xyzw title</summary>\n\nxyzw body\n\n- xyzw item\n  - xyzw nested\n\n</details>\n',
		multi:
			'<details>\n<summary>p q title</summary>\n\np\n\nq body\n\n- p\n\n  q item\n  - p\n\n    q nested\n\n</details>\n',
		empty: '<details>\n<summary> title</summary>\n\n body\n\n-  item\n  -  nested\n\n</details>\n'
	},
	{
		name: 'a footnote definition',
		source: '[^1]: foo first\n\n    foo second\n\n    - foo item\n      > foo quote\n',
		xyzw: '[^1]: xyzw first\n\n    xyzw second\n\n    - xyzw item\n      > xyzw quote\n',
		multi:
			'[^1]: p\n\n    q first\n\n    p\n\n    q second\n\n    - p\n\n      q item\n      > p\n      >\n      > q quote\n',
		empty: '[^1]:  first\n\n     second\n\n    -  item\n      >  quote\n'
	},
	{
		name: 'a table, its header and body rows',
		source: '| foo | b |\n| --- | --- |\n| foo | x foo |\n| y | foo |\n',
		xyzw: '| xyzw | b |\n| --- | --- |\n| xyzw | x xyzw |\n| y | xyzw |\n',
		multi: '| p  q | b |\n| --- | --- |\n| p  q | x p  q |\n| y | p  q |\n',
		empty: '|  | b |\n| --- | --- |\n|  | x |\n| y |  |\n'
	},
	{
		name: 'a table in a quote',
		source: '> | foo | b |\n> | --- | --- |\n> | foo | x foo |\n> | y | foo |\n',
		xyzw: '> | xyzw | b |\n> | --- | --- |\n> | xyzw | x xyzw |\n> | y | xyzw |\n',
		multi: '> | p  q | b |\n> | --- | --- |\n> | p  q | x p  q |\n> | y | p  q |\n',
		empty: '> |  | b |\n> | --- | --- |\n> |  | x |\n> | y |  |\n'
	},
	{
		name: 'a table in a box, its title among the matches',
		source: ':::note foo\n| foo | b |\n| --- | --- |\n| foo | foo |\n:::\n',
		xyzw: ':::note xyzw\n| xyzw | b |\n| --- | --- |\n| xyzw | xyzw |\n:::\n',
		multi: ':::note p q\n| p  q | b |\n| --- | --- |\n| p  q | p  q |\n:::\n',
		empty: ':::note \n|  | b |\n| --- | --- |\n|  |  |\n:::\n'
	}
];

const crlf = (text: string) => text.replaceAll('\n', '\r\n');

const CASES = ROWS.flatMap(({ name, source, xyzw, multi, empty }) => [
	{ name: `${name}, xyzw`, source, template: 'xyzw', expected: xyzw },
	{ name: `${name}, xyzw, CRLF`, source: crlf(source), template: 'xyzw', expected: crlf(xyzw) },
	{ name: `${name}, a multi-line template`, source, template: MULTI, expected: multi },
	...(empty === undefined
		? []
		: [
				{ name: `${name}, nothing`, source, template: '', expected: empty },
				{
					name: `${name}, nothing, CRLF`,
					source: crlf(source),
					template: '',
					expected: crlf(empty)
				}
			])
]);

// A cell takes a pipe escaped and a line break folded, wherever its table sits: the top-level
// table's bytes, inside whatever lines the container adds.
const TABLE = '| foo | b |\n| --- | --- |\n| foo | x foo |\n';
const CELL_WRITES = [
	{ template: 'a|b', table: '| a\\|b | b |\n| --- | --- |\n| a\\|b | x a\\|b |\n' },
	{ template: 'p\nq', table: '| p q | b |\n| --- | --- |\n| p q | x p q |\n' }
];
const quoted = (prefix: string) => (table: string) =>
	table.replace(/^(?=.)/gm, '> ').replace(/^/, prefix);
const AROUND_TABLES: Record<string, (table: string) => string> = {
	'at the top level': (table) => table,
	'in a quote': quoted(''),
	'in an alert': quoted('> [!NOTE]\n'),
	'in a box': (table) => `:::note\n${table}:::\n`,
	'in details': (table) => `<details>\n<summary>s</summary>\n\n${table}\n</details>\n`
};
const PIPED = Object.entries(AROUND_TABLES).flatMap(([where, wrap]) =>
	CELL_WRITES.map(({ template, table }) => ({
		name: `a table ${where}, ${JSON.stringify(template)}`,
		source: wrap(TABLE),
		template,
		expected: wrap(table)
	}))
);

describe('Replace All over a container writes every leaf and undoes as one entry', () => {
	it.each([
		...CASES,
		...PIPED,
		...PIPED.map((c) => ({
			...c,
			name: `${c.name}, CRLF`,
			source: crlf(c.source),
			expected: crlf(c.expected)
		}))
	])('$name', async ({ source, template, expected }) => {
		const h = replaceAllOver(source);
		const matches = scanCompiled(h.deps.doc, 'foo');

		expect(await h.sr.replaceAll(matches, template)).toBe(matches.length);

		expect(serialize(h.deps.doc)).toBe(expected);
		const stack = h.deps.undoManager.getStacks().undo;
		expect(stack).toHaveLength(1);
		expect(rangeSelectionOf(stack[0]).anchor).toEqual({
			path: matches[0].path,
			offset: matches[0].start
		});
		await h.undo();
		expect(serialize(h.deps.doc)).toBe(source);
	});
});

describe('Replace All rebuilds a container once', () => {
	it('rebuilds a quote holding five matched paragraphs once', async () => {
		const h = replaceAllOver('> foo\n>\n> foo\n>\n> foo\n>\n> foo\n>\n> foo\n');

		await h.sr.replaceAll(scanCompiled(h.deps.doc, 'foo'), 'bar');

		expect(serialize(h.deps.doc)).toBe('> bar\n>\n> bar\n>\n> bar\n>\n> bar\n>\n> bar\n');
		expect(rebuildContainerRaw).toHaveBeenCalledTimes(1);
	});
});
