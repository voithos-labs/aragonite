import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { clickInPlace } from '../../click-in-place';
import { keylessEdit } from '../../insert-text';
import { attachIme } from '../../simulation/ime';
import { overlayDrift } from '../blocks/image/helpers';
import {
	caretBeside,
	carouselDoc,
	carouselState,
	expectShown,
	openCarousel,
	PICTURES,
	pictureUi
} from './carousel-helpers';
import type { PluginsPage } from './helpers';

// A picture taken out of a carousel (`requirements/plugins/carousel-removing.md`).

const [A, B, C] = PICTURES;
const without = (slide: number) => carouselDoc(PICTURES.filter((_, i) => i !== slide - 1));
const picture = (slide: number) => `[data-block-path='[1,${slide}]'] [data-image-widget]`;
const caretAt = async (editor: PluginsPage) => (await editor.bridge.getSelection())?.focus ?? null;

/** Steps to slide `slide` and selects its picture by a click. */
async function pick(page: Page, slide: number) {
	if (slide > 1) await clickInPlace(page.locator('.carousel-dot').nth(slide - 1));
	await expectShown(page, slide - 1);
	await clickInPlace(page.locator(`${picture(slide)} img`));
	await expect.poll(() => overlayDrift(page, picture(slide))).toBeLessThan(1);
}

const WAYS: [string, (page: Page) => Promise<unknown>][] = [
	['Backspace', (page) => page.keyboard.press('Backspace')],
	['Delete', (page) => page.keyboard.press('Delete')],
	['the bin', (page) => page.getByRole('button', { name: 'Remove image' }).click()],
	['a soft keyboard’s delete', (page) => keylessEdit(page, 'delete')]
];

test.describe('a picture taken away takes its slide', () => {
	for (const [way, remove] of WAYS)
		for (const [which, slide, next] of [
			['first', 1, 1],
			['middle', 2, 2],
			['last', 3, 2]
		] as const)
			test(`${way} on the ${which}: its neighbour is selected, and one undo brings it back`, async ({
				page
			}) => {
				const editor = await openCarousel(page);
				await pick(page, slide);
				await remove(page);
				await editor.bridge.waitForSourceEquals(without(slide));
				await expect(page.locator('.carousel-dot')).toHaveCount(2);
				await expectShown(page, next - 1);
				await expect.poll(() => overlayDrift(page, picture(next))).toBeLessThan(1);
				await editor.undo();
				await editor.bridge.waitForSourceEquals(carouselDoc());
				await expect(page.locator('.carousel-dot')).toHaveCount(3);
				await expectShown(page, slide - 1);
			});

	for (const slide of [1, 2, 3])
		test(`Mod+X on picture ${slide}, then Mod+V, puts it back`, async ({ page }) => {
			const editor = await openCarousel(page);
			await pick(page, slide);
			await page.keyboard.press('ControlOrMeta+x');
			await editor.bridge.waitForSourceEquals(without(slide));
			await editor.waitForRenderFlush();
			await expect(pictureUi(page)).toHaveCount(0);
			await editor.paste();
			await editor.bridge.waitForSourceEquals(carouselDoc());
			await expectShown(page, slide - 1);
		});

	test('a linked picture cut, then pasted, is a slide again', async ({ page }) => {
		const linked = carouselDoc([A, `[${A}](https://example.com)`, C]);
		const editor = await openCarousel(page, linked);
		await pick(page, 2);
		await page.keyboard.press('ControlOrMeta+x');
		await editor.bridge.waitForSourceEquals(without(2));
		await editor.waitForRenderFlush();
		await editor.paste();
		await editor.bridge.waitForSourceEquals(linked);
	});

	for (const [way, remove] of [
		...WAYS,
		['Mod+X', (page: Page) => page.keyboard.press('ControlOrMeta+x')] as (typeof WAYS)[number]
	])
		test(`${way} on the only one: the title takes the caret over the empty line`, async ({
			page
		}) => {
			const source = carouselDoc([A]);
			const editor = await openCarousel(page, source);
			await pick(page, 1);
			await remove(page);
			await expect(page.locator('.carousel-empty')).toBeVisible();
			expect(await editor.bridge.getSource()).toBe(carouselDoc([]));
			const end = ':::carousel Hike, May'.length;
			await expect.poll(() => caretAt(editor)).toEqual({ path: [1, 0], offset: end });
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
			expect((await carouselState(page)).layout).toBe('strip');
		});

	test('Backspace from a caret beside it selects it, then takes both', async ({ page }) => {
		const editor = await openCarousel(page);
		await caretBeside(editor, 2);
		await page.keyboard.press('Backspace');
		await expect(pictureUi(page)).toBeVisible();
		expect(await editor.bridge.getSource()).toBe(carouselDoc());
		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceEquals(without(2));
	});
});

test.describe('a slide that stays', () => {
	test('words beside the picture keep it', async ({ page }) => {
		const editor = await openCarousel(page, carouselDoc([A, `${B} and words`, C]));
		await pick(page, 2);
		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSourceEquals(carouselDoc([A, ' and words', C]));
		await expect(page.locator('.carousel-dot')).toHaveCount(3);
	});

	test('a space typed over the picture keeps it, and the next letter', async ({ page }) => {
		const editor = await openCarousel(page);
		await pick(page, 2);
		await page.keyboard.type(' z');
		await editor.bridge.waitForSourceContains(' z\n');
		await expect(page.locator('.carousel-dot')).toHaveCount(3);
		expect(await editor.bridge.getSource()).toContain(C);
	});

	test('a composition over the picture lands in its slide', async ({ page }) => {
		const editor = await openCarousel(page);
		await pick(page, 2);
		const ime = await attachIme(page);
		await ime.compose('か');
		await expect(page.locator('.carousel-dot')).toHaveCount(3);
		await ime.commit('漢');
		await editor.bridge.waitForSourceEquals(carouselDoc([A, '漢', C]));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(carouselDoc());
	});

	test('a composition abandoned over the picture leaves the slide, and one undo the picture', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await pick(page, 2);
		const ime = await attachIme(page);
		await ime.compose('か');
		await ime.abort();
		await editor.waitForNoSourceMutation();
		await expect(page.locator('.carousel-dot')).toHaveCount(3);
		expect(await editor.bridge.getSource()).toContain(C);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(carouselDoc());
	});

	test('in source mode the emptied line stays', async ({ page }) => {
		const editor = await openCarousel(page, carouselDoc(), 'source');
		await clickInPlace(page.locator(`${picture(2)} img`));
		await expect(pictureUi(page)).toBeVisible();
		await page.keyboard.press('Backspace');
		await expect.poll(() => editor.bridge.getSource()).not.toContain(B);
		await expect(page.locator("[data-block-path='[1,3]']")).toHaveCount(1);
	});
});
