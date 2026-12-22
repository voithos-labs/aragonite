import { test, expect } from '../../fixtures';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { activeBlockPath } from './helpers';
import { carouselState, expectShown, openCarousel } from './carousel-helpers';

// The carousel as a slideshow in reading mode (`requirements/plugins/carousel-reading.md`).

test.describe('the carousel in reading mode', () => {
	test('the next arrow and a dot step it, and no caret appears', async ({ page }) => {
		const editor = await openCarousel(page, undefined, 'reading');
		await hoverInPlace(page.locator('.carousel'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expectShown(page, 1);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
		expect(await editor.bridge.getSelection()).toBeNull();
	});

	test('ArrowDown moves focus onto each picture, and the strip follows', async ({ page }) => {
		// Every slide shows whole, or an arrow would first scroll the rest of it into view.
		await page.setViewportSize({ width: 900, height: 900 });
		await openCarousel(page, undefined, 'reading');
		await clickInPlace(page.getByText('Before'));
		const walked: unknown[] = [];
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press('ArrowDown');
			const at = await activeBlockPath(page);
			if (at?.[0] === 1 && at[1] > 0) await expectShown(page, at[1] - 1);
			walked.push(at);
		}
		expect(walked).toEqual([
			[1, 0],
			[1, 1],
			[1, 2],
			[1, 3]
		]);
	});

	test('a screen reader meets a named carousel group and a polite caption', async ({ page }) => {
		const editor = await openCarousel(page, undefined, 'reading');
		const group = page.getByRole('group', { name: 'Hike, May' });
		await expect(group).toHaveAttribute('aria-roledescription', 'carousel');
		const caption = page.locator('.carousel-caption');
		await expect(caption).toHaveAttribute('aria-live', 'polite');
		expect((await carouselState(page)).caption).toBe('Picture 1 of 3, The ridge');
		await editor.setPresentationMode('live');
		await expect(caption).toHaveAttribute('aria-live', 'off');
	});
});
