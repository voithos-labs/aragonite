import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { overlayDrift, waitForAllImagesLoaded } from './helpers';

test.describe('image popover anchoring', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	// The popover hangs off the image's right edge, level with its top. Left unpositioned it sits
	// at the bottom of `.editor`, off screen in a long document while a locator still finds it.
	test('popover sits beside the widget, top-aligned, not at end of editor flow', async ({
		page
	}) => {
		await editor.loadContent(
			'# heading\n\nfiller paragraph one.\n\nfiller paragraph two.\n\n![cat|200](/test-fixtures/sample.png)\n'
		);
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		const popover = page.locator('.md-image-properties').first();
		const widgetBox = await widget.boundingBox();
		const popoverBox = await popover.boundingBox();
		if (!widgetBox || !popoverBox) throw new Error('widget or popover missing');
		expect(Math.abs(popoverBox.y - widgetBox.y)).toBeLessThanOrEqual(2);
		expect(popoverBox.x).toBeGreaterThan(widgetBox.x + widgetBox.width);
		expect(popoverBox.x).toBeLessThan(widgetBox.x + widgetBox.width + 24);
	});

	// A full-width image leaves no room beside it; the panel tucks into the image's top-right
	// corner rather than hanging off the viewport.
	test('popover tucks inside a full-width widget', async ({ page }) => {
		// Wider than the column and the viewport: the tuck must clamp to what is on screen.
		await page.setViewportSize({ width: 640, height: 720 });
		await editor.loadContent('![wide|900](/test-fixtures/sample.png)\n');
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		const popover = page.locator('.md-image-properties').first();
		const widgetBox = (await widget.boundingBox())!;
		const popoverBox = (await popover.boundingBox())!;
		const viewport = page.viewportSize()!;
		await expect(popover).toHaveClass(/inside/);
		expect(popoverBox.x + popoverBox.width).toBeLessThanOrEqual(viewport.width);
		expect(popoverBox.x).toBeGreaterThanOrEqual(widgetBox.x);
		expect(popoverBox.y).toBeGreaterThanOrEqual(widgetBox.y);
	});

	// A sibling image's slow reload moves the selected widget without resizing it, so listening
	// only for `ResizeObserver`, `edit` and window resize strands the popover over the wrong image.
	test('overlay re-anchors when a sibling image finishes loading and reflows', async ({ page }) => {
		// Tall enough that the reflow leaves the image in view; the editor scrolling it back into
		// view would re-anchor the overlay before the load does.
		await page.setViewportSize({ width: 1280, height: 1000 });
		await editor.loadContent(
			'![one|400](/test-fixtures/sample.png)\n\n![two|200](/test-fixtures/sample.png)\n'
		);
		await waitForAllImagesLoaded(page);
		const w2Box = await page.locator('[data-image-widget]').nth(1).boundingBox();
		if (!w2Box) throw new Error('w2 box');
		await page.mouse.click(w2Box.x + w2Box.width / 2, w2Box.y + w2Box.height / 2);
		await page.locator('.md-image-properties').waitFor({ state: 'visible' });
		await editor.waitForResizeObserverFlush();

		// Shifts the layout only image-1 sees, then fires its load event: the overlay must follow.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) =>
					requestAnimationFrame(() => {
						const img = document.querySelectorAll('[data-image-widget] img')[0] as HTMLImageElement;
						img.style.height = '400px';
						resolve();
					})
				)
		);
		const stale = await page.evaluate(() => {
			const overlay = document.querySelector('[data-image-overlay]') as HTMLElement;
			const w2 = document.querySelectorAll('[data-image-widget]')[1] as HTMLElement;
			return overlay.getBoundingClientRect().top - w2.getBoundingClientRect().top;
		});
		expect(Math.abs(stale)).toBeGreaterThan(20);

		await page.evaluate(() => {
			const img = document.querySelectorAll('[data-image-widget] img')[0] as HTMLImageElement;
			img.dispatchEvent(new Event('load'));
		});
		await expect
			.poll(async () =>
				Math.abs(
					await page.evaluate(() => {
						const overlay = document.querySelector('[data-image-overlay]') as HTMLElement;
						const w2 = document.querySelectorAll('[data-image-widget]')[1] as HTMLElement;
						return overlay.getBoundingClientRect().top - w2.getBoundingClientRect().top;
					})
				)
			)
			.toBeLessThanOrEqual(1);
	});

	// A web font's swap moves the text above the image without resizing anything the overlay
	// watched, and the font set's `loading` and `ready` are the one sign of it in every engine.
	test('overlay re-anchors when a font load moves the text above it', async ({ page }) => {
		await editor.loadContent(
			'# heading\n\nfiller paragraph one.\n\n![cat|200](/test-fixtures/sample.png)\n'
		);
		await waitForAllImagesLoaded(page);
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		await page.locator('.md-image-properties').waitFor({ state: 'visible' });
		await editor.waitForResizeObserverFlush();
		const gap = () =>
			page.evaluate(() => {
				const overlay = document.querySelector('[data-image-overlay]') as HTMLElement;
				const image = document.querySelector('[data-image-widget]') as HTMLElement;
				return overlay.getBoundingClientRect().top - image.getBoundingClientRect().top;
			});
		expect(Math.abs(await gap())).toBeLessThanOrEqual(1);

		// The swapped face is taller: the heading grows, and nothing the overlay watched resized.
		await page.evaluate(() => {
			const heading = document.querySelector('.editor [data-block-path="[0]"]') as HTMLElement;
			heading.style.fontSize = '64px';
		});
		await editor.waitForResizeObserverFlush();
		expect(Math.abs(await gap())).toBeGreaterThan(20);

		await page.evaluate(() => document.fonts.dispatchEvent(new Event('loading')));
		await expect.poll(async () => Math.abs(await gap())).toBeLessThanOrEqual(1);
	});

	// A scroller inside the document moves the image without resizing it or editing anything,
	// and its scroll fires on that scroller alone; a host's CSS gives the quote one here.
	test('overlay follows an image in a box that scrolls inside the document', async ({ page }) => {
		await page.addStyleTag({
			content: '.editor .blockquote-block { max-height: 160px; overflow-y: auto; }'
		});
		await editor.loadContent(
			'> ![cat|200](/test-fixtures/sample.png)\n>\n> one\n>\n> two\n>\n> three\n>\n> four\n'
		);
		await waitForAllImagesLoaded(page);
		const cat = page.locator('[data-image-widget]').first();
		await cat.click();
		await page.locator('.md-image-properties').waitFor({ state: 'visible' });
		const at = (await cat.boundingBox())!;
		await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
		await page.mouse.wheel(0, 60);
		await expect.poll(async () => (await cat.boundingBox())!.y).toBeLessThan(at.y - 30);
		await expect.poll(() => overlayDrift(page, '[data-image-widget]')).toBeLessThanOrEqual(1);
	});
});
