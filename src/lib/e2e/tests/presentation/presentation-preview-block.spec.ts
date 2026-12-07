import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { textRunCenter } from '../../text-runs';
import { clickModeToggle } from '../../mode-switch';

// Block-granular live preview: every block hides its markers except the focused one,
// CSS-only. Editing scenarios live in presentation-preview-block-editing.spec.ts.
// Requirements: e2e/requirements/presentation/presentation-preview-block.md.

const DOC = [
	'# Heading one',
	'',
	'alpha **beta** gamma',
	'',
	'```js',
	'const x = 1;',
	'```',
	'',
	'- one',
	'- two'
].join('\n');

test.describe('preview-block: markers by focus', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
		await clickModeToggle(page, 'preview-block');
	});

	test('root attribute present only in preview-block', async ({ page }) => {
		await expect(ep.editorContainer).toHaveAttribute('data-presentation', 'preview-block');
		await clickModeToggle(page, 'preview-block'); // back to source
	});

	test('an unfocused block hides its markers; focusing it reveals only its own', async ({
		page: _page
	}) => {
		const headingMarker = ep.getBlock(0).locator('.md-marker').first();
		const paraMarker = ep.getBlock(1).locator('.md-marker').first();

		// Nothing focused yet, so every block is rendered.
		await expect(headingMarker).toBeHidden();
		await expect(paraMarker).toBeHidden();

		await ep.clickBlock(1);
		await expect(paraMarker).toBeVisible();
		await expect(headingMarker).toBeHidden(); // containment: only the focused block

		await ep.clickBlock(0);
		await expect(headingMarker).toBeVisible();
		await expect(paraMarker).toBeHidden();
	});

	test('markers are hidden, never omitted: the byte stays in the DOM', async () => {
		expect(await ep.getBlockText(0)).toBe('# Heading one');
		expect(await ep.getBlockText(1)).toBe('alpha **beta** gamma');
	});

	test('code fences hide unfocused, show when focused, textContent stays raw', async ({
		page: _page
	}) => {
		const fence = ep.getBlock(2).locator('.md-marker').first();
		await expect(fence).toBeHidden();
		// Read-back safety: the fence text is present regardless of paint.
		expect(await ep.getBlockText(2)).toContain('```js');
		expect(await ep.getBlockText(2)).toContain('const x = 1;');

		await ep.clickBlock(2);
		await expect(fence).toBeVisible();
		expect(await ep.getBlockText(2)).toContain('```js');
	});

	test('containment: the focused list item shows its marker, siblings stay rendered', async () => {
		const items = ep.page.locator(`[data-block-path='[3]'] .list-item-block`);
		const firstAmbient = items.nth(0).locator(':scope > .list-item-marker > .md-marker');
		const secondAmbient = items.nth(1).locator(':scope > .list-item-marker > .md-marker');
		// Focus the first item's paragraph.
		await ep.clickBlockAtPath([3, 0, 0], 0);
		await expect(firstAmbient).toBeVisible(); // its `- ` reads as source
		await expect(secondAmbient).toBeHidden(); // the sibling keeps its rendered bullet

		// The focused item's rendered bullet is suppressed, so there is no doubled `- •`, while
		// the sibling still paints one; this guards the order the two `::before` rules resolve in.
		const before = (el: Element) =>
			getComputedStyle(el.querySelector('.md-marker-box')!, '::before').content;
		expect(await firstAmbient.evaluate(before)).not.toContain('•');
		expect(await secondAmbient.evaluate(before)).toContain('•');
	});
});

test.describe('preview-block: caret + traversal', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
		await clickModeToggle(page, 'preview-block');
	});

	test('clicking into an unfocused block lands the caret at the content offset', async ({
		page
	}) => {
		// "alpha **beta** gamma": click mid-"beta" while the block is rendered.
		const point = await textRunCenter(page, 'beta');
		await page.mouse.click(point.x, point.y);
		await ep.waitForRenderFlush();

		const sel = await ep.bridge.getSelectionPaths();
		expect(sel?.focus.path).toEqual([1]);
		// "beta" is raw 8..12 and the hidden `**` (raw 6..8) is counted, so the caret sits inside the
		// content, not at ~8 as an offset over visible text alone would read.
		expect(sel?.focus.offset).toBeGreaterThanOrEqual(8);
		expect(sel?.focus.offset).toBeLessThanOrEqual(12);
		await expect(ep.getBlock(1).locator('.md-marker').first()).toBeVisible();
	});

	test('arrow traversal flips marker visibility cleanly block to block', async ({ page }) => {
		const headingMarker = ep.getBlock(0).locator('.md-marker').first();
		const paraMarker = ep.getBlock(1).locator('.md-marker').first();

		await ep.clickBlock(0);
		await expect(headingMarker).toBeVisible();
		await expect(paraMarker).toBeHidden();

		await page.keyboard.press('ArrowDown');
		await ep.waitForRenderFlush();
		expect((await ep.bridge.getSelectionPaths())?.focus.path).toEqual([1]);
		await expect(headingMarker).toBeHidden();
		await expect(paraMarker).toBeVisible();
	});
});
