// @vitest-environment jsdom
// A paste reads the plugins of the editor it lands in: a plugin's block type and its paste rewrite
// apply where the editor lists it, and nowhere else.
// Miss-analysis: no test pasted a plugin kind's syntax into an editor that left it out, and the
// mounted rows that did drove the dispatcher the range-edit core replaced.
import { afterEach, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import { installPlugins } from '#lib';
import { definePlugin, pasteRewrite } from '#lib/plugin.js';
import { definePlugin as defineSetupPlugin } from '#lib/schema/plugin-install.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { registerPasteSurface } from '#lib/tree-operations/paste-surfaces.js';
import { cellAt } from '../blocks/table/mount-table';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	StubDataTransfer,
	dispatchClipboardEvent,
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { pasteGesture } from '../range-laws/gestures';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { MEMO_KIND, memoPlugin as memo } from '../../../routes/test/plugins/memo/memo-plugin';
import { parrot as parrotBlock, parrotPlugin } from '#packages/parrot/src/index.js';
import { details } from '#packages/details/src/index.js';
import { normalizeReplacementForBody } from '#lib/tree-operations/paste/body-write.js';
import type { CstNode, PluginBlockKind } from '#lib/core/nodes.js';
import { type GrammarView } from '#lib/schema/block-openers.js';

const MEMO_LINE = '%% a memo\n';

/** The grammar an editor listing `plugins` parses through. */
const grammarListing = (plugins: PluginList): GrammarView =>
	listGrammar(plugins, ({ cause }) => {
		throw cause;
	}).grammar;

// The splice's own reparse: a `bodyWrite` container (details, whose body ends at `</details>`)
// escapes the pasted bytes and re-reads them, so it has to use the grammar the clipboard used.
describe('the bodyWrite escape reparse reads the instance grammar', () => {
	const pasted = (): CstNode[] => [
		{ kind: 'paragraph', leadingTrivia: '', raw: MEMO_LINE + '</details>\n' } as CstNode
	];
	const landedKinds = (grammar: GrammarView) =>
		normalizeReplacementForBody(
			{ kind: 'details/details' as PluginBlockKind, leadingTrivia: '', raw: '' } as CstNode,
			pasted(),
			'\n',
			grammar
		).replacement.map((n) => n.kind);

	it('the grammar of an editor listing the plugin creates its block', () => {
		expect(landedKinds(grammarListing([details, memo]))).toContain(MEMO_KIND);
	});

	it('the grammar of an editor without the plugin keeps it prose', () => {
		expect(landedKinds(grammarListing([details]))).not.toContain(MEMO_KIND);
	});
});

describe('a paste into a mounted editor reads that editor’s plugins', () => {
	const shouter = definePlugin({
		name: 'shouter',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			pasteRewrites: [
				pasteRewrite({
					name: 'upcase-headings',
					sample: '# title',
					into: ({ text }) => (text.startsWith('# ') ? text.toUpperCase() : null)
				})
			]
		})
	});
	/** What `gatekeeper`'s paste surface was asked, in order. */
	let asked: string[] = [];
	const gatekeeper = defineSetupPlugin({
		name: 'gatekeeper',
		setup: () =>
			registerPasteSurface({
				kind: 'paragraph',
				onClipPaste: async () => (asked.push('ahead'), false),
				pastedText: (text) => (asked.push('text'), text)
			})
	});
	beforeAll(installLayoutStubs);
	beforeEach(() => {
		installPlugins([gatekeeper]);
		installClipboardEvents();
		installSystemClipboard();
		asked = [];
	});
	afterEach(destroyMountedEditors);

	/** The empty document's one line, pasted into by the key route, in an editor listing `plugins`. */
	async function pasted(plugins: Parameters<typeof mountEditor>[0]['plugins'], text: string) {
		const editor = mountEditor<EditorTestSurface>({ source: '', plugins });
		await editor.settle();
		(editor.target.querySelector('[contenteditable="true"]') as HTMLElement).focus();
		await pasteGesture(editor, { 'text/plain': text }, 'key');
		return editor;
	}

	it.each([
		['lists it', [memo], true],
		['lists another plugin, not it', [shouter], false]
	] as const)('lands the plugin’s kind only where the editor %s', async (_, plugins, lands) => {
		const editor = await pasted([...plugins], MEMO_LINE);
		const kinds = editor.instance.__test
			.getDocument()
			.children.map((block) => block.kind as string);
		expect(kinds.includes(MEMO_KIND)).toBe(lands);
	});

	// Miss-analysis: the kind rows pasted a kind registered in a plugin's setup; a block type a
	// maker builds joins an editor's grammar another way, when the editor installs its plugins.
	it.each([
		['lists it', true],
		['lists another plugin, not it', false]
	] as const)('lands a block type a maker built only where the editor %s', async (_, lands) => {
		const editor = await pasted([lands ? parrotPlugin() : shouter], '%%parrot hi\n');
		const kinds = editor.instance.__test
			.getDocument()
			.children.map((block) => block.kind as string);
		expect(kinds.includes(parrotBlock.name)).toBe(lands);
	});

	it.each([
		['lists it', [shouter], '# TITLE'],
		['lists another plugin, not it', [memo], '# title']
	] as const)('runs the plugin’s transform only where the editor %s', async (_, plugins, head) => {
		const editor = await pasted([...plugins], '# title\n');
		expect(editor.source().startsWith(head)).toBe(true);
	});

	// Miss-analysis: the transform rows pasted at the top level, and blocks pasted out of a table
	// cell run the transforms from the cell's own answer, a second call site.
	it.each([
		['lists it', [shouter], '# TITLE'],
		['lists another plugin, not it', [memo], '# title']
	] as const)(
		'runs the transform on blocks pasted out of a cell only where the editor %s',
		async (_, plugins, head) => {
			const source = '| a |\n| - |\n| b |\n';
			const editor = mountEditor<EditorTestSurface>({ source, plugins: [...plugins] });
			await editor.settle();
			const cell = cellAt(editor, 1, 0);
			cell.focus();
			window.getSelection()!.collapse(cell.firstChild, 1);
			// The event alone: the key's own turn ends before a browser sends it.
			const clip = new StubDataTransfer({ 'text/plain': '# title\n\npara' });
			dispatchClipboardEvent(cell, 'paste', clip);
			await editor.settle();
			expect(editor.source()).toContain(`${head}\n`);
		}
	);

	// Miss-analysis: the row that asked a plugin's paste surface only where its plugin is listed
	// drove the dispatcher the range-edit core replaced, and no live row registered one.
	it.each([
		['lists it', [gatekeeper], ['ahead', 'text']],
		['lists another plugin, not it', [memo], []]
	] as const)(
		'asks a plugin’s paste surface only where the editor %s',
		async (_, plugins, said) => {
			await pasted([...plugins], 'word');
			expect(asked).toEqual(said);
		}
	);
});
