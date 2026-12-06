// A plugin kind that holds its own fence keeps its fence through a replace, as a code block does:
// a body line turned into the closer grows the fence. A replace that would read the formula back as
// another block is declined, since math is drawn as a picture of its source.
// Miss-analysis (GH #566): every fence replace test drove the built-in code block alone.
import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib';
import type { Document } from '#lib/core/nodes.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { makeSearchReplace, scanCompiled } from '#lib/test/harness/search-replace.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { latex } from '#packages/latex/src/index.js';

const scan = (doc: Document, query: string) => scanCompiled(doc, query, { caseSensitive: true });

/** The kinds a reload reads the replaced document as. */
const reloadKinds = (doc: Document) => parse(serialize(doc)).children.map((c) => c.kind);

beforeEach(() => {
	useFixturePlugins([latex]);
});

describe('search/replace into a math fence', () => {
	it.each([
		['backtick', '```'],
		['tilde', '~~~']
	])('grows a %s fence past a body line replaced into its closer', async (_marker, run) => {
		const { deps, sr } = makeSearchReplace(`${run}math\nXX\ny\n${run}\n\npara B\n`);

		await sr.replaceAll(scan(deps.doc, 'XX'), run);

		const grown = run + run[0];
		expect(serialize(deps.doc)).toBe(`${grown}math\n${run}\ny\n${grown}\n\npara B\n`);
		expect(reloadKinds(deps.doc)).toEqual(['latex/block', 'paragraph']);
		expectParseConverged(deps.doc);
	});

	it('declines a replace over the opener line, which would strand its closer', async () => {
		const { deps, sr } = makeSearchReplace('```math\nx\n```\n\npara B\n');

		expect(await sr.replaceAll(scan(deps.doc, '```math\n'), '')).toBe(0);

		expect(serialize(deps.doc)).toBe('```math\nx\n```\n\npara B\n');
		expect(reloadKinds(deps.doc)).toEqual(['latex/block', 'paragraph']);
	});
});
