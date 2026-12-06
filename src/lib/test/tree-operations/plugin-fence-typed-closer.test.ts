// A body line typed into a ```math source that reads as its closer grows the fence, as it does in
// a code block, rather than splitting the block in two.
// Miss-analysis: the fence rule's tests wrote from outside the block, never by typing (GH #593).
import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib';
import { __resetSchemaRegistriesForTests } from '#lib/schema/registry-reset.js';
import { makeContainerHarness, makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { latex } from '#packages/latex/src/index.js';
import { MATH_BLOCK } from '#lib/test/harness/latex-grammar.js';

beforeEach(() => {
	useFixturePlugins([latex]);
});

describe('typing a closer-shaped line into a math fence', () => {
	it('grows both fence runs and keeps one block', async () => {
		const h = makeTopHarness('```math\nx\n```\n\npara\n');
		expect(h.deps.doc.children[0].kind).toBe(MATH_BLOCK);

		await h.actions.updateBlockContent(
			0,
			'```math\nx\n```\ny\n```\n',
			'authored',
			'join-typing',
			10,
			14
		);

		expect(h.deps.doc.children.map((c) => c.kind)).toEqual([MATH_BLOCK, 'paragraph']);
		expect(serialize(h.deps.doc)).toBe('````math\nx\n```\ny\n````\n\npara\n');
	});

	// The quote's keystroke takes the write path a container shares with the top level.
	it('does the same inside a quote', async () => {
		const h = makeContainerHarness('> ```math\n> x\n> ```\n>\n> para\n', [0]);
		expect(h.getNode().children![0].kind).toBe(MATH_BLOCK);

		await h.bundle.blockEdit.updateBlockContent(
			0,
			'```math\nx\n```\ny\n```\n',
			'authored',
			'join-typing',
			10,
			14
		);

		expect(h.getNode().children!.map((c) => c.kind)).toEqual([MATH_BLOCK, 'paragraph']);
		expect(serialize(h.deps.doc)).toBe('> ````math\n> x\n> ```\n> y\n> ````\n>\n> para\n');
	});
});

// A `$$` block is closed by parse, so its rule puts back a closer the source edit dropped.
describe('a $$ source committed without its closer', () => {
	it('gets the closer back', async () => {
		__resetSchemaRegistriesForTests();
		useFixturePlugins([latex]);
		const h = makeTopHarness('$$\nx\n$$\n');
		expect(h.deps.doc.children[0].kind).toBe(MATH_BLOCK);

		await h.actions.updateBlockContent(0, '$$\nx\n', 'authored', 'join-typing', 5, 5);

		expect(serialize(h.deps.doc)).toBe('$$\nx\n$$\n');
		expect(h.deps.doc.children[0].kind).toBe(MATH_BLOCK);
	});
});
