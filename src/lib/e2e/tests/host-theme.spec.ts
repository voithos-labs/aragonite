import { type Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { gotoReady } from '../goto-ready';

// `/test/host-theme` feeds the editor from a page wrapper with no `.aragonite-editor-theme`, so
// the app's own colour tokens must reach the editor's text on their own (G4.6d). Only a real
// browser has computed colours and `:where()` specificity to answer it.
// Requirements: e2e/requirements/host-theme.md.

const editorRoot = (page: Page) => page.locator('.editor');

function tokenOn(page: Page, selector: string, token: string): Promise<string> {
	return page
		.locator(selector)
		.evaluate((el: Element, name) => getComputedStyle(el).getPropertyValue(name).trim(), token);
}

const accentToken = (page: Page, selector = '.editor') => tokenOn(page, selector, '--color-accent');

function colorOf(page: Page, selector: string): Promise<string> {
	return page
		.locator(selector)
		.first()
		.evaluate((el: Element) => getComputedStyle(el).color);
}

/**
 * Mod+A twice selects whole blocks, which paint a full-bleed `.selection-overlay-middle` rather
 * than an endpoint sliver whose rect can be empty at a boundary.
 */
async function selectWholeDocument(page: Page): Promise<void> {
	// A held range's paint takes the click, which puts the caret where it lands, as the text would.
	await page.locator('.editor [contenteditable="true"]').first().click({ force: true });
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('ControlOrMeta+a');
	await expect(page.locator('.selection-overlay-middle').first()).toBeVisible();
}

/** The tint the wrapper's own selection colour produces, measured rather than written out. */
function washFromWrapper(page: Page, percent: number): Promise<string> {
	return page.evaluate((pct) => {
		const wrapper = document.querySelector('.host-page') as HTMLElement;
		const base = getComputedStyle(wrapper).getPropertyValue('--color-selection').trim();
		const probe = document.createElement('div');
		wrapper.appendChild(probe);
		probe.style.backgroundColor = `color-mix(in srgb, ${base} ${pct}%, transparent)`;
		const used = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return used;
	}, percent);
}

const overlayBackground = (page: Page) =>
	page
		.locator('.selection-overlay-middle')
		.first()
		.evaluate((el: Element) => getComputedStyle(el).backgroundColor);

test.describe('/test/host-theme', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/host-theme');
	});

	test('the route carries no opt-in theme class anywhere', async ({ page }) => {
		await expect(page.locator('.aragonite-editor-theme')).toHaveCount(0);
	});

	test('the wrapper supplies the UI font the page chrome reads', async ({ page }) => {
		// A wrapper value equal to the app stylesheet's would prove nothing: the editor would
		// show the same font with the wrapper declaring none.
		const wrapper = await tokenOn(page, '.host-page', '--font-ui');
		expect(wrapper).not.toBe(await tokenOn(page, 'html', '--font-ui'));
		expect(
			await page.locator('.hero-title').evaluate((el: Element) => getComputedStyle(el).fontFamily)
		).toBe(wrapper);
	});

	test('picking an accent moves the token on the editor root to the host wrapper value', async ({
		page
	}) => {
		const before = await accentToken(page);
		// A default declared on the editor would beat the app's inherited value and hold the theme's
		// green, so this compares against the wrapper rather than a fixed colour.
		await page.getByLabel('Accent', { exact: true }).selectOption('copper');

		const after = await accentToken(page);
		expect(after).not.toBe(before);
		expect(after).toBe(await accentToken(page, '.host-page'));

		await page.getByLabel('Accent', { exact: true }).selectOption('default');
		expect(await accentToken(page)).toBe(before);
	});

	test('picking an accent repaints the editor surfaces that read it', async ({ page }) => {
		const body = await colorOf(page, '.paragraph-block');
		const before = {
			link: await colorOf(page, 'a.md-link-content'),
			footnote: await colorOf(page, '.footnote-ref')
		};
		expect(before.link).not.toBe(body);
		expect(before.footnote).toBe(before.link);

		await page.getByLabel('Accent', { exact: true }).selectOption('copper');

		const after = {
			link: await colorOf(page, 'a.md-link-content'),
			footnote: await colorOf(page, '.footnote-ref')
		};
		expect(after.link).not.toBe(before.link);
		expect(after.footnote).toBe(after.link);
		expect(await colorOf(page, '.paragraph-block')).toBe(body);
	});

	test('a host-declared selection base reaches the painted selection overlay', async ({ page }) => {
		await selectWholeDocument(page);
		const slate = await overlayBackground(page);
		expect(slate).toBe(await washFromWrapper(page, 30));

		// Proves something without naming a colour: an overlay held at the editor's own blue
		// would show that same blue under an app whose selection colour is copper.
		await page.getByLabel('Theme', { exact: true }).selectOption('warm-dark');
		await selectWholeDocument(page);
		const warm = await overlayBackground(page);
		expect(warm).not.toBe(slate);
		expect(warm).toBe(await washFromWrapper(page, 30));
	});

	test('accent and theme are independent axes', async ({ page }) => {
		await page.getByLabel('Accent', { exact: true }).selectOption('teal');
		const dark = await accentToken(page);

		// Each preset holds a colour per mode, so the same choice gives a different value once
		// the app switches palettes: the choice survives, the colour follows the mode.
		await page.getByLabel('Theme', { exact: true }).selectOption('paper-light');
		await expect(editorRoot(page)).toHaveAttribute('data-editor-theme', 'light');
		expect(await accentToken(page)).not.toBe(dark);
	});
});

// The built-in palette's page ground per mode, which the find bar and the menus paint on.
const PALETTE_BG = { light: 'rgb(223, 221, 215)', dark: 'rgb(44, 44, 42)' };

const HOST_COLORS = [
	'--color-bg',
	'--color-surface',
	'--color-border',
	'--color-text-primary',
	'--color-text-secondary',
	'--color-ui-dulled',
	'--color-ui-muted',
	'--color-accent',
	'--color-error',
	'--color-selection'
];

const background = (page: Page, selector: string) =>
	page
		.locator(selector)
		.first()
		.evaluate((el: Element) => getComputedStyle(el).backgroundColor);

async function openFindBar(page: Page): Promise<void> {
	// A held range's paint takes the click, which puts the caret where it lands, as the text would.
	await page.locator('.editor [contenteditable="true"]').first().click({ force: true });
	await page.keyboard.press('ControlOrMeta+f');
	await expect(page.getByRole('textbox', { name: 'Find' })).toBeVisible();
}

async function openBlockMenu(page: Page): Promise<void> {
	await page.locator('.editor .paragraph-block').first().click({ button: 'right' });
	await expect(page.getByRole('menu').first()).toBeVisible();
}

const pickTheme = (page: Page, key: string) =>
	page.getByLabel('Theme', { exact: true }).selectOption(key);

test.describe('/test/host-theme: a host that declares no colors', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/host-theme');
	});

	for (const mode of ['light', 'dark'] as const) {
		test(`theme="${mode}" paints the find bar and the block menu in the ${mode} palette`, async ({
			page
		}) => {
			await pickTheme(page, `bare-${mode}`);
			await openFindBar(page);
			expect(await background(page, '.search-bar')).toBe(PALETTE_BG[mode]);
			await openBlockMenu(page);
			expect(await background(page, '[role="menu"]')).toBe(PALETTE_BG[mode]);
		});
	}

	test("the editor's body text keeps the page's own color", async ({ page }) => {
		await pickTheme(page, 'bare-dark');
		// The page paints its text with a plain color, not a token; the editor takes that one.
		expect(await colorOf(page, '.editor')).toBe(await colorOf(page, '.host-page'));
	});

	test('a live theme switch repaints the open find bar', async ({ page }) => {
		await pickTheme(page, 'bare-light');
		await openFindBar(page);
		expect(await background(page, '.search-bar')).toBe(PALETTE_BG.light);
		await pickTheme(page, 'bare-dark');
		await expect.poll(() => background(page, '.search-bar')).toBe(PALETTE_BG.dark);
	});
});

test.describe('/test/host-theme: a host that declares every color', () => {
	for (const key of ['slate-dark', 'paper-light']) {
		test(`inside the editor every host color is the host's own (${key})`, async ({ page }) => {
			await gotoReady(page, '/test/host-theme');
			await pickTheme(page, key);
			for (const token of HOST_COLORS) {
				expect(await tokenOn(page, '.editor > .block-list', token), token).toBe(
					await tokenOn(page, '.host-page', token)
				);
			}
		});
	}
});

test.describe('/test/host-theme: a find bar moved into an anchor', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/host-theme?searchAnchor=on');
	});

	test('a find bar moved into an anchor follows the theme prop too', async ({ page }) => {
		await pickTheme(page, 'bare-light');
		await openFindBar(page);
		const anchored = '[data-testid="search-anchor"] .search-bar';
		expect(await background(page, anchored)).toBe(PALETTE_BG.light);
		await pickTheme(page, 'bare-dark');
		await expect.poll(() => background(page, anchored)).toBe(PALETTE_BG.dark);
	});
});
