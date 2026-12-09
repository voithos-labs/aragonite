// An edit to a fenced block's opener keeps every byte below it, on every route into a kind's
// write rule: the stranded closing line stays, read as a reload reads it.
// Miss-analysis (GH #768): the fence and `$$` rules each pinned their drop as intended, and no
// check compared what a rule kept against what the write left alone.
import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import type { Document } from '#lib/core/nodes.js';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { legalizeWrite, updateNodeContent } from '#lib/tree-operations/content-write.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { registerMermaidKind } from '#lib/test/harness/diagram-kind.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { makeSearchReplace, scanCompiled } from '#lib/test/harness/search-replace.js';
import { testView } from '#lib/test/harness/test-view.js';
import {
	useFixturePlugins,
	parseFixture as parse,
	fixtureGrammar
} from '#lib/test/harness/fixture-grammar.js';
import { latex } from '#packages/latex/src/index.js';
import { parseFixture } from '#lib/test/harness/fixture-grammar.js';

beforeEach(() => {
	useFixturePlugins([latex]);
	registerMermaidKind(testView());
});

/** Block 1 of each fixture loses its first `cut` bytes; `query` is a match that holds them. */
const KINDS: Array<{ kind: string; raw: string; cut: number; query: string; skip?: string }> = [
	{ kind: 'fencedCode', raw: '```js\ncode\n```\n', cut: 1, query: '```js' },
	// A replace into a block drawn as a picture of its source applies only when the kind survives it.
	{ kind: 'mathFence', raw: '```math\nx\n```\n', cut: 1, query: '```math', skip: 'a replace' },
	{ kind: 'mermaid', raw: '```mermaid\nA\n```\n', cut: 1, query: '```mermaid', skip: 'a replace' },
	{ kind: 'latex/block', raw: '$$\nx\n$$\n', cut: 1, query: '$$\nx', skip: 'a replace' }
];

const sourceOf = (raw: string) => `para\n\n${raw}\nafter\n`;

type Route = (source: string, fixture: (typeof KINDS)[number]) => Promise<Document> | Document;

const ROUTES: Array<[string, Route, (raw: string, cut: number) => string]> = [
	[
		'a typed key',
		(source, { raw, cut }) => {
			const { deps } = makeEditorActionsDeps(source);
			const typing = createUndoController(deps);
			const write = legalizeWrite(deps.doc, 1, raw.slice(cut), 'authored', fixtureGrammar);
			typing.typeLeaf(docPathFrom([1]), write, 0);
			return deps.doc;
		},
		(raw, cut) => sourceOf(raw.slice(cut))
	],
	[
		'a write no commit follows',
		(source, { raw, cut }) => {
			const doc = parse(source);
			updateNodeContent(doc, 1, raw.slice(cut), fixtureGrammar, createSharingState());
			return doc;
		},
		(raw, cut) => sourceOf(raw.slice(cut))
	],
	[
		'a replace',
		async (source, { query, cut }) => {
			const { deps, sr } = makeSearchReplace(source);
			await sr.replaceAll(scanCompiled(deps.doc, query, { caseSensitive: true }), query.slice(cut));
			return deps.doc;
		},
		(raw, cut) => sourceOf(raw.slice(cut))
	]
];

describe('a write rule keeps the bytes below an edited first line', () => {
	for (const fixture of KINDS) {
		for (const [route, run, expected] of ROUTES) {
			if (route === fixture.skip) continue;
			it(`${fixture.kind}, ${route}`, async () => {
				const doc = await run(sourceOf(fixture.raw), fixture);

				expect(serialize(doc)).toBe(expected(fixture.raw, fixture.cut));
				expectParseConverged(doc);
			});
		}
	}
});

// The suite's rows read the plugins it lists; a list lost on the way would leave them green.
it('reads with the plugins it lists', () => {
	expect(parseFixture('$$\nx\n$$\n').children[0].kind).toBe('latex/block');
});
