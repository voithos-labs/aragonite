// `createNestedBlockEdit`'s own contribution over the shared block-edit core is entirely
// boundary logic: which calls stay inside the container and which hand up to the parent.
// An edge merge that stayed interior silently does nothing; an interior merge that went to
// the parent deletes the wrong block. Each case tests one edge plus its interior counterpart.
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { setPluginMetadata, type CstNode } from '#lib/core/nodes.js';
import { createNestedBlockEdit } from '#lib/editor-actions/nested/nested-block-edit.js';
import type { NestedActionsDeps } from '#lib/editor-actions/nested/nested-actions.js';
import {
	makeBlockListState,
	makeCaretMemory,
	makeStubBlockEdit,
	makeStubContainerEdit,
	makeStubFocus
} from '#lib/test/harness/editor-actions.js';
import { fixtureReading } from '../../harness/fixture-grammar';
import { testChromeContainer } from '#lib/test/harness/test-kinds.js';
import { createDocumentStamps } from '#lib/editor-actions/commit/document-stamp.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';
import { DETAILS } from '#lib/test/harness/details-grammar.js';
import { parseFixture } from '#lib/test/harness/fixture-grammar.js';

let titled: ReturnType<typeof testChromeContainer>;
beforeEach(() => {
	useFixturePlugins([details]);
	titled = testChromeContainer('nested-edit-titled');
});

const CONTAINER_INDEX = 3;

function paragraph(raw: string): CstNode {
	return { kind: 'paragraph', leadingTrivia: '', raw } as CstNode;
}

function env(node: CstNode) {
	const parent = {
		blockEdit: makeStubBlockEdit(),
		focus: makeStubFocus(),
		containerEdit: makeStubContainerEdit()
	};
	const state = makeBlockListState(() => node);
	const deps: NestedActionsDeps = {
		index: CONTAINER_INDEX,
		node,
		path: [CONTAINER_INDEX],
		caretMemory: makeCaretMemory(),
		reading: fixtureReading(),
		stamps: createDocumentStamps(),
		parent
	};
	return { blockEdit: createNestedBlockEdit(state, deps), parent, node };
}

function container(kind: string, childCount: number): CstNode {
	return {
		kind,
		leadingTrivia: '',
		raw: '',
		children: Array.from({ length: childCount }, (_, i) => paragraph(`p${i}\n`))
	} as CstNode;
}

function collapsedDetails(childCount: number): CstNode {
	const node = container(DETAILS, childCount);
	setPluginMetadata(node, { open: false });
	return node;
}

describe('nested block edit: upward boundaries', () => {
	it('delegates a first-child merge upward for a container declaring no unwrapRole', async () => {
		const { blockEdit, parent } = env(container('listItem', 2));

		await blockEdit.mergeWithPrevious(0);

		expect(parent.blockEdit.mergeWithPrevious).toHaveBeenCalledWith(CONTAINER_INDEX);
	});

	it('keeps an interior merge inside the container', async () => {
		const { blockEdit, parent, node } = env(container('listItem', 2));

		await blockEdit.mergeWithPrevious(1);

		expect(parent.blockEdit.mergeWithPrevious).not.toHaveBeenCalled();
		expect(node.children).toHaveLength(2);
	});

	it('delegates a last-child forward-merge upward', async () => {
		const { blockEdit, parent } = env(container('listItem', 3));

		await blockEdit.mergeWithNext(2);

		expect(parent.blockEdit.mergeWithNext).toHaveBeenCalledWith(CONTAINER_INDEX);
	});

	it('delegates a delete upward only when it would empty the container', async () => {
		const sole = env(container('listItem', 1));
		await sole.blockEdit.deleteBlock(0, 'keyless');
		expect(sole.parent.blockEdit.deleteBlock).toHaveBeenCalledWith(CONTAINER_INDEX, 'keyless');

		const pair = env(container('listItem', 2));
		await pair.blockEdit.deleteBlock(0, 'keyless');
		expect(pair.parent.blockEdit.deleteBlock).not.toHaveBeenCalled();
	});
});

describe('nested block edit: a title row', () => {
	// Miss-analysis: every title-row container in the suites declared an unwrapRole, so one with
	// none, whose title-row Backspace went to the parent, was never pressed.
	it('keeps Backspace at the title row inside a container that declares no unwrapRole', async () => {
		const node = container(titled.container, 1);
		node.children!.unshift({ kind: titled.chrome, leadingTrivia: '', raw: 'Title\n' } as CstNode);
		const { blockEdit, parent } = env(node);
		const before = structuredClone(node);

		await blockEdit.mergeWithPrevious(0);

		expect(parent.blockEdit.mergeWithPrevious).not.toHaveBeenCalled();
		expect(parent.containerEdit.commitContainer).not.toHaveBeenCalled();
		expect(node).toEqual(before);
	});
});

describe('nested block edit: collapsed forward-merge', () => {
	// The title row is the last visible child while collapsed. `append: false` is required:
	// without it, exiting past the final block appends a trailing paragraph.
	it('moves focus past the container instead of merging into the hidden body', async () => {
		const { blockEdit, parent, node } = env(collapsedDetails(3));

		await blockEdit.mergeWithNext(0);

		expect(parent.focus.moveFocus).toHaveBeenCalledWith(CONTAINER_INDEX + 1, 'start', {
			append: false
		});
		expect(node.children).toHaveLength(3);
	});

	it('merges interior children normally once the container is open', async () => {
		const node = container(DETAILS, 3);
		setPluginMetadata(node, { open: true });
		const { blockEdit, parent } = env(node);

		await blockEdit.mergeWithNext(0);

		expect(parent.focus.moveFocus).not.toHaveBeenCalled();
	});
});

describe('nested block edit: childless guards', () => {
	// A childless container returns without calling the parent, so it never asks its parent to
	// act for it.
	it('return without delegating upward when the container has no children', async () => {
		const { blockEdit, parent } = env({ kind: 'listItem', leadingTrivia: '', raw: '' } as CstNode);

		await blockEdit.splitBlock(0, 0);
		await blockEdit.mergeWithPrevious(0);
		await blockEdit.mergeWithNext(0);
		await blockEdit.deleteBlock(0, 'keyless');
		await blockEdit.updateBlockContent(0, 'text\n', 'authored', 'join-typing', 0);

		expect(vi.mocked(parent.blockEdit.mergeWithPrevious)).not.toHaveBeenCalled();
		expect(vi.mocked(parent.blockEdit.mergeWithNext)).not.toHaveBeenCalled();
		expect(vi.mocked(parent.blockEdit.deleteBlock)).not.toHaveBeenCalled();
		expect(vi.mocked(parent.containerEdit.commitContainer)).not.toHaveBeenCalled();
	});
});

// The suite's rows read the plugins it lists; a list lost on the way would leave them green.
it('reads with the plugins it lists', () => {
	expect(
		parseFixture('<details>\n<summary>S</summary>\n\nx\n\n</details>\n').children[0].kind
	).toBe('details/details');
});
