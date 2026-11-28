// Miss-analysis: the open-last-line suite checked the bytes a structural edit left, never an edit
// after it, so no test saw an opaque container rebuild from a line ending its metadata had missed.
import { beforeEach, describe, expect, it } from 'vitest';
import { serialize } from '#lib';
import { documentLineEnding } from '#lib/core/lines.js';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { legalizeWrite } from '#lib/tree-operations/content-write.js';
import { registerMermaidKind } from '#lib/test/harness/diagram-kind.js';
import { makeTopHarness, type TopHarness } from '#lib/test/harness/editor-actions.js';
import { describeConvergence } from '#lib/testing/parse-convergence.js';
import { testView } from '#lib/test/harness/test-view.js';
import {
	useFixturePlugins,
	fixtureGrammar,
	parseFixture
} from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';

type Edit = (h: TopHarness) => Promise<unknown> | void;

const commitCode =
	(code: string): Edit =>
	(h) =>
		h.actions.updateBlockMetadata(0, { code });

const typeInBody =
	(raw: string): Edit =>
	(h) => {
		const owner = h.deps.doc.children[0];
		const body = { children: owner.children!, owner, lineEnding: documentLineEnding(h.deps.doc) };
		const write = legalizeWrite(body, 0, raw, 'authored', fixtureGrammar);
		const typing = h.controller;
		expect(typing.typeLeaf(docPathFrom([0, 0]), write, 0).wrote).toBe(true);
	};

/** The document's last block goes, so the container above gives its line ending up. */
const deleteLast: Edit = (h) => h.actions.deleteBlock(h.deps.doc.children.length - 1, 'keyless');

/** A paragraph goes below an open last block, which ends its line first. */
const insertBelow: Edit = (h) => h.actions.insertParagraph(h.deps.doc.children.length, 'x');

const ROWS: { name: string; source: string; structural: Edit; plain: Edit }[] = [
	{
		name: 'mermaid releasing its ending',
		source: '```mermaid\ngraph TD\n```\n\npara',
		structural: deleteLast,
		plain: commitCode('graph LR\n')
	},
	{
		name: 'mermaid ending its open line',
		source: '```mermaid\ngraph TD\n```',
		structural: insertBelow,
		plain: commitCode('graph LR\n')
	},
	{
		name: 'a directive releasing its ending',
		source: ':::spoiler\nhidden\n:::\n\npara',
		structural: deleteLast,
		plain: typeInBody('shown\n')
	},
	{
		name: 'a directive ending its open line',
		source: ':::spoiler\nhidden\n:::',
		structural: insertBelow,
		plain: typeInBody('shown\n')
	}
];

describe('an opaque container’s metadata follows the open last line (#640)', () => {
	beforeEach(() => {
		useFixturePlugins([admonitions]);
		registerMermaidKind(testView());
	});

	// The rows read the plugins listed above; a list lost on the way would leave them green.
	it('reads with the plugins it lists', () => {
		expect(parseFixture(':::note\nx\n:::\n').children[0].kind).toBe('admonitions/admonition');
	});

	for (const row of ROWS) {
		it(`${row.name}: the next edit gives the bytes a reload would`, async () => {
			const live = makeTopHarness(row.source);
			await row.structural(live);
			expect(describeConvergence(live.deps.doc, fixtureGrammar)).toBeNull();

			const reloaded = makeTopHarness(serialize(live.deps.doc));
			await row.plain(live);
			await row.plain(reloaded);
			expect(serialize(live.deps.doc)).toBe(serialize(reloaded.deps.doc));
		});
	}
});
