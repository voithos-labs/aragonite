// G1.329: a table interrupts a paragraph as a heading or a fence does, so every move and removal that
// leaves one under a paragraph line writes what it writes for those twins: no blank line.
// Miss-analysis: each route had its own table row, pinned to a blank line no twin wrote.
import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { documentBody } from '#lib/tree-operations/node-primitives.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { editRange } from '#lib/range-edit/edit-range.js';
import { reorderSettled } from '#lib/test/harness/settle-funnel.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import {
	makeReorderContainer,
	makeReorderHarness
} from '#lib/test/editor-actions/reorder-harness.js';
import { rangeOf, unmark } from '#lib/test/range-edit/named-rows.js';
import { checkHost } from '#lib/test/range-edit/test-host.js';

const TABLE = '| A | B |\n| --- | --- |\n| 1 | 2 |';
const TWINS = ['# T', '```\nx\n```'];

const quoted = (text: string) =>
	text
		.split('\n')
		.map((line) => (line ? `> ${line}` : '>'))
		.join('\n') + '\n';

/** Each gesture over a document holding `block` where the table goes, answering the bytes left. */
const GESTURES: [string, (block: string) => Promise<string> | string][] = [
	[
		'a heading moved up past a paragraph a blank line kept apart (tree operation)',
		(block) => {
			const doc = parse(`Intro\n\n# Heading\n${block}\n\ntail\n`);
			reorderSettled(documentBody(doc), 1, 0, createSharingState(), defaultGrammarView);
			return serialize(doc);
		}
	],
	[
		'a heading moved up past a paragraph a blank line kept apart (action, undone)',
		async (block) => {
			const before = `Intro\n\n# Heading\n${block}\n`;
			const h = makeReorderHarness(before);
			await h.reorder.nudgeReorderUnit([1], -1);
			const after = serialize(h.doc);
			expectParseConverged(h.doc);
			await h.undo();
			expect(serialize(h.doc)).toBe(before);
			return after;
		}
	],
	[
		'a heading moved up, flush on both sides',
		async (block) => {
			const h = makeReorderHarness(`a\n# h\n${block}\n`);
			await h.reorder.nudgeReorderUnit([1], -1);
			expectParseConverged(h.doc);
			return serialize(h.doc);
		}
	],
	[
		'the block dropped flush under a paragraph',
		async (block) => {
			const h = makeReorderHarness(`Intro\n# Heading\n\n${block}\n`);
			await h.reorder.moveReorderUnit([2], 1);
			expectParseConverged(h.doc);
			return serialize(h.doc);
		}
	],
	[
		'the block between deleted whole',
		async (block) => {
			const h = makeTopHarness(`a\n# h\n${block}\n`);
			await h.actions.deleteBlock(1, 'keyless');
			expectParseConverged(h.deps.doc);
			return serialize(h.deps.doc);
		}
	],
	[
		'a heading moved to the top of a quote',
		async (block) => {
			const h = makeReorderContainer(quoted(`Intro\n\n# H\n${block}`));
			await h.reorder.moveReorderUnit([0, 1], 0);
			h.assertStable();
			return serialize(h.doc);
		}
	],
	// Live mode reads the DOM, which this file's node realm lacks; `removal-join.test.ts` runs it.
	...(['backspace', 'delete', 'cut'] as const).map((key): [string, (block: string) => string] => [
		`a range over the heading between, ${key}`,
		(block) => {
			const marked = `a⟦\n# h⟧\n${block}\n`;
			return editRange(unmark(marked), rangeOf(marked), key, 'source', checkHost()).source;
		}
	])
];

/** `bytes` with the twin's lines swapped for the table's, each under the twin's line prefix. */
function asTable(bytes: string, twin: string): string {
	const twinLines = twin.split('\n');
	const lines = bytes.split('\n');
	const at = lines.findIndex((line) => line.endsWith(twinLines[0]));
	const prefix = lines[at].slice(0, lines[at].length - twinLines[0].length);
	const table = TABLE.split('\n').map((line) => prefix + line);
	return [...lines.slice(0, at), ...table, ...lines.slice(at + twinLines.length)].join('\n');
}

describe('a table under a paragraph lands as a heading or a fence does there', () => {
	it.each(GESTURES)('%s', async (_, gesture) => {
		const table = await gesture(TABLE);
		for (const twin of TWINS) expect(table).toBe(asTable(await gesture(twin), twin));
	});

	// Miss-analysis: every paragraph here could still open a table, so none showed one that can't.
	it('keeps the blank line under a paragraph whose delimiter row made no table', async () => {
		const h = makeTopHarness(`a | b | c\n| - | - |\n# h\n${TABLE}\n`);
		await h.actions.deleteBlock(1, 'keyless');
		expectParseConverged(h.deps.doc);
		expect(serialize(h.deps.doc)).toBe(`a | b | c\n| - | - |\n\n${TABLE}\n`);
	});
});
