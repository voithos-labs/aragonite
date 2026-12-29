import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { carouselDoc, carouselState, openCarousel } from './carousel-helpers';

// A carousel's picture that can't be shown (`requirements/plugins/carousel-broken.md`).

const missing = (alt: string) => `![${alt}](/test-fixtures/missing/${alt || 'none'}.png)`;
const FIVE = `Before\n\n:::carousel Trip\n${['one', 'two', '', 'four', 'five'].map(missing).join('\n\n')}\n\n:::\n\nAfter\n`;

const HOST_STYLE = `
	.editor .md-image-broken {
		display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
		width: 240px; max-width: 100%; height: 150px; padding: 0; border: 1px solid; background: teal;
	}
	.editor .md-image-broken::before { content: 'Image not found'; padding-top: 30px; }`;

/** Each picture's box against its slide's, and how it draws its own. */
const drawn = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('.carousel .md-image-widget')].map((picture) => {
			const slide = picture.closest('.block-host')!.getBoundingClientRect();
			const box = picture.getBoundingClientRect();
			const style = getComputedStyle(picture);
			return {
				off: Math.max(
					...(['left', 'top', 'right', 'bottom'] as const).map((side) =>
						Math.abs(box[side] - slide[side])
					)
				),
				border: style.borderTopStyle,
				background: style.backgroundColor,
				message: style.placeContent
			};
		})
	);

const whole = { off: 0, border: 'none', background: 'rgba(0, 0, 0, 0)', message: 'center' };

test.describe('a picture the carousel can’t show', () => {
	for (const [styled, css] of [
		['the editor’s style', ''],
		['a host’s style', HOST_STYLE]
	])
		for (const width of [1280, 375])
			test(`five broken pictures fill their frames under ${styled}, ${width} px wide`, async ({
				page
			}) => {
				await page.setViewportSize({ width, height: 720 });
				if (css) await page.addInitScript(addStyle, css);
				await openCarousel(page, FIVE);
				await expect(page.locator('.carousel .md-image-broken')).toHaveCount(5);
				expect((await drawn(page)).map(rounded)).toEqual(Array(5).fill(whole));
				expect((await carouselState(page)).caption).toBe('Picture 1 of 5, one');
			});

	test('a refused address and a placeholder fill the frame the same', async ({ page }) => {
		await openCarousel(page, carouselDoc(['![refused](javascript:1)', '![held](javascript:2)']));
		await expect(page.locator('.carousel .md-image-blocked')).toHaveCount(2);
		// No carousel page sets the placeholder policy, whose one trace on the picture is its class.
		await page.evaluate(() =>
			document
				.querySelectorAll('.carousel .md-image-blocked')[1]
				.classList.replace('md-image-blocked', 'md-image-placeholder')
		);
		expect((await drawn(page)).map(rounded)).toEqual([whole, whole]);
	});

	for (const [name, slide, needle] of [
		['two broken pictures in one slide both show', `${missing('a')} ${missing('b')}`, ''],
		['a line of text under a broken picture shows', `${missing('a')}\nA line under it`, 'A line']
	])
		test(`${name} in the frame`, async ({ page }) => {
			await openCarousel(page, carouselDoc([slide]));
			await expect(page.locator('.carousel .md-image-broken').first()).toBeVisible();
			const cutOff = await page.evaluate((needle) => {
				const slide = document.querySelector("[data-block-path='[1,1]']")!;
				const frame = slide.getBoundingClientRect();
				const rects = [...slide.querySelectorAll('.md-image-widget')].map((picture) =>
					picture.getBoundingClientRect()
				);
				if (needle) {
					const line = document.createRange();
					line.selectNodeContents(slide.querySelector('[data-picture-line]')!);
					rects.push(line.getBoundingClientRect());
				}
				return rects.filter(
					(box) =>
						box.left < frame.left - 1 ||
						box.right > frame.right + 1 ||
						box.top < frame.top - 1 ||
						box.bottom > frame.bottom + 1
				).length;
			}, needle);
			expect(cutOff).toBe(0);
			if (needle) await expect(page.locator("[data-block-path='[1,1]']")).toContainText(needle);
		});
});

const rounded = <T extends { off: number }>(picture: T) => ({
	...picture,
	off: Math.round(picture.off)
});

function addStyle(css: string) {
	document.addEventListener('DOMContentLoaded', () => {
		const style = document.createElement('style');
		style.textContent = css;
		document.head.append(style);
	});
}
