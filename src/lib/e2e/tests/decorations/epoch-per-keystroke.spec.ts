import { test, expect } from '../../fixtures';
import { type Page } from '@playwright/test';
import { PluginsPage } from '../plugins/helpers';
import { freezeInPageClock, PAST_OCCURRENCE_PAUSE_MS, watchPaintAsks } from '../../page-probes';

/**
 * Paint follows the keystroke (requirements/decorations/epoch-per-keystroke.md). The clock is frozen
 * after setup, so the occurrence plugin's typing pause elapses only when the spec advances it: the
 * marks step aside on the keystroke and the advance is what brings them back.
 */

const WORD = 'alpha';
/** Two frames of clock, far short of the occurrence plugin's typing pause. */
const FRAMES_MS = 40;
const OCCURRENCE = '.decoration-overlay.hl-occurrence';

interface Probe {
	/** Occurrences of the word in block [0] whose painted text an overlay covers. */
	aligned: number;
	/** Overlays painted in block [0]: a stale mark measures into extra fragments. */
	painted: number;
	words: number;
	/** Left edge of each occurrence, the liveness half of the reference check. */
	wordLefts: number[];
}

/** Measures each painted overlay against that word's current rect, so the reference is the
 *  document's live geometry rather than a remembered pixel. */
function probe(page: Page): Promise<Probe> {
	return page.evaluate((word) => {
		const block = document.querySelector("[data-block-path='[0]']");
		if (!block) throw new Error('probe: no block [0]');

		// Measured off the painted text, never through the raw-to-DOM mapping the overlay itself
		// paints with, so an overlay drawn off its word cannot agree with its own reference.
		const wordRects: { left: number; right: number }[] = (window as any).__test.textRunRects(
			word,
			[0]
		);
		const overlays = [...block.querySelectorAll('.decoration-overlay.hl-occurrence')].map((el) =>
			el.getBoundingClientRect()
		);
		const covers = (o: DOMRect, w: { left: number; right: number }) =>
			Math.abs(o.left - w.left) < 1.5 && Math.abs(o.right - w.right) < 1.5;
		return {
			aligned: wordRects.filter((w) => overlays.some((o) => covers(o, w))).length,
			painted: overlays.length,
			words: wordRects.length,
			wordLefts: wordRects.map((w) => w.left)
		};
	}, WORD);
}

async function coverage(page: Page): Promise<Omit<Probe, 'wordLefts'>> {
	const { aligned, painted, words } = await probe(page);
	return { aligned, painted, words };
}

test.describe('decoration refresh per keystroke, not per typing batch', () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins('hloccur-memo');
		await editor.clickBlockAtPath([0], 0); // caret before the first 'alpha'
		await expect(page.locator(OCCURRENCE)).toHaveCount(3);
	});

	test('a typed space clears the overlays, and the pause repaints them on the moved words', async ({
		page
	}) => {
		expect(await coverage(page)).toEqual({ aligned: 2, painted: 2, words: 2 });
		const [wordLeft] = (await probe(page)).wordLefts;

		// Frozen from here: no in-page timer fires until this spec advances the clock, so
		// the occurrence marks come back exactly where the test says they do.
		await freezeInPageClock(page);
		await page.keyboard.type(' ');

		// Liveness first: the word itself moved under the frozen clock, so the empty overlay
		// set below is the marks stepping aside, not a page that stopped rendering.
		await expect.poll(async () => (await probe(page)).wordLefts[0]).toBeGreaterThan(wordLeft + 1);
		await expect.poll(() => coverage(page)).toEqual({ aligned: 0, painted: 0, words: 2 });

		await page.clock.runFor(PAST_OCCURRENCE_PAUSE_MS);
		await expect.poll(() => coverage(page)).toEqual({ aligned: 2, painted: 2, words: 2 });
	});

	// A typed character is written in place, so the block next reads its paint when the overlay
	// measures on the following frame: two frames of clock, far short of the typing pause.
	test('a typed space asks the paint of its block once a frame later, not a pause later', async ({
		page
	}) => {
		const asks = await watchPaintAsks(page);
		await expect.poll(asks).toBeGreaterThan(0);
		// Listing the probe changes the editor's plugins, which drops the caret.
		await editor.clickBlockAtPath([0], 0);
		await editor.waitForRenderFlush();
		const before = await asks();

		await freezeInPageClock(page);
		await page.keyboard.type(' ');
		await page.clock.runFor(FRAMES_MS);

		await expect.poll(asks).toBe(before + 1);
	});
});
