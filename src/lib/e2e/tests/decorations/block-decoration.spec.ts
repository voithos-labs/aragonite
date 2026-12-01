import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';

/**
 * Block-level decorations (requirements/decorations/block-decoration.md). BlockHost puts the
 * source's class and attributes on the block's own div and mounts the badge widget as its
 * first child.
 */

const HOST = "[data-block-path='[0]']";

test.describe('block decorations', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('class and attrs land on the block host div', async ({ page }) => {
		await editor.loadContent('hello world\n');
		await page.evaluate(() => {
			(window as any).__test.docPaint.add({
				name: 'e2e-block',
				provide: () => [
					{ type: 'block', path: [0], class: 'e2e-block-dec', attrs: { 'data-e2e-flag': 'on' } }
				]
			});
		});

		const host = page.locator(`${HOST}.e2e-block-dec`);
		await expect(host).toHaveCount(1);
		await expect(host).toHaveAttribute('data-e2e-flag', 'on');
	});

	test('a DOM badge view mounts as the host first child, non-editable', async ({ page }) => {
		await editor.loadContent('badged block\n');
		await page.evaluate(() => {
			(window as any).__test.docPaint.add({
				name: 'e2e-badge',
				provide: () => [
					{
						type: 'block',
						path: [0],
						badge: {
							view: (target: HTMLElement) => {
								const el = document.createElement('span');
								el.className = 'e2e-badge-content';
								el.textContent = '⚑';
								target.append(el);
								return {};
							}
						}
					}
				]
			});
		});

		const badge = page.locator(`${HOST} > .decoration-badge`);
		await expect(badge).toHaveCount(1);
		await expect(badge).toHaveAttribute('contenteditable', 'false');
		await expect(badge.locator('.e2e-badge-content')).toHaveCount(1);
		const isFirstChild = await page.evaluate((host) => {
			const el = document.querySelector(host);
			return el?.firstElementChild?.classList.contains('decoration-badge') ?? false;
		}, HOST);
		expect(isFirstChild).toBe(true);
	});

	test('invalidating with changed class and attrs swaps them cleanly', async ({ page }) => {
		await editor.loadContent('swap me\n');
		await page.evaluate(() => {
			(window as any).__test._blockDecPhase = 0;
			(window as any).__test.docPaint.add({
				name: 'e2e-swap',
				provide: () =>
					(window as any).__test._blockDecPhase === 0
						? [{ type: 'block', path: [0], class: 'e2e-old', attrs: { 'data-e2e-old': '1' } }]
						: [{ type: 'block', path: [0], class: 'e2e-new', attrs: { 'data-e2e-new': '1' } }]
			});
		});
		await expect(page.locator(`${HOST}.e2e-old[data-e2e-old='1']`)).toHaveCount(1);

		await page.evaluate(() => {
			(window as any).__test._blockDecPhase = 1;
			(window as any).__test.docPaint.repaint('e2e-swap');
		});
		await expect(page.locator(`${HOST}.e2e-new[data-e2e-new='1']`)).toHaveCount(1);
		await expect(page.locator(`${HOST}.e2e-old`)).toHaveCount(0);
		await expect(page.locator(`${HOST}[data-e2e-old]`)).toHaveCount(0);
	});

	test('disposing the source removes class, attrs, and badge', async ({ page }) => {
		await editor.loadContent('bye\n');
		await page.evaluate(() => {
			(window as any).__test.docPaint.add({
				name: 'e2e-gone',
				provide: () => [
					{
						type: 'block',
						path: [0],
						class: 'e2e-gone',
						attrs: { 'data-e2e-gone': '1' },
						badge: {
							view: (target: HTMLElement) => {
								target.append(document.createElement('span'));
								return {};
							}
						}
					}
				]
			});
		});
		await expect(page.locator(`${HOST}.e2e-gone`)).toHaveCount(1);
		await expect(page.locator(`${HOST} > .decoration-badge`)).toHaveCount(1);

		await page.evaluate(() => (window as any).__test.docPaint.drop('e2e-gone'));
		await expect(page.locator(`${HOST}.e2e-gone`)).toHaveCount(0);
		await expect(page.locator(`${HOST}[data-e2e-gone]`)).toHaveCount(0);
		await expect(page.locator(`${HOST} > .decoration-badge`)).toHaveCount(0);
	});

	// Refusing the attribute warns, so this group declares that warning tag: dropping the
	// decoration with no word about it would be the defect.
	test.describe('a reserved attribute name', () => {
		test.use({ expectWarns: ['decorations'] });

		test('is refused, the rest still land', async ({ page }) => {
			await editor.loadContent('reserved\n');
			await page.evaluate(() => {
				(window as any).__test.docPaint.add({
					name: 'e2e-reserved',
					provide: () => [
						{
							type: 'block',
							path: [0],
							class: 'e2e-reserved',
							attrs: { 'data-content-empty': '', 'data-e2e-kept': '1' }
						}
					]
				});
			});

			await expect(page.locator(`${HOST}.e2e-reserved[data-e2e-kept='1']`)).toHaveCount(1);
			await expect(page.locator(`${HOST}[data-content-empty]`)).toHaveCount(0);
		});
	});

	test('a badged block still types and splits normally', async ({ page }) => {
		await editor.loadContent('hello\n');
		await page.evaluate(() => {
			(window as any).__test.docPaint.add({
				name: 'e2e-edit',
				provide: () => [
					{
						type: 'block',
						path: [0],
						class: 'e2e-edit',
						badge: {
							view: (target: HTMLElement) => {
								target.append(document.createElement('span'));
								return {};
							}
						}
					}
				]
			});
		});
		await expect(page.locator(`${HOST} > .decoration-badge`)).toHaveCount(1);

		await editor.focusBlockEnd(0);
		await editor.typeText(' there');
		await expect
			.poll(() => page.evaluate(() => (window as any).__test.getSource()))
			.toContain('hello there');

		await page.keyboard.press('Enter');
		await editor.typeText('below');
		await expect
			.poll(() => page.evaluate(() => (window as any).__test.getSource()))
			.toContain('below');
		expect(await editor.getDomBlockCount()).toBe(2);
	});
});

test.describe('block decorations in live mode', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
	});

	// Independent of the refusal above: the CSS rule reads the same element its JavaScript
	// counterpart does, so the attribute on the outer block div paints nothing.
	test('a content-empty mark on the host paints no marker under live', async ({ page }) => {
		await editor.loadContent('# heading\n');
		const marker = page.locator(`${HOST} .md-marker`).first();
		await expect(marker).toHaveCSS('display', 'none');

		await page.evaluate((host) => {
			document.querySelector(host)?.setAttribute('data-content-empty', '');
		}, HOST);

		await expect(marker).toHaveCSS('display', 'none');
	});
});
