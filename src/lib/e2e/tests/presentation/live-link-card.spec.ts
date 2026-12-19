import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import type { EditorPage } from '../../editor-page';
import { enterPresentationMode, landAt } from './helpers';
import { CARD, TEXT_FIELD, URL_FIELD, clickLink, editUrl, openCardOn } from './link-card-helpers';
import { findInput } from '../search/helpers';
import { textRunEnd, textRunStart } from '../../text-runs';
import { freezeInPageClock, deferImage } from '../../page-probes';
import { edgeKey, extendKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';

// The anchored panel that stands in for the destination live mode hides. The chord's create
// half lives in `live-link-card-create.spec.ts`, and what it consumes in
// `live-link-card-chord.spec.ts`.
// Requirements: e2e/requirements/presentation/live-link-card.md.

const DOC = [
	'Visit [example](https://example.com) now',
	'',
	'Click [danger](javascript:alert(1)) here',
	'',
	'See <https://commonmark.org> too',
	'',
	'Read [docs][ref] later',
	'',
	'[ref]: https://example.com/docs'
].join('\n');

/** Step the caret up to the start of an earlier block with arrows alone: a click there would
 *  dismiss the card before the edit could land. */
async function stepToBlockStart(ep: EditorPage, page: Page, index: number): Promise<void> {
	for (let i = 0; i < 12; i++) {
		const focus = (await ep.bridge.getSelectionPaths())?.focus;
		if (focus?.path.join() === String(index)) {
			await page.keyboard.press(edgeKey('lineStart'));
			return;
		}
		await page.keyboard.press('ArrowUp');
		await ep.waitForRenderFlush();
	}
	throw new Error(`stepToBlockStart: never reached block ${index}`);
}

test.describe('live-mode link card', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = await enterPresentationMode(page, 'live', DOC);
	});

	test('a click on a link opens an anchored dialog holding the hidden destination', async ({
		page
	}) => {
		await openCardOn(ep, page, 'example');

		const card = page.locator(CARD);
		await expect(card).toHaveAttribute('role', 'dialog');
		await expect(card).toHaveAttribute('aria-label', /link/i);
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com');

		// Anchored to the link's own box, not to a page corner.
		const linkBox = (await page.locator('a.md-link-content').first().boundingBox())!;
		const cardBox = (await card.boundingBox())!;
		expect(cardBox.y).toBeGreaterThanOrEqual(linkBox.y);
		expect(Math.abs(cardBox.x - linkBox.x)).toBeLessThan(60);
	});

	test('a drag-select inside the link keeps the selection and opens no card', async ({ page }) => {
		// The drag spans the whole word: a half-word drag sits on a font-metric edge and can collapse
		// to a caret on one machine while passing on another.
		const from = await textRunStart(page, 'example');
		const to = await textRunEnd(page, 'example');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 4 });
		await page.mouse.up();
		await ep.waitForRenderFlush();

		await expect(page.locator(CARD)).toHaveCount(0);
		expect(await page.evaluate(() => window.getSelection()?.isCollapsed)).toBe(false);
	});

	test('a blocked-scheme link renders as a span and still opens the card', async ({ page }) => {
		await expect(page.locator('span.md-link-blocked')).toHaveCount(1);
		await openCardOn(ep, page, 'danger');
		await expect(page.locator(URL_FIELD)).toHaveValue('javascript:alert(1)');
	});

	test('an autolink opens its card, its URL in both fields', async ({ page }) => {
		await expect(page.locator('a.md-autolink')).toHaveCount(1);
		await openCardOn(ep, page, 'commonmark');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://commonmark.org');
		await expect(page.locator(TEXT_FIELD)).toHaveValue('https://commonmark.org');
	});

	test('the opening click leaves the caret in the document, so link text stays editable', async ({
		page
	}) => {
		await openCardOn(ep, page, 'example');

		expect((await ep.bridge.getSelectionPaths())?.focus.path).toEqual([0]);
		await landAt(ep, page, 11);
		await page.keyboard.type('!');
		await ep.bridge.waitForSourceMatches(/\[exam!ple\]/);
	});

	test('Enter rewrites only the destination, as one undo entry', async ({ page }) => {
		await openCardOn(ep, page, 'example');

		await editUrl(page, 'https://elsewhere.test/x');
		await page.keyboard.press('Enter');

		await ep.bridge.waitForSourceContains('[example](https://elsewhere.test/x)');
		await expect(page.locator(CARD)).toHaveCount(0);
		expect(await ep.bridge.getSource()).toContain('Visit [example](https://elsewhere.test/x) now');

		// The caret comes back to the construct, not to the block's start: `Visit ` is 6 bytes.
		await expect
			.poll(async () => (await ep.bridge.getSelectionPaths())?.focus)
			.toEqual({
				path: [0],
				offset: 6
			});

		await ep.undo();
		await ep.bridge.waitForSourceContains('[example](https://example.com)');
	});

	// An open card holds a copy of the destination, and the document can move past it while it is
	// open.
	test('an undo taken while the card is open re-seeds it, so Enter commits nothing stale', async ({
		page
	}) => {
		await openCardOn(ep, page, 'example');
		await editUrl(page, 'https://committed.test/1');
		await page.keyboard.press('Enter');
		await ep.bridge.waitForSourceContains('https://committed.test/1');

		// Reopen on the same link: same path and construct start, so nothing forces a remount.
		await openCardOn(ep, page, 'example');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://committed.test/1');

		// The caret is still the document's while the card is open, so this undo is a real one.
		await ep.undo();
		await ep.bridge.waitForSourceContains('[example](https://example.com)');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com');

		// Enter over the reloaded draft must not put the undone bytes back.
		await clickInPlace(page.locator(URL_FIELD));
		await page.keyboard.press('Enter');
		// The card's URL field is its own input, outside every editable element.
		await ep.waitForNoSourceMutation();
		expect(await ep.bridge.getSource()).toContain('[example](https://example.com)');
	});

	test('Escape writes nothing and puts the caret back where the click placed it', async ({
		page
	}) => {
		const before = await ep.bridge.getSource();
		await openCardOn(ep, page, 'example');
		const seated = (await ep.bridge.getSelectionPaths())!.focus;
		await editUrl(page, 'https://never.test');

		await page.keyboard.press('Escape');

		await expect(page.locator(CARD)).toHaveCount(0);
		// The card's URL field is its own input, outside every editable element.
		await ep.waitForNoSourceMutation();
		expect(await ep.bridge.getSource()).toBe(before);
		await expect.poll(async () => (await ep.bridge.getSelectionPaths())?.focus).toEqual(seated);
	});

	test('remove-link leaves the text the reader was already seeing', async ({ page }) => {
		await openCardOn(ep, page, 'example');

		await clickInPlace(page.getByRole('button', { name: 'Remove link' }));

		await ep.bridge.waitForSourceContains('Visit example now');
		expect(await ep.bridge.getSource()).not.toContain('[example]');
	});

	test('an edit landing elsewhere re-anchors the card instead of stranding it', async ({
		page
	}) => {
		await openCardOn(ep, page, 'docs');
		const beforeBox = (await page.locator(CARD).boundingBox())!;

		// The caret stays the document's while the card is open, so a block above the link is reachable
		// by keyboard with no dismissing click; typing there moves the link down under the open card.
		await stepToBlockStart(ep, page, 0);
		await ep.typeText('padding words '.repeat(60));
		await ep.waitForRenderFlush();

		await expect(page.locator(CARD)).toBeVisible();
		await expect
			.poll(async () => (await page.locator(CARD).boundingBox())!.y)
			.toBeGreaterThan(beforeBox.y);
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com/docs');
	});

	test('the card re-anchors at each key, with no wait for the typing pause', async ({ page }) => {
		await openCardOn(ep, page, 'docs');
		const beforeBox = (await page.locator(CARD).boundingBox())!;

		await stepToBlockStart(ep, page, 0);
		await freezeInPageClock(page);
		await ep.typeText('padding words '.repeat(60));

		await expect
			.poll(async () => (await page.locator(CARD).boundingBox())!.y)
			.toBeGreaterThan(beforeBox.y);
	});

	test('the card keeps its distance from the link through an undo and a redo', async ({ page }) => {
		await openCardOn(ep, page, 'docs');
		const link = page.locator('a.md-link-content', { hasText: 'docs' });
		const gap = async () =>
			(await page.locator(CARD).boundingBox())!.y - (await link.boundingBox())!.y;
		const before = await gap();
		await stepToBlockStart(ep, page, 0);
		await ep.typeText('padding words '.repeat(60));
		await ep.waitForRenderFlush();

		await ep.undo();
		await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThan(2);
		await ep.redo();
		await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThan(2);
	});

	test('a reference link’s URL edit inlines the destination and leaves the definition alone', async ({
		page
	}) => {
		await openCardOn(ep, page, 'docs');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com/docs');

		await editUrl(page, 'https://example.com/new');
		await page.keyboard.press('Enter');

		await ep.bridge.waitForSourceContains('Read [docs](https://example.com/new) later');
		expect(await ep.bridge.getSource()).toContain('[ref]: https://example.com/docs');
	});

	test('a press outside closes the card without writing', async ({ page }) => {
		const before = await ep.bridge.getSource();
		await openCardOn(ep, page, 'example');

		await ep.clickBlock(2);

		await expect(page.locator(CARD)).toHaveCount(0);
		// A click outside the card, not a keystroke.
		await ep.waitForNoSourceMutation();
		expect(await ep.bridge.getSource()).toBe(before);
	});

	test('open-link goes through the url policy, which refuses a blocked scheme', async ({
		context,
		page
	}) => {
		let popupFired = false;
		context.on('page', () => {
			popupFired = true;
		});
		await openCardOn(ep, page, 'danger');

		// Disabled rather than inert on click: the draft goes through the render path's href check, and
		// a blocked scheme resolves to nothing. The card still opens, so the URL can be repaired.
		const open = page.getByRole('button', { name: 'Open link' });
		await expect(open).toBeDisabled();
		await clickInPlace(open);

		// 200ms, because a popup that never opens leaves no state to wait on.
		await page.waitForTimeout(200);
		expect(popupFired).toBe(false);
	});

	test('Mod+K with the caret inside a link enters the card, field focused', async ({ page }) => {
		// A click puts the caret in the link's text; the chord is what moves focus into the card.
		await clickLink(ep, page, 'example');
		await page.keyboard.press('Escape');
		await expect(page.locator(CARD)).toHaveCount(0);

		await page.keyboard.press('ControlOrMeta+k');

		await expect(page.locator(CARD)).toBeVisible();
		await expect(page.locator(URL_FIELD)).toBeFocused();
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com');
	});

	test('an entered card commits on Enter and hands the caret back', async ({ page }) => {
		await clickLink(ep, page, 'example');
		await page.keyboard.press('Escape');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeFocused();

		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.type('https://chord.test/x');
		await page.keyboard.press('Enter');

		await ep.bridge.waitForSourceContains('[example](https://chord.test/x)');
		await expect(page.locator(CARD)).toHaveCount(0);
		await expect
			.poll(async () => (await ep.bridge.getSelectionPaths())?.focus)
			.toEqual({
				path: [0],
				offset: 6
			});
	});

	test('Escape from an entered card puts the caret back where it was', async ({ page }) => {
		await clickLink(ep, page, 'example');
		await page.keyboard.press('Escape');
		const seated = (await ep.bridge.getSelectionPaths())!.focus;
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeFocused();

		await page.keyboard.press('Escape');

		await expect(page.locator(CARD)).toHaveCount(0);
		await expect.poll(async () => (await ep.bridge.getSelectionPaths())?.focus).toEqual(seated);
	});

	// A selection is what creates a link; whether a collapsed caret should write an empty
	// `[](url)` is a separate decision, so doing nothing here is about the caret alone.
	test('Mod+K at a collapsed caret outside every link stays a no-op', async ({ page }) => {
		const before = await ep.bridge.getSource();
		await ep.clickBlock(2);

		await ep.pressDeclined('ControlOrMeta+k');

		await expect(page.locator(CARD)).toHaveCount(0);
		expect(await ep.bridge.getSource()).toBe(before);
	});

	test('text typed before the link keeps the card on it', async ({ page }) => {
		await openCardOn(ep, page, 'example');
		await page.keyboard.press(edgeKey('lineStart'));
		await ep.typeText('Z');
		await ep.bridge.waitForSourceContains('ZVisit [example]');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://example.com');
	});

	// A target left set would bring the card back the moment an undo made the construct resolve
	// again, still holding the earlier draft.
	test("a card closed by a write over its link's start stays closed through the undo", async ({
		page
	}) => {
		await openCardOn(ep, page, 'example');
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press(extendKey('lineEnd'));
		await ep.typeText('Z');
		await ep.bridge.waitForSourceNotContains('[example]');
		await expect(page.locator(CARD)).toHaveCount(0);

		await ep.undo();

		await ep.bridge.waitForSourceContains('Visit [example]');
		await expect(page.locator(CARD)).toHaveCount(0);
	});

	// One saved caret per consumer: a card opened over an open search bar must not overwrite the
	// caret from before the search, or closing the bar leaves the user at the link instead.
	test('a card opened over the search bar leaves the pre-search caret alone', async ({ page }) => {
		await ep.clickBlock(2);
		await page.keyboard.press(edgeKey('lineStart'));
		const preSearch = (await ep.bridge.getSelectionPaths())!.focus;

		await page.keyboard.press('ControlOrMeta+f');
		await expect(findInput(page)).toBeFocused();
		await page.keyboard.type('later');

		await openCardOn(ep, page, 'example');
		expect((await ep.bridge.getSelectionPaths())?.focus.path).toEqual([0]);

		// One Escape: the card closes without taking the key, since it holds no focus, and closing
		// the bar restores the caret it saved.
		await page.keyboard.press('Escape');
		await expect(findInput(page)).toHaveCount(0);

		await expect.poll(async () => (await ep.bridge.getSelectionPaths())?.focus).toEqual(preSearch);
		await ep.typeText('Z');
		await ep.bridge.waitForSourceContains('ZSee <https://commonmark.org> too');
	});

	test('Tab is trapped once focus is inside the open card', async ({ page }) => {
		await openCardOn(ep, page, 'example');
		await clickInPlace(page.locator(URL_FIELD));

		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', { name: 'Open link' })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', { name: 'Remove link' })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.locator(TEXT_FIELD)).toBeFocused();
		await page.keyboard.press('Shift+Tab');
		await expect(page.getByRole('button', { name: 'Remove link' })).toBeFocused();
	});
});

test.describe('live-mode link card in a long document', () => {
	// Taller than the editor, so it scrolls and a height correction has something to move: an
	// image below the link that finishes loading after the commit.
	const LINK_AT = 30;
	const IMAGE_AT = LINK_AT + 3;
	const LONG = Array.from({ length: 60 }, (_, i) => {
		if (i === LINK_AT) return 'Visit [zebra](https://example.com) now';
		if (i === IMAGE_AT) return '![late](https://e2e-deferred.test/late.svg)';
		return `Line ${i} with some words.`;
	}).join('\n\n');
	const IMAGE_SVG =
		'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">' +
		'<rect width="100%" height="100%" fill="#4488cc"/></svg>';

	const imageHeight = (page: Page) =>
		page.evaluate(
			(i) =>
				document.querySelector(`[data-block-path='[${i}]']`)?.getBoundingClientRect().height ?? 0,
			IMAGE_AT
		);

	/** The link's line, below the editor's visible top. */
	const lineTop = (page: Page) =>
		page.evaluate((i) => {
			const view = document.querySelector('.editor')!.getBoundingClientRect();
			const block = document.querySelector(`[data-block-path='[${i}]']`)!;
			return block.getBoundingClientRect().top - view.top;
		}, LINK_AT);

	test('a commit on a link mid-viewport leaves its line where it was', async ({ page }) => {
		const releaseImage = await deferImage(page, IMAGE_SVG);
		const ep = await enterPresentationMode(page, 'live', LONG);
		await page.evaluate((i) => (window as any).__test.rects.reveal([i]), LINK_AT);
		await ep.waitForRenderFlush();
		const scroller = page.locator('.editor');
		const view = await scroller.evaluate((el) => el.clientHeight);
		expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
		const top = await scroller.evaluate((el) => el.scrollTop);
		await ep.scrollEditorTo(top + (await lineTop(page)) - view / 2);

		await openCardOn(ep, page, 'zebra');
		await editUrl(page, 'https://elsewhere.test/x');
		const before = await lineTop(page);
		await page.keyboard.press('Enter');
		await ep.bridge.waitForSourceContains('[zebra](https://elsewhere.test/x)');
		await ep.waitForRenderFlush();
		const collapsed = await imageHeight(page);
		releaseImage();
		await expect.poll(() => imageHeight(page)).toBeGreaterThan(collapsed + 50);
		await ep.waitForResizeObserverFlush();

		expect(Math.abs((await lineTop(page)) - before)).toBeLessThan(2);
	});
});
