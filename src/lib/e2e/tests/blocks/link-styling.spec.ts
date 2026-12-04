import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { waitForFirstImageLoaded } from './image/helpers';

// How a link invites a click, and how it lays out: both need real layout and CSS, and jsdom has
// no computed cursor, no `:has()` and no element boxes.
test.describe('link styling + affordance', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('an inline link reads as a link: underlined, accent colour, distinct from body text', async ({
		page
	}) => {
		await editor.loadContent(
			'Visit [Example](https://example.com) and https://auto.example.com here.\n'
		);
		const link = page.locator('a.md-link-content', { hasText: 'Example' });
		await expect(link).toHaveCount(1);

		await expect(link).toHaveCSS('text-decoration-line', 'underline');

		// The link and the autolink resolve the same `--color-accent` token and both differ from
		// body text, so the check survives a theme change without naming a hex.
		const linkColor = await link.evaluate((el) => getComputedStyle(el).color);
		const autoColor = await page
			.locator('a.md-autolink', { hasText: 'auto.example.com' })
			.evaluate((el) => getComputedStyle(el).color);
		const bodyColor = await editor.getBlock(0).evaluate((el) => getComputedStyle(el).color);

		expect(linkColor).toBe(autoColor);
		expect(linkColor).not.toBe(bodyColor);
	});

	// Every block that draws inline content draws its links and markers as a paragraph does.
	const HOSTS = ['heading', 'list item', 'quote', 'table cell'];
	for (const [i, host] of HOSTS.entries()) {
		test(`a ${host} draws its links and dims its markers as a paragraph does`, async ({ page }) => {
			const line = '<https://a.test> [t](https://c.test)';
			await editor.loadContent(
				`P ${line}\n\n# H ${line}\n\n- L ${line}\n\n> Q ${line}\n\n| C ${line} |\n| - |\n| x |\n`
			);
			const look = (path: number) =>
				page.locator(`[data-block-path='[${path}]']`).evaluate((el) => {
					const style = (sel: string) => getComputedStyle(el.querySelector(sel)!);
					const auto = style('a.md-autolink');
					return {
						autolink: [auto.color, auto.textDecorationLine],
						link: style('a.md-link-content').color,
						marker: style('.md-marker:has(+ a.md-autolink)').opacity
					};
				});
			expect(await look(i + 1)).toEqual(await look(0));
		});
	}

	test('links and autolinks show a pointer cursor only while Ctrl is held', async ({ page }) => {
		await editor.loadContent(
			'Visit [Example](https://example.com) and https://auto.example.com here.\n'
		);
		const link = page.locator('a.md-link-content', { hasText: 'Example' });
		const autolink = page.locator('a.md-autolink', { hasText: 'auto.example.com' });

		// A plain click edits, so both keep the text caret rather than the UA `<a href>` pointer.
		await expect(link).toHaveCSS('cursor', 'text');
		await expect(autolink).toHaveCSS('cursor', 'text');

		await editor.focusBlockEnd(0);
		await page.keyboard.down('ControlOrMeta');
		await expect(editor.editorContainer).toHaveAttribute('data-mod-active', '');
		await expect(link).toHaveCSS('cursor', 'pointer');
		await expect(autolink).toHaveCSS('cursor', 'pointer');

		await page.keyboard.up('ControlOrMeta');
		await expect(editor.editorContainer).not.toHaveAttribute('data-mod-active', '');
		await expect(link).toHaveCSS('cursor', 'text');
		await expect(autolink).toHaveCSS('cursor', 'text');
	});

	test('in reading mode, where a plain click follows, links show the pointer with no key held', async ({
		page
	}) => {
		await editor.loadContent('Visit [Example](https://example.com) here.\n');
		await editor.setPresentationMode('reading');
		await editor.waitForRenderFlush();

		await expect(page.locator('a.md-link-content', { hasText: 'Example' })).toHaveCSS(
			'cursor',
			'pointer'
		);
	});

	test('the modifier cursor does not stick when the modifier is released unfocused', async ({
		page
	}) => {
		await editor.loadContent('Visit [Example](https://example.com) here.\n');
		const link = page.locator('a.md-link-content', { hasText: 'Example' });

		await editor.focusBlockEnd(0);
		await page.keyboard.down('ControlOrMeta');
		await expect(editor.editorContainer).toHaveAttribute('data-mod-active', '');

		// The page can lose focus while the modifier is held (an OS shortcut, alt-tab) and the
		// keyup never arrives, so the blur and visibility reset must clear the pointer on its own.
		await page.evaluate(() => {
			window.dispatchEvent(new Event('blur'));
		});
		await expect(editor.editorContainer).not.toHaveAttribute('data-mod-active', '');
		await expect(link).toHaveCSS('cursor', 'text');

		await page.keyboard.up('ControlOrMeta');
	});

	test('an image wrapped in a link hugs the image, not the full content width', async ({
		page
	}) => {
		// `[shot]` resolves the inner image, `[repo]` the outer link; the title on the `[repo]`
		// definition is what widens the `title` tooltip when the link does not hug the image.
		const NESTED = [
			'[![cat][shot]][repo]',
			'',
			'[shot]: /test-fixtures/sample.png',
			'[repo]: https://example.com "Repository"',
			''
		].join('\n');
		await editor.loadContent(NESTED);

		const widget = page.locator('[data-image-widget]').first();
		await expect(widget).toBeVisible();
		const img = widget.locator('img');

		// Measuring before the bitmap decodes would compare two ~0px boxes and pass vacuously.
		await waitForFirstImageLoaded(page);

		const anchor = page.locator('a.md-link-content');
		await expect(anchor).toHaveCount(1);
		const anchorBox = await anchor.boundingBox();
		const imgBox = await img.boundingBox();
		expect(anchorBox).not.toBeNull();
		expect(imgBox).not.toBeNull();
		expect(imgBox!.width).toBeGreaterThan(0);

		// The anchor hugs the image (within a couple of sub-pixel rounding px)…
		expect(Math.abs(anchorBox!.width - imgBox!.width)).toBeLessThanOrEqual(3);
		// …and far narrower than the editable area: getting this wrong balloons it to the full
		// content width.
		const contentWidth = await editor.editorContainer.evaluate((el) => el.clientWidth);
		expect(anchorBox!.width).toBeLessThan(contentWidth / 2);
	});

	test('a blocked-scheme link renders inert and is not styled as clickable', async ({ page }) => {
		await editor.loadContent(
			'Real [Example](https://example.com) and blocked [x](javascript:alert(1)) <javascript:y> here.\n'
		);

		await expect(page.locator('a.md-link-content')).toHaveCount(1);
		const blocked = page.locator('span.md-link-blocked', { hasText: 'x' });
		await expect(blocked).toHaveCount(1);

		await expect(blocked).toHaveCSS('text-decoration-line', 'none');
		await expect(blocked).toHaveCSS('cursor', 'text');

		const blockedColor = await blocked.evaluate((el) => getComputedStyle(el).color);
		const realColor = await page
			.locator('a.md-link-content', { hasText: 'Example' })
			.evaluate((el) => getComputedStyle(el).color);
		expect(blockedColor).not.toBe(realColor);

		// The autolink form is just as inert, in the same grey.
		const blockedAuto = page.locator('span.md-autolink.md-link-blocked');
		await expect(blockedAuto).toHaveCSS('text-decoration-line', 'none');
		await expect(blockedAuto).toHaveCSS('color', blockedColor);

		// Holding the modifier must not turn the blocked span into a pointer.
		await editor.focusBlockEnd(0);
		await page.keyboard.down('ControlOrMeta');
		await expect(editor.editorContainer).toHaveAttribute('data-mod-active', '');
		await expect(blocked).toHaveCSS('cursor', 'text');
		await page.keyboard.up('ControlOrMeta');
	});
});
