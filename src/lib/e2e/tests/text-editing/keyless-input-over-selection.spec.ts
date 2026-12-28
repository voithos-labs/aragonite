import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { insertText, keylessEdit, type KeylessEdit } from '../../insert-text';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';
import { EDITING_MODES as MODES } from '../../mode-switch';

/**
 * Input that arrives with no key while the editor holds a selection goes to the selection, as the
 * key would (`requirements/text-editing/keyless-input-over-selection.md`).
 */

type Mode = (typeof MODES)[number];

const IMAGE = '![x](/test-fixtures/sample.png)';
const HELD_PICTURE = `lead ${IMAGE} tail\n`;
const TWO_BLOCKS = 'first para\n\nsecond para\n\nthird\n';

/** A keyless edit and the key it must match. */
const EDITS: { edit: KeylessEdit; key: string }[] = [
	{ edit: 'delete', key: 'Backspace' },
	{ edit: 'forwardDelete', key: 'Delete' },
	{ edit: 'insertLineBreak', key: 'Shift+Enter' },
	{ edit: 'insertParagraph', key: 'Enter' }
];

async function open(editor: EditorPage, mode: Mode, source: string): Promise<void> {
	await editor.openDocument(source, mode === 'live' ? '?presentationMode=live' : '');
}

async function selectAcrossBlocks(editor: EditorPage, page: Page): Promise<void> {
	await editor.focusBlock(0, 3);
	await page.keyboard.press('Shift+ArrowDown');
	await page.keyboard.press('Shift+ArrowDown');
	await editor.waitForCrossBlock(true);
}

const overlay = (page: Page) => page.locator('[data-image-overlay]');

async function clickPicture(editor: EditorPage, page: Page): Promise<void> {
	await waitForAllImagesLoaded(page);
	const box = await page.locator('[data-image-widget]').boundingBox();
	if (!box) throw new Error('the picture has no box');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await editor.waitForRenderFlush();
}

async function arrowOntoPicture(editor: EditorPage, page: Page): Promise<void> {
	await waitForAllImagesLoaded(page);
	await editor.focusBlockAtPath([0], 'lead '.length);
	await page.keyboard.press('ArrowRight');
	await expect(overlay(page)).toHaveCount(1);
}

/** The picture's hidden caret sits at the edge it was selected from, so a delete the picture
 *  didn't claim would take a different neighbour from each. */
const HOLDS = [
	{ from: 'its end, by a click', hold: clickPicture },
	{ from: 'its start, by ArrowRight', hold: arrowOntoPicture }
];

for (const mode of MODES) {
	test.describe(`over a range across blocks, ${mode} mode`, () => {
		for (const { edit, key } of EDITS) {
			test(`${edit} with no key writes what ${key} writes`, async ({ page }) => {
				const editor = new EditorPage(page);
				await open(editor, mode, TWO_BLOCKS);
				await selectAcrossBlocks(editor, page);
				await page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				const byKey = await editor.bridge.getSource();
				expect(byKey).not.toBe(TWO_BLOCKS);

				await open(editor, mode, TWO_BLOCKS);
				await selectAcrossBlocks(editor, page);
				await keylessEdit(page, edit);
				await editor.waitForCrossBlock(false);
				await expect.poll(() => editor.bridge.getSource()).toBe(byKey);
			});
		}
	});

	test.describe(`over a picture selected whole, ${mode} mode`, () => {
		for (const { from, hold } of HOLDS) {
			for (const { edit, key } of EDITS) {
				test(`from ${from}: ${edit} with no key does what ${key} does`, async ({ page }) => {
					const editor = new EditorPage(page);
					await open(editor, mode, HELD_PICTURE);
					await hold(editor, page);
					await page.keyboard.press(key);
					await editor.waitForRenderFlush();
					const byKey = [await editor.bridge.getSource(), await overlay(page).count()];

					await open(editor, mode, HELD_PICTURE);
					await hold(editor, page);
					await keylessEdit(page, edit);
					await editor.waitForRenderFlush();
					await expect
						.poll(async () => [await editor.bridge.getSource(), await overlay(page).count()])
						.toEqual(byKey);
					// A delete takes the picture; a break goes past its end.
					const written: Record<KeylessEdit, string> = {
						delete: 'lead  tail\n',
						forwardDelete: 'lead  tail\n',
						insertLineBreak: `lead ${IMAGE}\\\n tail\n`,
						insertParagraph: `lead ${IMAGE}\n\n tail\n`
					};
					expect(byKey).toEqual([written[edit], 0]);
				});
			}
		}

		for (const text of ['*', '`']) {
			test(`${JSON.stringify(text)} with no key replaces the picture, unpaired`, async ({
				page
			}) => {
				const editor = new EditorPage(page);
				await open(editor, mode, HELD_PICTURE);
				await clickPicture(editor, page);
				await insertText(page, text);
				await editor.bridge.waitForSourceEquals(`lead ${text} tail\n`);
			});
		}
	});
}
