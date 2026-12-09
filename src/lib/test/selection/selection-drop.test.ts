// @vitest-environment jsdom
// A selection dragged and dropped through the editor's own listeners: one undo entry that selects
// the dragged range again, and none where the drop writes nothing.
// Miss-analysis: the drop's suites called its write path directly, so the undo step the listener
// opens and the drops it turns down before the core had no row.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { blockRewrite, builtin, definePlugin, pasteRewrite, type PluginList } from '#lib/plugin.js';
import { parse } from '#lib/core/parser.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { CstNode } from '#lib/core/nodes.js';
import type { UndoEntry } from '#lib/undo/types.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { mountCase, type Editor } from '#lib/test/range-laws/gestures.js';
import { newestEntrySelection } from '../harness/undo-entry';

// jsdom lays nothing out, so the point a release names is the one a row sets here.
const RELEASE = vi.hoisted(() => ({ at: null as { path: number[]; offset: number } | null }));
vi.mock('#lib/selection/nearest-block.js', async (original) => {
	const actual = await original<typeof import('#lib/selection/nearest-block.js')>();
	return {
		...actual,
		blockNearPoint: () => RELEASE.at && { endpointHere: () => RELEASE.at }
	};
});

beforeAll(() => {
	installLayoutStubs();
	// jsdom has no `contentEditable` property, which the listener finds a drag's surface by.
	Object.defineProperty(HTMLElement.prototype, 'contentEditable', {
		configurable: true,
		get(this: HTMLElement) {
			return this.getAttribute('contenteditable') ?? 'inherit';
		}
	});
	return () => void delete (HTMLElement.prototype as Partial<HTMLElement>).contentEditable;
});
afterEach(destroyMountedEditors);

type Span = { path: number[]; start: number; end: number };

/** Selects `from` as a mouse does, drags it and releases it at `to`, the copy key held for `copy`. */
async function drag(editor: Editor, from: Span, to: Span['path'], offset: number, copy = false) {
	const surface = surfaceAt(editor, from.path);
	selectRange(surface, from.start, from.end);
	await editor.settle();
	const fire = (type: string) =>
		surface.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ctrlKey: copy }));
	fire('dragstart');
	RELEASE.at = { path: to, offset };
	fire('drop');
	fire('dragend');
	await editor.settle();
}

function undoStack(editor: Editor): UndoEntry[] {
	return editor.instance.__test.getUndoStack().undo;
}

const SOURCE = 'alpha beta\n\ngamma\n';
const BETA: Span = { path: [0], start: 6, end: 10 };

describe('a dragged selection, dropped', () => {
	it('moves in one undo entry, which puts the bytes back and selects the range again', async () => {
		const editor = mountCase(SOURCE, 'source');
		await drag(editor, BETA, [1], 0);

		expect(editor.source()).toBe('alpha \n\nbetagamma\n');
		expect(undoStack(editor)).toHaveLength(1);
		expect(newestEntrySelection(editor)).toEqual({
			anchor: { path: [0], offset: 6 },
			focus: { path: [0], offset: 10 }
		});
		editor.instance.run('history.undo');
		await editor.settle();
		expect(editor.source()).toBe(SOURCE);
	});

	it.each([
		['at its own end', 10],
		['at its own start', 6],
		['inside the range', 8]
	])('writes nothing and adds no entry when a move is released %s', async (_, offset) => {
		const editor = mountCase(SOURCE, 'source');
		await drag(editor, BETA, [0], offset);

		expect(editor.source()).toBe(SOURCE);
		expect(undoStack(editor)).toHaveLength(0);
	});

	it.each([
		['moves', false, 'alpha  delta\n\nechobravo\ncharlie\n'],
		['copies', true, 'alpha bravo\ncharlie delta\n\nechobravo\ncharlie\n']
	])('%s a range holding a line break, in one entry', async (_, copy, written) => {
		const editor = mountCase('alpha bravo\ncharlie delta\n\necho\n', 'source');
		await drag(editor, { path: [0], start: 6, end: 19 }, [1], 4, copy);

		expect(editor.source()).toBe(written);
		expect(undoStack(editor)).toHaveLength(1);
	});

	// Miss-analysis: every row's landing wrote nothing of its own, so a drop whose landing sets off
	// a second write (the emptied heading's `# ` dropped) never showed the step that groups them.
	it('takes the write its landing sets off into the same entry', async () => {
		const source = '# Title\n\npara\n';
		const editor = mountCase(source, 'source');
		await drag(editor, { path: [0], start: 2, end: 7 }, [1], 4);

		expect(editor.source()).toBe('\nparaTitle\n');
		expect(undoStack(editor)).toHaveLength(1);
		editor.instance.run('history.undo');
		await editor.settle();
		expect(editor.source()).toBe(source);
	});

	// Miss-analysis: the browser rows read the op's name only, so the detail a host reads to tell
	// a drop from a paste, and the document and changes it carries, had no row.
	it.each([
		['move', false],
		['copy', true]
	] as const)('reports one paste edit event naming the %s', async (drop, copy) => {
		const editor = mountCase(SOURCE, 'source');
		const edits: unknown[] = [];
		let followed = SOURCE;
		editor.instance.on('edit', (e) => {
			edits.push([e.op, e.detail, e.doc.text]);
			followed = [...e.changes]
				.reverse()
				.reduce((out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to), followed);
		});
		await drag(editor, BETA, [1], 0, copy);

		expect(edits).toEqual([['paste', { count: 0, drop }, editor.source()]]);
		expect(followed).toBe(editor.source());
	});

	it('lands a copy released inside the range, in one entry', async () => {
		const editor = mountCase(SOURCE, 'source');
		await drag(editor, BETA, [0], 8, true);

		expect(editor.source()).toBe('alpha bebetata\n\ngamma\n');
		expect(undoStack(editor)).toHaveLength(1);
	});

	// Miss-analysis: every moved range kept text on its line, so none emptied a paragraph's last
	// line and left the blank line under it standing.
	it('leaves no blank line where it moved a paragraph’s whole last line', async () => {
		const editor = mountCase('a\nb\n\nnext\n', 'source');
		await drag(editor, { path: [0], start: 2, end: 3 }, [1], 4);

		expect(editor.source()).toBe('a\n\nnextb\n');
		expect(undoStack(editor)).toHaveLength(1);
	});
});

// Miss-analysis: GH #662; the drop's suites dropped into top-level blocks, never a task's slot.
describe('a drop at a task item’s text start', () => {
	const item = (doc: { children: readonly CstNode[] }) => doc.children[1].children![0];

	it.each([
		['copied', true],
		['moved', false]
	])('keeps the checkbox and the paragraph when `# ` is %s there', async (_, copy) => {
		const editor = mountCase('x# y\n\n- [ ] b\n', 'live');
		await drag(editor, { path: [0], start: 1, end: 3 }, [1, 0, 0], 0, copy);

		const written = editor.source();
		expect(written).toMatch(/- \[ \] # b\n$/);
		for (const doc of [editor.instance.__test.getDocument(), parse(written)]) {
			expect(item(doc).children!.map((c) => c.kind)).toEqual(['paragraph']);
			expect(item(doc).metadata).toMatchObject({ taskItem: true });
		}
	});
});

// Miss-analysis: the drop's suites never released on a `:::` row's marker, which the paste's place
// reader read as no text.
describe('a drop on a `:::` row’s name', () => {
	it.each(['source', 'live'] as const)('%s: lands at the title’s start', async (mode) => {
		const editor = mountCase(':::tip Title\nX in\n:::\n', mode);
		await drag(editor, { path: [0, 1], start: 0, end: 1 }, [0, 0], 4, true);

		expect(editor.source()).toBe(':::tip XTitle\nX in\n:::\n');
	});
});

// Miss-analysis: the drop's suites listed no paste rewrite, so none asked whether a drag inside the
// editor ran one.
describe('a drag inside the editor', () => {
	const shouter = definePlugin({
		name: 'shouter',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			pasteRewrites: [
				pasteRewrite({ name: 'shout', sample: 'x', into: (pasted) => pasted.text.toUpperCase() })
			],
			blockRewrites: [blockRewrite({ from: builtin.blocks.fencedCode, into: () => 'SHOUTED' })]
		})
	}) as unknown as PluginList[number];

	it('runs no paste rewrite, even where a copy lands as blocks', async () => {
		const editor = mountEditor<EditorTestSurface>({
			source: 'first\n\n```\ncode\n```\n\nlast\n',
			presentationMode: 'source',
			plugins: [shouter]
		});
		await editor.settle();
		await drag(editor, { path: [1], start: 0, end: 12 }, [2], 4, true);

		expect(editor.source()).toBe('first\n\n```\ncode\n```\n\nlast\n\n```\ncode\n```\n');
	});
});
