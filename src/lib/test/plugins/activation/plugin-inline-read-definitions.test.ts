// @vitest-environment jsdom
// A plugin's inline read in a mounted editor resolves the document's link reference definitions.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { definePlugin, type Editor, type Piece } from '#lib/plugin.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { headless } from '#lib/testing.js';
import { toc } from '#packages/toc/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import {
	destroyMountedEditors,
	mountEditor,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';

let probed: Editor | undefined;
const probe = definePlugin({
	name: 'inline-read-probe',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ setup: (editor) => void (probed = editor) })
});

/** Whether the first block, read from the plugin's editor as it stands, holds a link. */
const linked = (): boolean => {
	const holds = (pieces: readonly Piece[]): boolean =>
		pieces.some((piece) => piece.kind === 'link' || holds(piece.children));
	return holds(probed!.doc.blocks[0].pieces);
};

// Short fixtures, so every block stays under the windowing watermark and mounts.
function mountWith(source: string): MountedEditor<EditorTestSurface> {
	return mountEditor<EditorTestSurface>({
		source,
		plugins: [toc, footnotes, probe],
		scrollMode: 'host'
	});
}

const shown = (mounted: MountedEditor, selector: string): string[] =>
	[...mounted.target.querySelectorAll(selector)].map((el) => el.textContent?.trim() ?? '');

/** Rewrites `from` to `to` through the editor's replace, one commit like any edit. */
async function replaceText(mounted: MountedEditor, from: string, to: string): Promise<void> {
	const search = mounted.instance.getSearch();
	search.open();
	search.setQuery(from);
	search.setReplacement(to);
	await mounted.settle();
	await search.replaceAll();
	await mounted.settle();
}

beforeEach(() => {
	headless();
	probed = undefined;
});

afterEach(async () => {
	await destroyMountedEditors();
});

// Miss-analysis: every plugin inline-read test built its reader from a grammar alone, so none
// read a document that holds a link reference definition.
describe('the plugin inline read resolves reference links as the editor draws them', () => {
	it('labels a toc entry by the heading’s link text', async () => {
		const mounted = mountWith('# See [docs][r]\n\n[[toc]]\n\n[r]: /x\n');
		await mounted.settle();
		expect(shown(mounted, '.toc-block-item')).toEqual(['See docs']);
	});

	it('skips a footnote label the editor draws as a reference link’s label', async () => {
		const mounted = mountWith('a [t][^x] b [^y]\n\n[ ^x]: /y\n');
		await mounted.settle();
		expect(shown(mounted, '.footnote-ref')).toEqual(['1']);
	});
});

// Miss-analysis: no test read through a plugin's reader after a commit changed the definitions,
// so a reader holding the definitions it was built with passed.
describe('a reader held across a commit reads the definitions current at the call', () => {
	it('resolves a reference once a commit adds its definition', async () => {
		const mounted = mountWith('# See [docs][r]\n\ntail\n');
		await mounted.settle();
		expect(linked()).toBe(false);

		await replaceText(mounted, 'tail', '[r]: /x');

		expect(linked()).toBe(true);
	});

	it('resolves a reference once a byte splice adds its definition', async () => {
		const mounted = mountWith('# See [docs][r]\n\ntail\n');
		await mounted.settle();
		expect(linked()).toBe(false);
		const op = { kind: 'replaceBlock', detail: { source: 'draft' } } as const;
		const after = '# See [docs][r]\n\n[r]: /x\n';

		await mounted.instance.__test.spliceSource(after, { at: after.length, holds: 'text' }, op);
		await mounted.settle();

		expect(linked()).toBe(true);
	});
});

// Miss-analysis: the definition-only rows ran one write route; Replace All refreshes the definitions
// after its commits were read, which no row did, so caches keyed on the version alone went stale.
describe('a drawing that reads other blocks redraws when only a definition changes', () => {
	const DRAWINGS = [
		['toc', '# See [docs][r]\n\n[[toc]]\n\n[q]: /x\n', '[q]', '[r]', '.toc-block-item'],
		['footnotes', 'a [t [^x]][q] b [^y]\n\n[p]: /z\n', '[p]', '[q]', '.footnote-ref'],
		[
			'footnotes in a table cell',
			'| a |\n| - |\n| [t [^x]][q] [^y] |\n\n[p]: /z\n',
			'[p]',
			'[q]',
			'.footnote-ref'
		]
	] as const;
	const ROUTES = {
		'Replace All': (m: MountedEditor, from: string, to: string) => replaceText(m, from, to),
		'a write through a draft': async (m: MountedEditor, from: string, to: string) => {
			const at = m.source().indexOf(from);
			await m.instance
				.edit()
				.replace({ from: at, to: at + from.length }, to)
				.commit();
			await m.settle();
		},
		'an undo of Replace All': async (m: MountedEditor, from: string, to: string) => {
			await replaceText(m, from, to);
			m.instance.run('history.undo');
			await m.settle();
		}
	};

	for (const [drawing, source, from, to, selector] of DRAWINGS) {
		for (const [route, write] of Object.entries(ROUTES)) {
			it(`${drawing} draws what a fresh mount draws after ${route}`, async () => {
				const mounted = mountWith(source);
				await mounted.settle();
				const before = shown(mounted, selector);
				await write(mounted, from, to);
				const after = shown(mounted, selector);
				const fresh = mountWith(mounted.source());
				await fresh.settle();
				expect(after).toEqual(shown(fresh, selector));
				if (route !== 'an undo of Replace All') expect(after).not.toEqual(before);
			});
		}
	}
});
