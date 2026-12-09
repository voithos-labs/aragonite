import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';
import { isMacOS } from '../../platform-keys';

/**
 * The event a follow widget's `follow` gets (requirements/plugins/widget-follow-event.md): the
 * `@home` chip of `routes/test/plugins/follow-keys`, whose `follow` records each event's type, the
 * modifiers held and the class of the element it was aimed at.
 */

const CHIP = '.follow-chip';
const NAME = '.follow-chip-name';

const events = (page: Page): Promise<string[]> =>
	page.evaluate(() => (window as { __chipEvents?: string[] }).__chipEvents ?? []);

test.describe("the event a follow widget's follow gets", () => {
	let ep: PluginsPage;

	test.beforeEach(async ({ page }) => {
		ep = new PluginsPage(page);
		await ep.gotoPlugins('follow-keys');
		await expect(page.locator(CHIP)).toContainText('home');
	});

	test("a Shift-click on the chip's name arrives with Shift, aimed at the name", async ({
		page
	}) => {
		await ep.setPresentationMode('live');
		await page.locator(NAME).click({ modifiers: ['Shift'] });
		expect(await events(page)).toEqual(['click+shift on follow-chip-name']);
	});

	test('Enter on the focused chip arrives as its keydown', async ({ page }) => {
		await ep.setPresentationMode('reading');
		await page.locator(CHIP).focus();
		await page.keyboard.press('Enter');
		expect(await events(page)).toEqual(['keydown on follow-chip']);
	});

	test('a Ctrl or Cmd-click under the modifier link click arrives with it', async ({ page }) => {
		await page.getByTestId('link-click-toggle').click();
		await ep.setPresentationMode('live');
		await page.locator(NAME).click({ modifiers: ['ControlOrMeta'] });
		expect(await events(page)).toEqual([`click+${isMacOS ? 'meta' : 'ctrl'} on follow-chip-name`]);
	});
});
