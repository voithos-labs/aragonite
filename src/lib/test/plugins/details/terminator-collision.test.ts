import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib';
import { htmlBlockTagLineMatcher } from '#lib/core/parsers/html-block.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { createContainerEditActions } from '#lib/editor-actions/container-edit.js';
import { createStandardNestedActions } from '#lib/editor-actions/nested/nested-actions.js';
import { createBlockListState } from '#lib/block-lists/block-list-state.svelte.js';
import {
	makeEditorActionsDeps,
	makeNestedActionsDeps,
	makeStubBlockEdit,
	makeStubFocus
} from '#lib/test/harness/editor-actions.js';
import { checkOpaqueStaleRaw } from '#lib/invariants/node-shape.js';
import { getBlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import { fixtureGrammar } from '#lib/test/harness/fixture-grammar.js';
import { admittedCaret } from '#lib/test/harness/editor-actions.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';
import { DETAILS } from '#lib/test/support/details-grammar.js';

/**
 * `</details>` is a fixed terminator with no fence length to grow, so the fix happens on the
 * commit path: `bodyWrite` rewrites the offending line's `<` to `&lt;` before the write lands,
 * ahead of the child's reparse, so the child's kind follows the escaped bytes. Both halves are
 * pinned: the escape fires where the grammar is at stake and declines everywhere else. The
 * structural paths live in terminator-collision-structural.test.ts.
 */
beforeEach(() => {
	useFixturePlugins([details]);
});

const OPEN_DETAILS = '<details>\n<summary>T</summary>\n\nbody\n\n</details>\n';

/** What a body write runs under: the details block it lands in. */
const bodyCtx = () =>
	({ node: parse(OPEN_DETAILS).children[0], mode: 'literal', lineEnding: '\n' }) as const;

function mountDetails(source: string) {
	const harness = makeEditorActionsDeps(parse(source).children);
	const controller = createUndoController(harness.deps);
	const bundle = createStandardNestedActions(
		createBlockListState(() => harness.deps.doc.children[0]),
		makeNestedActionsDeps({
			index: 0,
			getNode: () => harness.deps.doc.children[0],
			path: [0],
			parent: {
				blockEdit: makeStubBlockEdit(),
				focus: makeStubFocus(),
				containerEdit: createContainerEditActions(harness.deps, controller)
			}
		})
	);
	return { ...harness, bundle };
}

describe('details terminator collision through the real commit path', () => {
	it('escapes a body child that becomes the close tag, leaving the container intact', async () => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(1, '</details>\n', 'authored', 'join-typing', 0);

		const details = h.deps.doc.children[0];
		expect(details.children?.[1].raw).toBe('&lt;/details>\n');
		// Ahead of the child's reparse: the kind follows the escaped bytes, so the child
		// stays prose instead of becoming the htmlBlock the raw tag would have parsed to.
		expect(details.children?.map((c) => c.kind)).toEqual(['details/details.title', 'paragraph']);
	});

	it('converges with a fresh parse of its own bytes after the escape', async () => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(1, '</details>\n', 'authored', 'join-typing', 0);

		expect(parse(serialize(h.deps.doc)).children.map((c) => c.kind)).toEqual(['details/details']);
		expect(checkOpaqueStaleRaw(h.deps.doc.children[0], fixtureGrammar)).toBeNull();
	});

	// The open tag is the same collision from the other side: unescaped it inflates the opener's
	// depth count, so the scan finds no close and the details kind vanishes on reload.
	it('escapes a body child that becomes the open tag', async () => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(1, '<details>\n', 'authored', 'join-typing', 0);

		expect(h.deps.doc.children[0].children?.[1].raw).toBe('&lt;details>\n');
		expect(checkOpaqueStaleRaw(h.deps.doc.children[0], fixtureGrammar)).toBeNull();
	});

	// The byte round trip is not the property at risk here: a failure in this row points
	// at the escape, not the serializer.
	it('keeps the byte round-trip intact throughout', async () => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(1, '</details>\n', 'authored', 'join-typing', 0);

		const bytes = serialize(h.deps.doc);
		expect(serialize(parse(bytes))).toBe(bytes);
	});

	// A fenced body line reproducing the tag is content the container's scan already skips, and
	// entities do not decode inside a fence, so escaping it would corrupt the code's text.
	it('declines to escape a close tag inside a fenced code body', async () => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(
			1,
			'```\n</details>\n```\n',
			'authored',
			'join-typing',
			0
		);

		expect(h.deps.doc.children[0].children?.[1].raw).toBe('```\n</details>\n```\n');
		expect(checkOpaqueStaleRaw(h.deps.doc.children[0], fixtureGrammar)).toBeNull();
	});

	// Raw-HTML passthrough closes the element more loosely than the container's recognizer:
	// each of these reloads intact here yet closes it on GitHub, so the escape follows the spec.
	const passthroughVariants = [
		[' </details>', ' &lt;/details>'],
		['   </details>', '   &lt;/details>'],
		['</DETAILS>', '&lt;/DETAILS>'],
		['<details >', '&lt;details >'],
		// Not forward-typeable (the `>` escapes first) but reachable by paste or edit.
		['</details> ', '&lt;/details> ']
	] as const;

	it.each(passthroughVariants)('escapes the passthrough variant %j', async (typed, escaped) => {
		const h = mountDetails(OPEN_DETAILS);
		await h.bundle.blockEdit.updateBlockContent(1, `${typed}\n`, 'authored', 'join-typing', 0);

		expect(h.deps.doc.children[0].children?.[1].raw).toBe(`${escaped}\n`);
		expect(checkOpaqueStaleRaw(h.deps.doc.children[0], fixtureGrammar)).toBeNull();
		expect(parse(serialize(h.deps.doc)).children.map((c) => c.kind)).toEqual(['details/details']);
	});

	// A balanced nested pair is legal markup the container's depth scan already
	// handles; escaping it would rewrite the user's HTML. Hence a scan, not a match.
	it('declines to escape a balanced nested pair inside an html child', async () => {
		const h = mountDetails(OPEN_DETAILS);
		const nested = '<div>\n<details>\n<summary>x</summary>\n</details>\n</div>\n';
		await h.bundle.blockEdit.updateBlockContent(1, nested, 'authored', 'join-typing', 0);

		expect(h.deps.doc.children[0].children?.[1].raw).toBe(nested);
	});
});

describe('details terminator escape caret image', () => {
	it('maps the caret past the inserted entity so the re-render puts the caret it correctly', async () => {
		const h = mountDetails(OPEN_DETAILS);

		// Caret after the typed `>` (offset 10) lands after the escaped `>` (13):
		// the `<` ahead of it grew to `&lt;`.
		const write = h.bundle.blockEdit.updateBlockContent(
			1,
			'</details>\n',
			'authored',
			'join-typing',
			0,
			10
		);
		await write;
		expect(admittedCaret(write)).toBe(13);
	});

	it('leaves a caret in an untouched line where it was', async () => {
		const h = mountDetails(OPEN_DETAILS);

		const write = h.bundle.blockEdit.updateBlockContent(
			1,
			'plain body\n',
			'authored',
			'join-typing',
			0,
			5
		);
		await write;
		expect(admittedCaret(write)).toBe(5);
	});

	it('is a no-op over already-escaped bytes, so a re-commit cannot double-escape', async () => {
		const h = mountDetails(OPEN_DETAILS);

		const write = h.bundle.blockEdit.updateBlockContent(
			1,
			'&lt;/details>\n',
			'authored',
			'join-typing',
			0,
			13
		);
		await write;
		expect(admittedCaret(write)).toBe(13);
	});

	// The contract names `normalize` as the idempotent member; assert it directly
	// rather than through its caret image, which shares the same scan.
	it('normalize is idempotent over every shape the escape touches', () => {
		const normalize = getBlockKindDescriptor(DETAILS).bodyWrite!.normalize;
		const inputs = [
			'</details>\n',
			'<details>\n',
			' </details>\r\n',
			'</DETAILS>',
			'</details>\n<details>\n',
			'```\n</details>\n```\n',
			'<div>\n<details>\n</details>\n</div>\n'
		];

		for (const input of inputs) {
			const once = normalize(input, bodyCtx());
			expect(normalize(once, bodyCtx())).toBe(once);
		}
	});

	// Checked at every offset, not a hand-picked one: a per-line predicate with
	// multi-byte insertions is exactly where an off-by-one hides.
	it('mapOffset is the exact image of normalize at every offset', () => {
		const bodyWrite = getBlockKindDescriptor(DETAILS).bodyWrite!;
		const inputs = ['</details>\n', ' </details>\nx\n', '</details>\n<details>\n', 'plain\n'];

		for (const raw of inputs) {
			for (let offset = 0; offset <= raw.length; offset++) {
				const ctx = bodyCtx();
				const mapped = bodyWrite
					.normalize(raw, ctx)
					.slice(0, bodyWrite.mapOffset(raw, offset, ctx));
				expect(mapped.replaceAll('&lt;', '<')).toBe(raw.slice(0, offset));
			}
		}
	});

	// The editor pairs only the written tags and a browser every spelling, so a body write escapes a
	// tag line either reading leaves unpaired and keeps the rest.
	it.each([
		['a pair only a browser reads', '<details class="x">\nin\n</DETAILS>\n', null],
		['a written opener closed in another spelling', '<details>\n</DETAILS>\n', 'both'],
		['another spelling closed by the written closer', '<details class="x">\n</details>\n', 'both']
	])('normalize, %s', (_name, raw, escaped) => {
		const normalize = getBlockKindDescriptor(DETAILS).bodyWrite!.normalize;
		const both = raw.replaceAll('\n<', '\n&lt;').replace(/^</, '&lt;');
		expect(normalize(raw, bodyCtx())).toBe(escaped ? both : raw);
	});

	// details spells the HTML block's tag-line pattern itself, since `fencedLines` takes a pattern
	// and the published matcher is a predicate: the two must read the same lines.
	it('escapes a lone tag line exactly where the HTML block reads a details tag', () => {
		const normalize = getBlockKindDescriptor(DETAILS).bodyWrite!.normalize;
		const isTag = htmlBlockTagLineMatcher('details');
		const ends = ['', '>', ' ', '\t', '\v', '\f', '/', '/>', ' open>', 'x>', '-x>', ' >'];
		for (const indent of ['', ' ', '   ', '    '])
			for (const name of ['details', 'DETAILS', 'Details'])
				for (const slash of ['', '/'])
					for (const end of ends) {
						const line = `${indent}<${slash}${name}${end}`;
						const escaped = normalize(`${line}\n`, bodyCtx()) !== `${line}\n`;
						expect([line, escaped]).toEqual([line, isTag(line) !== null]);
					}
	});

	// `</details` with no `>` is already a type-6 line that swallows what follows in a browser;
	// escaping from that keystroke on also keeps the kind from passing through htmlBlock.
	it('escapes from the first keystroke the spec would pass through, never oscillating', async () => {
		const h = mountDetails(OPEN_DETAILS);
		const typed = '</details>';
		const kinds: string[] = [];

		for (let i = 1; i <= typed.length; i++) {
			await h.bundle.blockEdit.updateBlockContent(
				1,
				`${typed.slice(0, i)}\n`,
				'authored',
				'join-typing',
				i - 1,
				i
			);
			kinds.push(h.deps.doc.children[0].children?.[1].kind ?? '?');
		}

		expect(new Set(kinds)).toEqual(new Set(['paragraph']));
		expect(h.deps.doc.children[0].children?.[1].raw).toBe('&lt;/details>\n');
		expect(checkOpaqueStaleRaw(h.deps.doc.children[0], fixtureGrammar)).toBeNull();
	});

	// The structural path: a commit whose kind genuinely changes still escapes. Caret
	// mapping is pinned in the details e2e; this harness mounts no component refs.
	it('escapes on a kind-changing commit, the structural entry point', async () => {
		const h = mountDetails('<details>\n<summary>T</summary>\n\n```\nx\n```\n\n</details>\n');
		expect(h.deps.doc.children[0].children?.[1].kind).toBe('fencedCode');

		await h.bundle.blockEdit.updateBlockContent(
			1,
			'</details>\n',
			'authored',
			'join-typing',
			0,
			10
		);

		expect(h.deps.doc.children[0].children?.[1].raw).toBe('&lt;/details>\n');
		expect(h.deps.doc.children[0].children?.[1].kind).toBe('paragraph');
	});
});
