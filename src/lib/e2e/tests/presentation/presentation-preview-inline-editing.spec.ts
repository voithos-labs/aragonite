import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import type { Page } from '@playwright/test';
import { clickModeToggle } from '../../mode-switch';
import { edgeKey } from '../../platform-keys';

// preview-inline is an editing mode: a construct showing its markers is ordinary source text,
// so typing commits per keystroke and what is shown survives every rebuild. Rendering lives in
// presentation-preview-inline.spec.ts.
// Requirements: e2e/requirements/presentation/presentation-preview-inline-editing.md.

const DOC = ['# Title', '', 'alpha **beta** gamma'].join('\n');

// Steps the caret to a fixed raw offset with real keypresses, since a click cannot target
// hidden marker bytes.
async function caretToOffset(ep: EditorPage, page: Page, offset: number): Promise<void> {
	await page.keyboard.press(edgeKey('lineStart'));
	for (let i = 0; i < offset; i++) await page.keyboard.press('ArrowRight');
	await ep.waitForRenderFlush();
	expect((await ep.bridge.getSelectionPaths())?.focus.offset).toBe(offset);
}

test.describe('preview-inline, editing stays live', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
		await clickModeToggle(page, 'preview-inline');
	});

	test('typing inside a revealed construct commits per keystroke and round-trips', async ({
		page
	}) => {
		const markers = ep.getBlock(1).locator('[data-construct-start]');
		await ep.clickBlock(1);
		// "alpha **beta** gamma": raw 10 is "be|ta", inside strong [6,14).
		await caretToOffset(ep, page, 10);
		await expect(markers.first()).toBeVisible();

		// One key, one committed source update: nothing has to be collapsed first.
		await page.keyboard.press('X');
		await ep.bridge.waitForSourceContains('**beXta**');
		// The markers stayed shown across the rebuild, re-applied before paint with no flash.
		await expect(markers.first()).toBeVisible();
		await expect(markers.nth(1)).toBeVisible();
		expect(await page.evaluate(() => (window as any).__test.roundTripStable())).toBe(true);
	});

	// The fixture fails on the framework's warning about a read in a block that is gone.
	test('undoing a list marker removes the block whose markers show', async ({ page }) => {
		await ep.loadContent('*here* x\n');
		await ep.focusBlockAtPath([0], 0);
		await ep.typeSlowly('- ');
		await expect.poll(() => ep.bridge.getSource()).toBe('- *here* x\n');
		await expect(page.locator('.md-construct-reveal').first()).toBeVisible();

		await ep.undo();
		await expect.poll(() => ep.bridge.getSource()).not.toContain('- ');
		await ep.typeSlowly('y');
		await expect.poll(() => ep.bridge.getSource()).toContain('y');
	});

	test('undo restores the prior source', async ({ page }) => {
		const before = await ep.bridge.getSource();
		await ep.clickBlock(1);
		await caretToOffset(ep, page, 10);
		await page.keyboard.type('ZZ');
		await ep.bridge.waitForSourceContains('**beZZta**');
		await ep.undo();
		await ep.bridge.waitForSourceEquals(before);
		expect(await ep.bridge.getSource()).toBe(before);
	});

	test('typing in revealed marker text edits those bytes honestly', async ({ page }) => {
		await ep.clickBlock(1);
		// Raw 13 sits between the closing `*`s, reachable only because showing the markers made
		// that text visible, steppable and editable.
		await caretToOffset(ep, page, 13);
		await page.keyboard.press('x');
		await ep.bridge.waitForSourceContains('alpha **beta*x* gamma');
		expect(await page.evaluate(() => (window as any).__test.roundTripStable())).toBe(true);
	});

	test('deleting the closing marker dissolves the construct with no stale reveal', async ({
		page
	}) => {
		await ep.clickBlock(1);
		await caretToOffset(ep, page, 14); // the construct's trailing edge (inclusive)
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('alpha **beta gamma');
		// The unmatched `**` reparses to plain text: no construct spans remain, and no leftover
		// `md-construct-reveal` class either.
		await expect(ep.getBlock(1).locator('[data-construct-start]')).toHaveCount(0);
		await expect(ep.getBlock(1).locator('.md-construct-reveal')).toHaveCount(0);
	});

	test('focus-preserving mode flips re-evaluate the reveal; bytes stay put', async ({ page }) => {
		const before = await ep.bridge.getSource();
		await ep.clickBlock(1);
		await caretToOffset(ep, page, 10);
		await expect(ep.getBlock(1).locator('[data-construct-start]').first()).toBeVisible();

		// preview-block: the whole focused block shows its markers, through focus-keyed CSS with
		// no per-construct attributes.
		await ep.setPresentationMode('preview-block');
		await ep.waitForRenderFlush();
		await expect(ep.getBlock(1).locator('.md-marker').first()).toBeVisible();

		// Back to preview-inline: only the caret chain shows again.
		await ep.setPresentationMode('preview-inline');
		await ep.waitForRenderFlush();
		await expect(ep.getBlock(1).locator('[data-construct-start]').first()).toBeVisible();
		await expect(ep.getBlock(0).locator('.md-marker').first()).toBeHidden();

		await ep.setPresentationMode('source');
		await expect(ep.getBlock(0).locator('.md-marker').first()).toBeVisible();
		// A programmatic mode set, not a keystroke.
		await ep.waitForNoSourceMutation();
		expect(await ep.bridge.getSource()).toBe(before);
	});
});
