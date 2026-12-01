// @vitest-environment jsdom
// Whether replacing the whole `source` reaches the decoration code can only be asked of the
// mounted component: from there a swap and an edit are the same `getDoc()` read.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import {
	installLayoutStubs,
	mountEditor,
	destroyMountedEditors
} from '#lib/test/harness/mount-editor.svelte.js';
import { definePlugin } from '#lib/plugin.js';
import type { DecorationEngine } from '#lib/decorations/decoration-state.svelte.js';
import { settleEditor } from '#lib/test/harness/settle.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import type { DocumentView } from '#lib/core/node-views.js';

interface SwapSeam {
	getDecorationEngine(): DecorationEngine;
	getDocument(): DocumentView;
	getContentVersion(): number;
}

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const mountSource = (source: string) => mountEditor<SwapSeam>({ source });

/** Marks each block's first byte, and keeps the text of each block it was asked about. */
function firstBytes(asked: string[]) {
	return definePlugin({
		name: 'first-byte',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			paint: (block) => (
				asked.push(block.text),
				[{ type: 'mark', from: block.from, to: block.from + 1, class: 'x' }]
			)
		})
	});
}

describe("a `source` prop swap repaints a plugin's paint", () => {
	// The paint, not the call count: a block held under its path could keep a stale mark.
	it('asks for the new blocks, leaving nothing at a path the new document lacks', async () => {
		const asked: string[] = [];
		const { instance: editor, props } = mountEditor<SwapSeam>({
			source: 'one\n\ntwo\n\nthree\n',
			plugins: [firstBytes(asked)]
		});
		await settleEditor();
		const marksAt = (path: number[]) => {
			const node = blockNodeAt(editor.__test.getDocument(), path);
			return node ? editor.__test.getDecorationEngine().paintOf(node, path).marks : [];
		};
		expect(marksAt([2])).toHaveLength(1);

		asked.length = 0;
		props.source = 'only\n';
		await settleEditor();

		expect(asked).toEqual(['only\n']);
		expect(marksAt([0])).toHaveLength(1);
		expect(marksAt([2])).toHaveLength(0);
	});
});

// The swap is the one byte writer in the component rather than the action bundles (G4.52); the
// others are tested without a DOM in `editor-actions/commit/content-version-doors`.
describe('a `source` prop swap moves the content version', () => {
	it('announces the replaced document, and nothing when the prop is rewritten unchanged', async () => {
		const { instance: editor, props } = mountSource('one\n\ntwo\n');
		const before = editor.__test.getContentVersion();

		props.source = 'only\n';
		await settleEditor();
		const afterSwap = editor.__test.getContentVersion();
		expect(afterSwap).not.toBe(before);

		// Writing the text the editor already holds replaces no bytes.
		props.source = 'only\n';
		await settleEditor();
		expect(editor.__test.getContentVersion()).toBe(afterSwap);
	});
});

describe('an open find bar rescans against the swapped-in document', () => {
	it('clears a stale match count and its overlay decorations when the new document has none', async () => {
		const { instance: editor, props } = mountSource('alpha one\n\nalpha two\n\nalpha three\n');
		const search = editor.getSearch();
		search.open();
		search.setQuery('alpha');
		expect(search.matches).toHaveLength(3);

		props.source = 'nothing matches now\n';
		await settleEditor();

		expect(search.matches).toHaveLength(0);
		expect(search.matchesForPath([0])).toHaveLength(0);
	});

	it('rescans onto the new document’s matches when it has some', async () => {
		const { instance: editor, props } = mountSource('alpha one\n\nbeta two\n');
		const search = editor.getSearch();
		search.open();
		search.setQuery('alpha');
		expect(search.matches.map((m) => m.path)).toEqual([[0]]);

		props.source = 'beta only\n\nalpha here\n\nalpha again\n';
		await settleEditor();

		expect(search.matches.map((m) => m.path)).toEqual([[1], [2]]);
	});
});
