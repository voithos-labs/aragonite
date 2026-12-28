import { expect, type Page } from '@playwright/test';
import { edgeKey } from '../../platform-keys';
import { overlayDrift } from '../blocks/image/helpers';
import { PluginsPage } from './helpers';

// Shared reads for the carousel specs, on `/test/plugins?seed=carousel`: the carousel is block 1,
// a `:::note` follows it for scale.

export const PICTURES = [
	'![The ridge](/test-fixtures/photos/mountain-500x350.png)',
	'![](/test-fixtures/photos/square-300x300.png)',
	'![Cloud coming in](/test-fixtures/photos/shot-500x300.png)'
];

/** A carousel titled `title` holding `slides`, between `Before` and a note and `After`. */
export const carouselDoc = (slides: readonly string[] = PICTURES, title = 'Hike, May') =>
	`Before\n\n:::carousel ${title}\n\n${slides.map((s) => `${s}\n\n`).join('')}:::\n\n:::note Beside it\nA note for scale.\n:::\n\nAfter\n`;

/** `count` picture slides, cycling the three fixtures. */
export const manySlides = (count: number) =>
	Array.from({ length: count }, (_, i) =>
		PICTURES[i % 3].replace(/!\[[^\]]*\]/, `![Slide ${i + 1}]`)
	);

export async function openCarousel(
	page: Page,
	source = carouselDoc(),
	mode: 'live' | 'source' | 'reading' = 'live',
	hook = false
): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins(hook ? 'carousel&imagePaste=on' : 'carousel');
	await editor.loadContent(source);
	await editor.setPresentationMode(mode);
	await editor.waitForRenderFlush();
	return editor;
}

/** What the carousel shows: the slide its scroll rests on, its dots or counter, its caption. */
export const carouselState = (page: Page) =>
	page.evaluate(() => {
		const box = document.querySelector<HTMLElement>('.carousel')!;
		const list = box.querySelector<HTMLElement>('.block-list')!;
		const dots = [...box.querySelectorAll('.carousel-dot')];
		return {
			layout: box.dataset.layout,
			left: list.scrollLeft,
			width: list.clientWidth,
			dot: dots.findIndex((dot) => dot.getAttribute('aria-current') === 'true'),
			dots: dots.length,
			counter: box.querySelector('.carousel-count')?.textContent ?? null,
			caption:
				box.querySelector('.carousel-caption')?.textContent?.replace(/\s+/g, ' ').trim() ?? null
		};
	});

/** Waits until the strip rests on slide `index`, with its caption read then. */
export async function expectShown(page: Page, index: number): Promise<void> {
	await expect
		.poll(async () => {
			const { left, width } = await carouselState(page);
			return Math.round(left / width) === index && Math.abs(left - index * width) < 1;
		})
		.toBe(true);
}

/** A block's top on screen, by its top-level index. */
export const topOf = (page: Page, at: number) =>
	page.evaluate((at) => {
		const el = document.querySelector(`[data-block-path='[${at}]']`);
		return el ? Math.round(el.getBoundingClientRect().top) : null;
	}, at);

/** Whether the arrow is drawn where a pointer could press it, read once its fade is over: mid-fade,
 *  an arrow on its way in reads as hidden. */
export const arrowShows = (page: Page, which: 'previous' | 'next') =>
	page.evaluate(async (which) => {
		const arrow = document.querySelector(`.carousel-arrow.${which}`);
		if (!arrow) return false;
		await Promise.allSettled(arrow.getAnimations().map((fade) => fade.finished));
		const style = getComputedStyle(arrow);
		return style.display !== 'none' && style.opacity === '1' && style.pointerEvents !== 'none';
	}, which);

/** Whether a picture is selected whole, its tools up. */
export const pictureUi = (page: Page) => page.locator('[data-image-overlay]');

/** Slide `slide` is shown and holds the selected picture, its tools standing on it. */
export async function expectSelected(page: Page, slide: number): Promise<void> {
	await expectShown(page, slide - 1);
	await expect
		.poll(() => overlayDrift(page, `[data-block-path='[1,${slide}]'] [data-image-widget]`))
		.toBeLessThan(1);
}

/** A caret beside the picture that is slide `slide`, before or after it: Escape leaves the selected
 *  picture for one, and nothing else puts one there. */
export async function caretBeside(
	editor: PluginsPage,
	slide: number,
	side: 'before' | 'after' = 'after'
): Promise<void> {
	const { page } = editor;
	await editor.focusBlockAtPath([1, slide], 0);
	await expect(pictureUi(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(pictureUi(page)).toHaveCount(0);
	await page.keyboard.press(edgeKey(side === 'before' ? 'lineStart' : 'lineEnd'));
	const picture = page.locator(`[data-block-path='[1,${slide}]'] [data-image-widget]`);
	const offset =
		side === 'before' ? 0 : Number(await picture.first().getAttribute('data-source-end'));
	await expect
		.poll(async () => (await editor.bridge.getSelection())?.focus)
		.toEqual({ path: [1, slide], offset });
	// The browser tells of a key's caret in a later task, and a move heard mid-paste ends the wait's look.
	await editor.waitForRenderFlush();
}

export const caretPath = async (editor: PluginsPage) =>
	(await editor.bridge.getSelection())?.focus.path ?? null;
