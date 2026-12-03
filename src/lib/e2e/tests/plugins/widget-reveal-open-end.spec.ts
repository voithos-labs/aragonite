import { test, expect } from '../../fixtures';
import type { PresentationMode } from '../../../presentation-mode';
import { PluginsPage, capturedErrors } from './helpers';
import { edgeKey } from '../../platform-keys';

/**
 * A caret at the end of a tag, which typing there extends, shows the tag's source on every route
 * the editor places a caret by; a closed widget stays drawn there. Requirements:
 * e2e/requirements/plugins/widget-reveal-open-end.md.
 */

const MODES: PresentationMode[] = ['source', 'live'];

async function open(editor: PluginsPage, seed: string | undefined, doc: string, mode: string) {
	await editor.gotoPlugins(seed);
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

const place = (editor: PluginsPage, offset: number) =>
	editor.bridge.setSelection({ anchor: { path: [0], offset }, focus: { path: [0], offset } });

for (const mode of MODES) {
	test.describe(`(${mode}) typing a tag`, () => {
		test('shows its source while the name is typed, and a space draws it', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain\n', mode);
			await editor.focusBlock(0, 5);
			await editor.typeSlowly(' #h');
			expect(await look(editor)).toEqual(SHOWN(8));
			await editor.typeSlowly('ey');
			expect(await look(editor)).toEqual(SHOWN(10));
			await editor.typeSlowly(' ');
			expect(await look(editor)).toEqual(DRAWN(11));
			expect(await editor.bridge.getSource()).toBe('plain #hey \n');
			expect(await capturedErrors(page)).toEqual([]);
		});

		for (const [name, doc, at, typed, end] of [
			['a full stop', 'plain\n', 5, ' #hey.', 11],
			['a space mid-line', 'a  b\n', 2, '#hey ', 7]
		] as const) {
			test(`${name} after the name draws it`, async ({ page }) => {
				const editor = new PluginsPage(page);
				await open(editor, 'tags', doc, mode);
				await editor.focusBlock(0, at);
				await editor.typeSlowly(typed);
				expect(await look(editor)).toEqual(DRAWN(end));
			});
		}

		test('a nested tag’s `/` keeps its source shown', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain\n', mode);
			await editor.focusBlock(0, 5);
			await editor.typeSlowly(' #work/');
			expect(await look(editor)).toEqual(SHOWN(12));
			await editor.typeSlowly('ad');
			expect(await look(editor)).toEqual(SHOWN(14));
		});
	});

	test.describe(`(${mode}) a caret the editor puts at a tag’s end`, () => {
		test('by setSelection and navigateTo', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain #hey more\n', mode);
			await place(editor, 10);
			expect(await look(editor)).toEqual(SHOWN(10));
			await place(editor, 15);
			expect(await look(editor)).toEqual(DRAWN(15));
			await page.evaluate(() => (window as any).__test.rects.navigateTo([0], 10));
			expect(await look(editor)).toEqual(SHOWN(10));
		});

		test('by a paste ending on it', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain \n', mode);
			await editor.focusBlock(0, 6);
			await editor.seedClipboard('#hey');
			await editor.paste();
			await editor.bridge.waitForSourceEquals('plain #hey\n');
			expect(await look(editor)).toEqual(SHOWN(10));
		});

		test('by a pick from the # menu', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags-menu', 'Filed under #project today\n\nType here\n', mode);
			await editor.focusBlock(1, 9);
			await editor.typeSlowly(' #pr');
			await expect(page.locator('[data-inline-menu]')).toHaveCount(1);
			await page.keyboard.press('Enter');
			await editor.bridge.waitForSourceEquals('Filed under #project today\n\nType here #project\n');
			await editor.waitForRenderFlush();
			expect(
				await page.evaluate(() => ({
					widgets: document.querySelectorAll(`[data-block-path='[1]'] [data-inline-widget]`).length,
					caret: (window as any).__test.getSelection()?.focus
				}))
			).toEqual({ widgets: 0, caret: { path: [1], offset: 18 } });
		});

		test('by Backspace, undo and redo', async ({ page }) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain #hey\n', mode);
			await editor.focusBlock(0, 10);
			await page.keyboard.press(edgeKey('lineEnd'));
			await editor.typeSlowly(' x');
			expect(await look(editor)).toEqual(DRAWN(12));
			await page.keyboard.press('Backspace');
			await page.keyboard.press('Backspace');
			expect(await look(editor)).toEqual(SHOWN(10));
			await page.keyboard.press(edgeKey('lineEnd'));
			await editor.endTypingBatch();
			await editor.typeSlowly(' y');
			await editor.endTypingBatch();
			await editor.undo();
			expect(await editor.bridge.getSource()).toBe('plain #hey\n');
			expect(await look(editor)).toEqual(SHOWN(10));
			await editor.redo();
			await editor.undo();
			expect(await look(editor)).toEqual(SHOWN(10));
		});
	});

	test.describe(`(${mode}) controls that stay drawn`, () => {
		for (const [name, seed, doc, end] of [
			['a footnote reference', 'footnotes', 'Ref [^a] here.\n\n[^a]: Body.\n', 8],
			['a wikilink', 'wikilinks', 'See [[Meeting notes]] today\n', 21],
			['a text directive', undefined, 'see :abbr[HTML] here\n', 15],
			['inline math', undefined, 'see $x$ here\n', 7]
		] as const) {
			test(`${name}, a caret put at its end`, async ({ page }) => {
				const editor = new PluginsPage(page);
				await open(editor, seed, doc, mode);
				await place(editor, end);
				expect(await look(editor)).toEqual(DRAWN(end));
			});
		}

		test('a tag, End and ArrowLeft from past it: the edge keeps its two stops', async ({
			page
		}) => {
			const editor = new PluginsPage(page);
			await open(editor, 'tags', 'plain #hey\n', mode);
			await editor.focusBlock(0, 0);
			await page.keyboard.press(edgeKey('lineEnd'));
			expect(await look(editor)).toEqual(DRAWN(10));
			await editor.loadContent('plain #hey more\n');
			await editor.focusBlock(0, 11);
			await page.keyboard.press('ArrowLeft');
			expect(await look(editor)).toEqual(DRAWN(10));
			await page.keyboard.press('ArrowLeft');
			expect(await look(editor)).toEqual(SHOWN(10));
		});
	});
}
