import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { EDITING_MODES } from '../../../mode-switch';
import { waitForAllImagesLoaded } from './helpers';

// Enter with a picture selected (`requirements/blocks/image/selected-image-enter.md`).

const PIC = '![p|80x40](/test-fixtures/sample.png)';
const DETAILS = '<details>\n<summary>Title</summary>\n\nbody\n\n</details>';
const overlay = (page: Page) => page.locator('[data-image-overlay]');

async function clickPicture(page: Page): Promise<void> {
	await waitForAllImagesLoaded(page);
	await page.locator('[data-image-widget] img').first().click();
	await expect(overlay(page)).toHaveCount(1);
}

for (const mode of EDITING_MODES) {
	test.describe(`Enter with a picture selected, ${mode} mode`, () => {
		let editor: EditorPage;

		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto();
			await editor.setPresentationMode(mode);
		});

		for (const [name, source, key, expected] of [
			['above a paragraph', `${PIC}\n\nafter\n`, 'Enter', `${PIC}\n\nZ\n\nafter\n`],
			['above a details block', `${PIC}\n\n${DETAILS}\n`, 'Enter', `${PIC}\n\nZ\n\n${DETAILS}\n`],
			['at the end', `top\n\n${PIC}\n`, 'Enter', `top\n\n${PIC}\n\nZ\n`],
			['mid-line', `ab ${PIC} cd\n`, 'Enter', `ab ${PIC}\n\nZ cd\n`],
			['in a list item', `- ${PIC}\n- b\n`, 'Enter', `- ${PIC}\n- Z\n- b\n`],
			['on its own line', `${PIC}\n`, 'Shift+Enter', `${PIC}\\\nZ\n`]
		]) {
			test(`${key} ${name} breaks the line past the picture`, async ({ page }) => {
				await editor.loadContent(source);
				await clickPicture(page);
				await page.keyboard.press(key);
				await page.keyboard.type('Z');
				await editor.bridge.waitForSourceEquals(expected);
			});
		}

		for (const [block, arrow] of [
			[0, 'ArrowDown'],
			[2, 'ArrowUp'],
			[2, 'ArrowLeft']
		] as const) {
			test(`Enter opens a line below a picture reached by ${arrow}, and undo takes it back`, async ({
				page
			}) => {
				const source = `top\n\n${PIC}\n\nafter\n`;
				await editor.loadContent(source);
				await waitForAllImagesLoaded(page);
				if (block === 0) await editor.focusBlockEnd(0);
				else await editor.focusBlockStart(block);
				await page.keyboard.press(arrow);
				await expect(overlay(page)).toHaveCount(1);
				await page.keyboard.press('Enter');
				await editor.bridge.waitForBlockCount(4);
				await editor.undo();
				await editor.bridge.waitForSourceEquals(source);
				await page.keyboard.press('Enter');
				await page.keyboard.type('Z');
				await editor.bridge.waitForSourceEquals(`top\n\n${PIC}\n\nZ\n\nafter\n`);
			});
		}
	});
}

test('Mod+Enter in a to-do ticks its box and keeps the picture selected', async ({ page }) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent(`- [ ] ${PIC}\n`);
	await clickPicture(page);
	await page.keyboard.press('ControlOrMeta+Enter');
	await editor.bridge.waitForSourceEquals(`- [x] ${PIC}\n`);
	await expect(overlay(page)).toHaveCount(1);
});
