import { test, expect } from '../../fixtures';
import { type Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import {
	FIXTURE_BYTES,
	gotoFlow,
	progressiveScrollTo,
	spacerCount,
	TOP_LEVEL_HOSTS,
	topVisibleHostTop,
	UNWINDOWED_PROSE,
	type VisibleHost
} from './vr-helpers';
import { clickInPlace } from '../../click-in-place';
import { gotoReady } from '../../goto-ready';

// The `header` slot: the app's own content inside the editor's scroll container, mounted beside
// `.block-list` so windowing's arithmetic is untouched while the title still scrolls away. A header
// that changes height while the user is scrolled deep has its own scroll correction.

// Enough to window several screens deep without loading megabytes in every scroll case.
const WINDOWED_BYTES = 500_000;

const headerEl = (page: Page) => page.locator('[data-testid="harness-header"]');

// Positions are taken from the scroll container's top: the harness page's own controls above it
// reflow when the toggle's label changes (16px in WebKit), which moves the container itself.
const editorTop = (page: Page) =>
	page.locator('.editor').evaluate((el) => el.getBoundingClientRect().top);

async function topVisibleInEditor(page: Page): Promise<VisibleHost | null> {
	const host = await topVisibleHostTop(page, { selector: TOP_LEVEL_HOSTS });
	return host && { ...host, top: host.top - (await editorTop(page)) };
}

async function gotoWithHeader(page: Page): Promise<EditorPage> {
	const editor = new EditorPage(page);
	await editor.goto('?header=on');
	return editor;
}

/** Click the page header's control, outside the scroll container, and let the resize reach
 *  the observer that corrects the scroll. */
async function toggleHeaderHeight(editor: EditorPage): Promise<void> {
	await clickInPlace(editor.page.locator('[data-testid="header-height-toggle"]'));
	await editor.waitForResizeObserverFlush();
	await editor.waitForRenderFlush();
}

test('the header mounts beside the block list, above the first block, and scrolls away', async ({
	page
}) => {
	const editor = new EditorPage(page);

	// The case without the prop first: with no header the markup is unchanged, so the checks
	// below are about the slot rather than about the route.
	await editor.goto();
	await expect(page.locator('.editor-header')).toHaveCount(0);

	await editor.openDocument(`${UNWINDOWED_PROSE}\n`, '?header=on');

	// Beside the list, never around it: windowing finds its list as a direct child of the root
	// (`:scope > .block-list`), which a header wrapped around it would break.
	await expect(page.locator('.editor > .editor-header')).toHaveCount(1);
	await expect(page.locator('.editor > .block-list')).toHaveCount(1);
	await expect(page.locator('.editor-header .block-list')).toHaveCount(0);

	const header = (await headerEl(page).boundingBox())!;
	const firstBlock = (await editor.getBlock(0).boundingBox())!;
	expect(firstBlock.y).toBeGreaterThanOrEqual(header.y + header.height - 1);

	// Measured against the scrollTop as it is, not as requested: a measure pass after the load can
	// leave it a few dozen pixels away.
	await editor.scrollEditorTo(300);
	const scrolled = (await headerEl(page).boundingBox())!;
	const scrollTop = await editor.editorContainer.evaluate((el) => el.scrollTop);
	expect(scrollTop).toBeGreaterThan(100);
	expect(header.y - scrolled.y).toBeCloseTo(scrollTop, 0);
});

test('windowing still bounds the mounted set with a header mounted', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	const blockCount = await editor.loadLargeFixture('many-small-blocks', FIXTURE_BYTES);

	await expect(page.locator('.editor > .editor-header')).toHaveCount(1);
	expect(blockCount).toBeGreaterThan(2000);
	expect(await spacerCount(page)).toBeGreaterThan(0);
	// A bound rather than the count without a header: a header takes room from the list, so
	// the window is fairly a few blocks smaller.
	expect(await editor.getDomBlockCount()).toBeLessThan(60);
});

test('a header height change while scrolled deep holds the first visible block in place', async ({
	page
}) => {
	const editor = await gotoWithHeader(page);
	await editor.loadLargeFixture('many-small-blocks', WINDOWED_BYTES);
	await progressiveScrollTo(editor, 4000);
	await editor.waitForRenderFlush();

	// Both which block it is and where it sits: a correction that overshot into the next block
	// would still leave "some block" at about the same place.
	const before = await topVisibleInEditor(page);
	expect(before).not.toBeNull();
	expect(await headerEl(page).evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(
		80,
		0
	);

	await toggleHeaderHeight(editor); // from 80 to 240
	expect(await headerEl(page).evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(
		240,
		0
	);
	const grown = await topVisibleInEditor(page);
	expect(grown!.ref).toBe(before!.ref);
	expect(Math.abs(grown!.top - before!.top)).toBeLessThanOrEqual(1);

	// The shrinking case: the same correction runs with a negative difference.
	await toggleHeaderHeight(editor); // from 240 to 80
	const shrunk = await topVisibleInEditor(page);
	expect(shrunk!.ref).toBe(before!.ref);
	expect(Math.abs(shrunk!.top - before!.top)).toBeLessThanOrEqual(1);
});

test('at the top of the document a header height change pushes content down', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);

	const before = (await editor.getBlock(0).boundingBox())!.y - (await editorTop(page));
	await toggleHeaderHeight(editor); // 80 → 240
	const after = (await editor.getBlock(0).boundingBox())!.y - (await editorTop(page));

	// The header is on screen here, so content being pushed down is what should happen:
	// correcting for it would quietly scroll the user away from the top.
	expect(after - before).toBeCloseTo(160, 0);
	expect(await editor.editorContainer.evaluate((el) => el.scrollTop)).toBe(0);
});

test('scrollTo lands block 0 in view with a header mounted', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadLargeFixture('many-small-blocks', WINDOWED_BYTES);
	await progressiveScrollTo(editor, 4000);
	await expect(page.locator('.editor > .editor-header')).toHaveCount(1);

	expect(await page.evaluate(() => (window as any).__test.rects.scrollTo([0]))).toBe(true);

	const block = (await editor.getBlock(0).boundingBox())!;
	const port = (await editor.editorContainer.boundingBox())!;
	expect(block.y).toBeLessThan(port.y + port.height);
	expect(block.y + block.height).toBeGreaterThan(port.y);
});

test('a plain click on a link in the header follows it', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);

	// The app's content is not document content, so the editor's modifier-click rule for links stops
	// at the header; otherwise the root handler would cancel this.
	await clickInPlace(page.locator('[data-testid="hero-link"]'));
	expect(await page.evaluate(() => location.hash)).toBe('#hero-link');
});

test("a drag across the header's own text selects that text, not the document's", async ({
	page
}) => {
	// The one route whose header holds plain text rather than fields and links.
	await gotoReady(page, '/test/host-theme');
	const title = (await page.locator('.hero-title').boundingBox())!;
	const y = title.y + title.height / 2;
	await page.mouse.move(title.x + 2, y);
	await page.mouse.down();
	await page.mouse.move(title.x + title.width - 2, y, { steps: 8 });
	await page.mouse.up();

	const ends = await page.evaluate(() => {
		const sel = getSelection();
		const inTitle = (node: Node | null) => !!node?.parentElement?.closest('.hero-title');
		return { text: sel?.toString() ?? '', anchor: inTitle(sel?.anchorNode ?? null) };
	});
	expect(ends.anchor).toBe(true);
	expect(ends.text.length).toBeGreaterThan(0);
});

test('a text field in the header keeps its own Find chord', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);
	const focusedTestId = () =>
		page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);

	// Focus inside the root does not mean focus in this editor's content, so an app field in the
	// header keeps the shortcuts the editor reserves.
	await clickInPlace(page.locator('[data-testid="hero-title"]'));
	await page.keyboard.press('ControlOrMeta+f');
	await expect(page.locator('.search-bar')).toHaveCount(0);
	expect(await focusedTestId()).toBe('hero-title');

	// The same field mounted outside the root already behaves this way, so the check above is about
	// the header.
	await clickInPlace(page.locator('[data-testid="outside-title"]'));
	await page.keyboard.press('ControlOrMeta+f');
	await expect(page.locator('.search-bar')).toHaveCount(0);
	expect(await focusedTestId()).toBe('outside-title');
});

test('a caret in the header is not reported as the document caret', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);
	const caretRect = () =>
		page.evaluate(() => (window as any).__test.rects.caretRect() as DOMRect | null);

	// A caret in a block does report, so the null below comes from the header field.
	await editor.focusBlockEnd(0);
	expect(await caretRect()).not.toBeNull();

	// The app's field puts a browser range inside the root, but `caretRect` is documented as
	// the document's caret; reporting it would float the app's own UI over its title.
	await clickInPlace(page.locator('[data-testid="hero-note"]'));
	expect(await caretRect()).toBeNull();
});

test('switching to reading mode leaves a focused header field focused', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);

	// Reading mode drops the editor's own caret; it has no business dropping the app's, which
	// switching mode would do in the middle of an edit.
	await clickInPlace(page.locator('[data-testid="hero-title"]'));
	await editor.setPresentationMode('reading');
	expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
		'hero-title'
	);
});

test('the find bar overlays the header at the top of the document', async ({ page }) => {
	const editor = await gotoWithHeader(page);
	await editor.loadContent(`${UNWINDOWED_PROSE}\n`);
	await editor.focusBlockEnd(0);
	await page.keyboard.press('ControlOrMeta+f');
	await expect(page.locator('.search-bar')).toHaveCount(1);

	// Accepted, and tested so it stays a decision: the bar sits at the editor's top edge in
	// both scroll modes, and at scrollTop 0 that edge is the header's.
	const bar = (await page.locator('.search-bar').boundingBox())!;
	const header = (await headerEl(page).boundingBox())!;
	expect(bar.y).toBeLessThan(header.y + header.height);
	expect(bar.y + bar.height).toBeGreaterThan(header.y);
});

// ── Host mode ───────────────────────────────────────────────────────────

const flowScrollTop = (page: Page): Promise<number> =>
	page.evaluate(
		() => (document.querySelector('[data-testid="scroller"]') as HTMLElement).scrollTop
	);

test('a host-mode header renders above the first block and never writes the ancestor scroll', async ({
	page
}) => {
	await gotoFlow(page);
	const entry = page.locator('[data-testid="entry-header"]');
	await expect(entry.locator('.editor > .editor-header')).toHaveCount(1);

	const header = (await entry.locator('[data-testid="flow-header"]').boundingBox())!;
	const firstBlock = (await entry.locator(TOP_LEVEL_HOSTS).first().boundingBox())!;
	expect(firstBlock.y).toBeGreaterThanOrEqual(header.y + header.height - 1);

	// Left above the editor so the growth happens off screen below: the browser's own scroll
	// anchoring has no reason to move, leaving the editor's write as the only possible shift.
	await page.evaluate(() => {
		(document.querySelector('[data-testid="scroller"]') as HTMLElement).scrollTop = 1500;
	});
	await page.waitForTimeout(120);
	const before = await flowScrollTop(page);

	await clickInPlace(page.locator('[data-testid="flow-header-toggle"]'));
	await page.waitForTimeout(120); // one round of ResizeObserver callbacks

	// Proves something: the header really did grow, so "scrollTop unchanged" is about the
	// correction rather than about a toggle that did nothing.
	const grown = (await entry.locator('[data-testid="flow-header"]').boundingBox())!;
	expect(grown.height - header.height).toBeCloseTo(160, 0);
	expect(Math.abs((await flowScrollTop(page)) - before)).toBeLessThanOrEqual(1);
});

test('the host-mode find bar sits at the editor top edge, over the header', async ({ page }) => {
	await gotoFlow(page);
	const entry = page.locator('[data-testid="entry-header"]');

	await clickInPlace(entry.locator('[contenteditable]').first());
	await page.keyboard.press('ControlOrMeta+f');
	await expect(entry.locator('.search-bar')).toHaveCount(1);

	// The root never scrolls in this mode, so the bar never leaves the header.
	const bar = (await entry.locator('.search-bar').boundingBox())!;
	const header = (await entry.locator('[data-testid="flow-header"]').boundingBox())!;
	expect(bar.y).toBeLessThan(header.y + header.height);
	expect(bar.y + bar.height).toBeGreaterThan(header.y);
});
