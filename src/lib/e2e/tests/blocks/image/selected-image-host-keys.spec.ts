import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { skipUnlessSupported } from '../../../browser-engine';
import { waitForFirstImageLoaded } from './helpers';

// A selected image keeps every key the browser could apply to the DOM under it, and lets a key
// with no editing default (a function key, the context-menu key) through to the host.
// Requirements: `e2e/requirements/blocks/image/selected-image-host-keys.md`.

const IMAGE = '![alt](/test-fixtures/sample.png)';
const DOC = `Before\n\n${IMAGE}\n\nAfter\n`;
const overlay = (page: Page) => page.locator('[data-image-overlay]');

async function selectImage(page: Page, doc = DOC): Promise<EditorPage> {
	const editor = new EditorPage(page);
	await editor.openDocument(doc, '?presentationMode=live');
	await waitForFirstImageLoaded(page);
	await page.locator('[data-image-widget]').first().click();
	await expect(overlay(page)).toBeVisible();
	return editor;
}

/** Presses `key` and reports whether its keydown was prevented once every handler had run. */
async function pressAndReadPrevented(page: Page, key: string): Promise<boolean> {
	await page.evaluate(() => {
		const w = window as unknown as { lastKeydownPrevented?: boolean };
		window.addEventListener('keydown', (e) => (w.lastKeydownPrevented = e.defaultPrevented), {
			once: true
		});
	});
	await page.keyboard.press(key);
	return page.evaluate(
		() => (window as unknown as { lastKeydownPrevented?: boolean }).lastKeydownPrevented ?? true
	);
}

test.describe('a selected image and the host’s keys', () => {
	for (const key of ['F5', 'ContextMenu']) {
		test(`${key} reaches the host and the image stays selected`, async ({ page }) => {
			if (key === 'ContextMenu') skipUnlessSupported(page, 'contextMenuKey');
			const editor = await selectImage(page);
			expect(await pressAndReadPrevented(page, key)).toBe(false);
			await expect(overlay(page)).toBeVisible();
			expect(await editor.bridge.getSource()).toBe(DOC);
		});
	}

	for (const [key, after] of [
		['Alt+ArrowUp', '![alt](/test-fixtures/sample.png)\n\nBefore\n\nAfter\n'],
		['Alt+ArrowDown', 'Before\n\nAfter\n\n![alt](/test-fixtures/sample.png)\n']
	])
		test(`${key} moves the image's block, and back again on the next press`, async ({ page }) => {
			const editor = await selectImage(page);
			await page.keyboard.press(key);
			await editor.bridge.waitForSourceEquals(after);
			await page.keyboard.press(key === 'Alt+ArrowUp' ? 'Alt+ArrowDown' : 'Alt+ArrowUp');
			await editor.bridge.waitForSourceEquals(DOC);
		});

	test('Alt+ArrowUp in a list moves its item, and a letter typed next lands past the image', async ({
		page
	}) => {
		const editor = await selectImage(page, `- one\n- ${IMAGE}\n- two\n`);
		await page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceEquals(`- ${IMAGE}\n- one\n- two\n`);
		await page.keyboard.press('x');
		await editor.bridge.waitForSourceEquals(`- ${IMAGE}x\n- one\n- two\n`);
	});

	test('Alt+ArrowUp with no block above leaves the image selected', async ({ page }) => {
		const doc = `${IMAGE}\n\nAfter\n`;
		const editor = await selectImage(page, doc);
		await page.keyboard.press('Alt+ArrowUp');
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(doc);
		await expect(overlay(page)).toBeVisible();
	});

	test('a letter still replaces the image', async ({ page }) => {
		const editor = await selectImage(page);
		expect(await pressAndReadPrevented(page, 'x')).toBe(true);
		await editor.bridge.waitForSourceEquals('Before\n\nx\n\nAfter\n');
	});

	test('Backspace still removes the image', async ({ page }) => {
		const editor = await selectImage(page);
		expect(await pressAndReadPrevented(page, 'Backspace')).toBe(true);
		await editor.bridge.waitForSourceEquals('Before\n\n\nAfter\n');
	});
});
