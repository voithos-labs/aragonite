import { test, expect } from '../../fixtures';
import type { PresentationMode } from '../../../presentation-mode';
import { PluginsPage, capturedErrors } from './helpers';
import { edgeKey } from '../../platform-keys';

/**
 * A shown source stays open while text typed at its widget's end still joins the widget, and
 * closes once a key lands past it. Requirements: e2e/requirements/plugins/widget-source-close.md.
 */

const MODES: PresentationMode[] = ['source', 'live'];

async function open(editor: PluginsPage, doc: string, mode: string) {
	await editor.gotoPlugins('tags');
	await editor.loadContent(doc);
	await editor.setPresentationMode(mode as PresentationMode);
}

/** The block's drawn widgets, whether a source shows, and the caret offset. */
async function look(editor: PluginsPage) {
	await editor.waitForRenderFlush();
	return editor.page.evaluate(() => ({
		widgets: document.querySelectorAll(`[data-block-path='[0]'] [data-inline-widget]`).length,
		shown: CSS.highlights.get('md-inline-reveal')?.size ?? 0,
		caret: (window as any).__test.getSelection()?.focus.offset ?? null
	}));
}

const SHOWN = (caret: number) => ({ widgets: 0, shown: 1, caret });
const DRAWN = (caret: number) => ({ widgets: 1, shown: 0, caret });

/** End, then ArrowLeft twice: the edge stop, then the tag's source with the caret at its end. */
async function enterFromItsEnd(editor: PluginsPage, end: number) {
	await editor.focusBlock(0, 0);
	await editor.page.keyboard.press(edgeKey('lineEnd'));
	await editor.page.keyboard.press('ArrowLeft');
	expect(await look(editor)).toEqual(DRAWN(end));
	await editor.page.keyboard.press('ArrowLeft');
	expect(await look(editor)).toEqual(SHOWN(end));
}

for (const mode of MODES) {
	test.describe(`(${mode}) a tag's source entered from its end`, () => {
		for (const [name, closer] of [
			['a space', ' '],
			['a full stop', '.']
		] as const) {
			test(`stays open while its name grows, and ${name} draws it`, async ({ page }) => {
				const editor = new PluginsPage(page);
				await open(editor, 'plain #hey\n', mode);
				await enterFromItsEnd(editor, 10);
				await editor.typeSlowly('x');
				expect(await look(editor)).toEqual(SHOWN(11));
				await editor.typeSlowly(closer);
				expect(await look(editor)).toEqual(DRAWN(12));
				expect(await editor.bridge.getSource()).toBe(`plain #heyx${closer}\n`);
				expect(await capturedErrors(page)).toEqual([]);
			});
		}

		test('a nested tag’s `/` keeps its source shown', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'plain #work\n', mode);
			await enterFromItsEnd(editor, 11);
			await editor.typeSlowly('/');
			expect(await look(editor)).toEqual(SHOWN(12));
			await editor.typeSlowly('ad');
			expect(await look(editor)).toEqual(SHOWN(14));
		});

		test('a caret put at its end leaves it drawn', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'plain #hey more\n', mode);
			await editor.bridge.setSelection({
				anchor: { path: [0], offset: 10 },
				focus: { path: [0], offset: 10 }
			});
			expect(await look(editor)).toEqual(DRAWN(10));
		});
	});
}
