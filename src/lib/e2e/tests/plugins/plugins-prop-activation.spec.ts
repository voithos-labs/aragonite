import { test, expect } from '../../fixtures';
import { type Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { createClipboardArm } from '../../clipboard-arm';
import { edgeKey, extendKey } from '../../platform-keys';

type Pane = 'listing' | 'notListing';

/** The harness route's read-only bridge over what each editor did with a chord. */
interface ActivationHandle {
	reserved(pane: Pane): string[];
	/** One entry per real keystroke: what each instance answered for that key. */
	claims(): { listing: boolean; notListing: boolean }[];
	/** Whether the pane's tree reloads as itself in that editor's own grammar. */
	converged(pane: Pane): boolean;
	/** The pane's document as Markdown. */
	source(pane: Pane): string;
}

const convergedIn = (page: Page, pane: Pane) =>
	page.evaluate(
		(p) => (window as unknown as { __activation: ActivationHandle }).__activation.converged(p),
		pane
	);

const sourceOf = (page: Page, pane: Pane) =>
	page.evaluate(
		(p) => (window as unknown as { __activation: ActivationHandle }).__activation.source(p),
		pane
	);

// Two editors over one seed: the first lists the parrot kind and the block-badge decoration
// source, the second neither; the definitions are process-wide, so the `plugins` prop decides.
test.describe('the plugins prop is the enablement set', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/plugins/activation');
	});

	// Both editors only load here and nothing writes, so the rows share one page.
	test('the listing editor resolves what it lists, and both trees reload as themselves', async ({
		page
	}) => {
		await test.step('the listing editor renders the plugin component and its decorations', async () => {
			const pane = page.getByTestId('editor-listing');
			await expect(pane.locator('[data-block-kind="parrot/parrot"] .parrot-block')).toBeVisible();
			await expect(pane.locator('[data-block-kind="parrot/parrot"] .raw-block')).toHaveCount(0);
			await expect(pane.locator('[data-block-kind="heading"] .badge-h')).toHaveCount(1);
		});

		await test.step('both trees reload as themselves in their own grammar', async () => {
			expect(await convergedIn(page, 'listing')).toBe(true);
			expect(await convergedIn(page, 'notListing')).toBe(true);
		});

		await test.step('built-ins are untouched: both editors render their heading and body', async () => {
			for (const testId of ['editor-listing', 'editor-not-listing']) {
				const pane = page.getByTestId(testId);
				await expect(pane.locator('[data-block-kind="heading"]')).toHaveCount(1);
				await expect(pane.locator('[data-block-kind="paragraph"]').last()).toHaveText('Body');
			}
		});
	});

	// Inline syntax, widgets and directive names reach only the editor that lists the plugin.
	test('the editor that did not list a plugin reads its syntax as prose', async ({ page }) => {
		await test.step('reads the unlisted syntax as the prose it is', async () => {
			const pane = page.getByTestId('editor-not-listing');
			await expect(pane.locator('[data-block-kind="parrot/parrot"]')).toHaveCount(0);
			await expect(pane.locator('[data-block-kind="paragraph"]').first()).toHaveText(
				/%%parrot party responsibly/
			);
		});

		await test.step('an unlisted inline plugin leaves its shortcode as text', async () => {
			const listed = page.getByTestId('editor-listing').locator('[data-block-kind="heading"]');
			const unlisted = page
				.getByTestId('editor-not-listing')
				.locator('[data-block-kind="heading"]');
			await expect(listed.locator('.md-emoji-widget')).toHaveCount(1);
			await expect(unlisted.locator('.md-emoji-widget')).toHaveCount(0);
			await expect(unlisted).toHaveText(/Heading :smile:/);
		});

		await test.step('an editor listing no colon type reads `:::note` as a paragraph', async () => {
			const listed = page.getByTestId('editor-listing');
			const unlisted = page.getByTestId('editor-not-listing');
			await expect(listed.locator('[data-block-kind="admonitions/admonition"]')).toHaveCount(1);
			await expect(unlisted.locator('[data-block-kind="admonitions/admonition"]')).toHaveCount(0);
			await expect(unlisted.locator('[data-block-kind="directiveContainer"]')).toHaveCount(0);
			await expect(
				unlisted.locator('[data-block-kind="paragraph"]').filter({ hasText: /^:::note$/ })
			).toHaveCount(1);
		});

		// The unlisted editor hands the badge plugin no context, so its decoration source never
		// registers here; `plugin-editor-context.test.ts` pins that the hook itself never runs.
		await test.step('attaches no decoration source from a plugin it did not list', async () => {
			await expect(page.getByTestId('editor-not-listing').locator('.badge-h')).toHaveCount(0);
		});
	});

	test('Enter before the unlisted fence leaves it prose that reloads as itself', async ({
		page
	}) => {
		const pane = page.getByTestId('editor-not-listing');
		await pane.getByText('%%parrot party responsibly').click();
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('Enter');

		// The new empty paragraph, the parrot bytes, the note's three lines, the dollars and `Body`.
		await expect(pane.locator('[data-block-kind="paragraph"]')).toHaveCount(7);
		await expect(pane.locator('[data-block-kind="parrot/parrot"]')).toHaveCount(0);
		expect(await convergedIn(page, 'notListing')).toBe(true);
	});

	test('bold over dollars the editor draws as text wraps them in one run', async ({ page }) => {
		const pane = page.getByTestId('editor-not-listing');
		await pane.locator('[data-block-kind="paragraph"]').filter({ hasText: '$' }).click();
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press(extendKey('lineEnd'));
		await page.keyboard.press('ControlOrMeta+b');

		await expect.poll(() => sourceOf(page, 'notListing')).toContain('\n\n**$x$**\n\n');
		expect(await convergedIn(page, 'notListing')).toBe(true);
	});

	// The fixture fails at teardown on any dev invariant, so passing is the no-warning check.
	test('Enter after the unlisted note body commits without an invariant', async ({ page }) => {
		const pane = page.getByTestId('editor-not-listing');
		await pane.getByText('Tip', { exact: true }).click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('Enter');
		await page.keyboard.type('Z');

		await expect(
			pane.locator('[data-block-kind="paragraph"]').filter({ hasText: /^Z$/ })
		).toHaveCount(1);
		await expect(pane.locator('[data-block-kind="directiveContainer"]')).toHaveCount(0);
		expect(await convergedIn(page, 'notListing')).toBe(true);
	});
});

// Each pane omits what the other lists: `editor-not-listing` lists `chord-count`, whose command's
// chord the parrot pane never asked for, and the parrot pane owns `%%parrot`.
test.describe('activation scopes the chord and the paste grammar', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/plugins/activation');
	});

	// The chord must reach the app around an editor that never listed the plugin, not die there.
	test("only the editor that listed the plugin claims its command's chord", async ({ page }) => {
		const reserved = await page.evaluate(() => {
			const door = (window as unknown as { __activation: ActivationHandle }).__activation;
			return {
				owner: door.reserved('notListing').includes('Mod+Shift+S'),
				other: door.reserved('listing').includes('Mod+Shift+S')
			};
		});
		expect(reserved).toEqual({ owner: true, other: false });

		await page
			.getByTestId('editor-not-listing')
			.locator('[data-block-kind="paragraph"]')
			.last()
			.click();
		await page.keyboard.press('ControlOrMeta+Shift+S');

		const answers = await page.evaluate(() =>
			(window as unknown as { __activation: ActivationHandle }).__activation.claims()
		);
		expect(answers.at(-1)).toEqual({ listing: false, notListing: true });
	});

	// The clipboard parses in the pasting editor's grammar, so `%%parrot` stays prose where no parrot
	// component exists.
	test('pasted plugin syntax lands as prose in the editor that omits the plugin', async ({
		page
	}) => {
		const pane = page.getByTestId('editor-not-listing');
		const body = pane.locator('[data-block-kind="paragraph"]').last();
		await body.click();
		await page.keyboard.press(edgeKey('lineEnd'));

		const clipboard = createClipboardArm(page);
		await clipboard.seed('%%parrot dance\n');
		await clipboard.paste();

		await expect(body).toHaveText(/%%parrot dance/);
		await expect(pane.locator('[data-block-kind="parrot/parrot"]')).toHaveCount(0);
	});
});
