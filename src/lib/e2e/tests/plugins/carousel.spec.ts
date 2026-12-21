import { test, expect } from '../../fixtures';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { skipUnlessSupported } from '../../browser-engine';
import { edgeKey } from '../../platform-keys';
import { count, findInput, openFind, typeQuery } from '../search/helpers';
import { overlayDrift } from '../blocks/image/helpers';
import {
	arrowShows,
	carouselDoc,
	carouselState,
	caretPath,
	expectShown,
	manySlides,
	openCarousel,
	PICTURES,
	topOf
} from './carousel-helpers';

// The carousel at rest, stepping and following the caret (`requirements/plugins/carousel.md`).

const blockMenu = (page: import('@playwright/test').Page) =>
	page.getByRole('menu', { name: 'Block actions' });

test.describe('the carousel at rest and stepping', () => {
	test('at rest: the title line and its dots, the frame, the caption, no arrows', async ({
		page
	}) => {
		await openCarousel(page);
		await page.mouse.move(5, 5);
		expect(await carouselState(page)).toMatchObject({
			layout: 'strip',
			dot: 0,
			dots: 3,
			caption: 'Picture 1 of 3, The ridge'
		});
		const frame = await page.locator("[data-block-path='[1,1]']").boundingBox();
		expect(frame!.width / frame!.height).toBeCloseTo(1.5, 1);
		const title = await page.locator("[data-block-path='[1,0]']").boundingBox();
		expect(title!.y + title!.height).toBeLessThanOrEqual(frame!.y + 1);
		expect(await arrowShows(page, 'next')).toBe(false);
	});

	test('the pointer over it or the caret on its title line shows the next arrow', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await hoverInPlace(page.locator('.carousel'));
		await expect.poll(() => arrowShows(page, 'next')).toBe(true);
		expect(await arrowShows(page, 'previous')).toBe(false);
		await page.mouse.move(5, 5);
		await expect.poll(() => arrowShows(page, 'next')).toBe(false);
		await editor.focusBlockAtPath([1, 0], 3);
		await expect.poll(() => arrowShows(page, 'next')).toBe(true);
	});

	test('the next arrow steps to the second picture, holding the page and the caret', async ({
		page
	}) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([3], 2);
		await hoverInPlace(page.locator('.carousel'));
		const below = await topOf(page, 2);
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expectShown(page, 1);
		expect(await carouselState(page)).toMatchObject({ dot: 1, caption: 'Picture 2 of 3' });
		expect(await topOf(page, 2)).toBe(below);
		expect(await editor.bridge.getSelection()).toMatchObject({ focus: { path: [3], offset: 2 } });
	});

	test('a dot steps straight to its picture, and the last one steps no further', async ({
		page
	}) => {
		await openCarousel(page);
		await clickInPlace(page.locator('.carousel-dot').nth(2));
		await expectShown(page, 2);
		expect((await carouselState(page)).caption).toBe('Picture 3 of 3, Cloud coming in');
		await hoverInPlace(page.locator('.carousel'));
		await expect(page.locator('.carousel-arrow.next')).toHaveAttribute('aria-disabled', 'true');
		expect(await arrowShows(page, 'next')).toBe(false);
	});

	test('the next arrow pressed twice inside one step steps two pictures', async ({ page }) => {
		await openCarousel(page);
		await hoverInPlace(page.locator('.carousel'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expectShown(page, 2);
		expect((await carouselState(page)).caption).toBe('Picture 3 of 3, Cloud coming in');
	});

	for (const motion of ['no-preference', 'reduce'] as const)
		test(`the step takes 180 ms, or none with motion ${motion}`, async ({ page }) => {
			await page.emulateMedia({ reducedMotion: motion });
			await openCarousel(page);
			// Read as the click finishes, in its own task: a strip that moves over frames hasn't moved yet.
			await page.evaluate(() => {
				const list = document.querySelector('.carousel .block-list')!;
				const read = () => ((window as any).leftAtClick = list.scrollLeft);
				window.addEventListener('click', read, { once: true });
			});
			await hoverInPlace(page.locator('.carousel'));
			await clickInPlace(page.locator('.carousel-arrow.next'));
			const left = await page.evaluate(() => (window as any).leftAtClick);
			const { width } = await carouselState(page);
			expect(left).toBe(motion === 'reduce' ? width : 0);
			await expectShown(page, 1);
		});

	test('eleven slides count instead of drawing dots; ten draw ten dots', async ({ page }) => {
		const editor = await openCarousel(page, carouselDoc(manySlides(11)));
		expect(await carouselState(page)).toMatchObject({ dots: 0, counter: '1 / 11' });
		await editor.loadContent(carouselDoc(manySlides(10)));
		await expect.poll(async () => (await carouselState(page)).dots).toBe(10);
		expect((await carouselState(page)).counter).toBeNull();
	});
});

test.describe('the carousel follows the caret', () => {
	test('ArrowDown and ArrowUp walk every picture, the strip following', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([0], 0);
		const down: unknown[] = [];
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press('ArrowDown');
			const at = await caretPath(editor);
			if (at?.[0] === 1 && at[1] > 0) await expectShown(page, at[1] - 1);
			down.push(at);
		}
		expect(down).toEqual([
			[1, 0],
			[1, 1],
			[1, 2],
			[1, 3]
		]);
		for (const slide of [1, 0]) {
			await page.keyboard.press('ArrowUp');
			expect(await caretPath(editor)).toEqual([1, slide + 1]);
			await expectShown(page, slide);
		}
	});

	test('ArrowRight and ArrowLeft at the line edges walk the pictures', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([1, 0], 0);
		for (const slide of [0, 1, 2]) {
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('ArrowRight');
			expect(await caretPath(editor)).toEqual([1, slide + 1]);
			await expectShown(page, slide);
		}
		for (const slide of [1, 0]) {
			await page.keyboard.press(edgeKey('lineStart'));
			await page.keyboard.press('ArrowLeft');
			expect(await caretPath(editor)).toEqual([1, slide + 1]);
			await expectShown(page, slide);
		}
	});

	test('"Add alt text" names the picture the caret is on, when it has no alt', async ({ page }) => {
		const editor = await openCarousel(page);
		await clickInPlace(page.locator('.carousel-dot').nth(1));
		await expectShown(page, 1);
		expect((await carouselState(page)).caption).toBe('Picture 2 of 3');
		await editor.focusBlockAtPath([1, 2], 0);
		await expect
			.poll(async () => (await carouselState(page)).caption)
			.toBe('Picture 2 of 3 Add alt text');
	});

	test('an undo landing in a hidden picture shows it', async ({ page }) => {
		const source = carouselDoc(['First words', PICTURES[0], 'Third words']);
		const editor = await openCarousel(page, source);
		await editor.focusBlockAtPath([1, 3], 5);
		await page.keyboard.type('Z');
		await editor.bridge.waitForSourceContains('ThirdZ words');
		await editor.endTypingBatch();
		await editor.focusBlockAtPath([1, 1], 0);
		await expectShown(page, 0);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source);
		expect(await caretPath(editor)).toEqual([1, 3]);
		await expectShown(page, 2);
	});

	test('find lands in a hidden slide, and the strip shows it', async ({ page }) => {
		const editor = await openCarousel(
			page,
			carouselDoc([PICTURES[0], PICTURES[2], 'a zzneedle here'])
		);
		await openFind(editor);
		await typeQuery(editor, 'zzneedle');
		await expect(count(page)).toHaveText(/1\s+of\s+1/);
		await findInput(page).press('Enter');
		await expectShown(page, 2);
	});

	test('a picture clicked keeps the arrows hidden under the pointer', async ({ page }) => {
		// No fades, so what the arrows show is read the moment the pointer arrives.
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await openCarousel(page);
		const frame = page.locator('.carousel');
		await hoverInPlace(frame, { position: { x: 20, y: 200 } });
		expect(await arrowShows(page, 'next')).toBe(true);
		await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await hoverInPlace(frame, { position: { x: 20, y: 200 } });
		expect(await arrowShows(page, 'next')).toBe(false);
	});
});

// Finn's picture UI sits over the editor, outside the strip, so it has to hear the strip scroll.
test.describe('the picture UI in the strip', () => {
	const pictureAt = (slide: number) => `[data-block-path='[1,${slide + 1}]'] [data-image-widget]`;

	test('ArrowDown onto a hidden picture: its UI rides the step to it', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([1, 1], 0);
		await page.keyboard.press('ArrowDown');
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await expectShown(page, 1);
		await expect.poll(() => overlayDrift(page, pictureAt(1))).toBeLessThanOrEqual(1);
	});

	test('a swipe sideways with a picture selected: its UI goes with it', async ({ page }) => {
		await openCarousel(page);
		await clickInPlace(page.locator(pictureAt(0)));
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await hoverInPlace(page.locator('.carousel'));
		await page.mouse.wheel(700, 0);
		await expectShown(page, 1);
		await expect.poll(() => overlayDrift(page, pictureAt(0))).toBeLessThanOrEqual(1);
	});
});

test.describe('the carousel on touch', () => {
	test.use({ hasTouch: true, isMobile: true });

	test('no arrows show; the dots still step', async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		await openCarousel(page);
		await expect(page.locator('.carousel-arrow.next')).toBeHidden();
		const dot = (await page.locator('.carousel-dot').nth(1).boundingBox())!;
		await page.touchscreen.tap(dot.x + dot.width / 2, dot.y + dot.height / 2);
		await expectShown(page, 1);
	});

	test('on a phone column the empty hint wraps under the title, never over it', async ({
		page
	}) => {
		await page.setViewportSize({ width: 375, height: 800 });
		// With an image import the hint is the long sentence, the one a phone column wraps.
		await openCarousel(page, 'Before\n\n:::carousel\n\n:::\n\nAfter\n', 'live', true);
		const [title, hint, box] = await Promise.all(
			["[data-block-path='[1,0]']", '.carousel-empty', '.carousel'].map((s) =>
				page.locator(s).boundingBox()
			)
		);
		expect(hint!.height).toBeGreaterThan(title!.height * 1.5);
		expect(hint!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
		expect(box!.y + box!.height).toBeGreaterThanOrEqual(hint!.y + hint!.height - 1);
	});
});

test.describe('the carousel empty, ungrouped, in source mode and on paper', () => {
	for (const [name, box] of [
		['as the insert row writes it', ':::carousel\n\n:::'],
		['with no line inside', ':::carousel\n:::']
	])
		test(`empty, ${name}: a title hint and one line of hint`, async ({ page }) => {
			await openCarousel(page, `Before\n\n${box}\n\nAfter\n`);
			const hints = await page.evaluate(() => {
				const box = document.querySelector('.carousel')!;
				const title = box.querySelector("[data-block-path='[1,0]'] [contenteditable]")!;
				return [
					getComputedStyle(title, '::before').content.replace(/"/g, ''),
					box.querySelector('.carousel-empty')?.textContent?.replace(/\s+/g, ' ').trim()
				];
			});
			// The seed has no image import, so a dropped or pasted file does nothing: the hint offers none.
			expect(hints).toEqual(['Title', 'No pictures yet.']);
			expect(await carouselState(page)).toMatchObject({ layout: 'empty', dots: 0, caption: null });
			await expect(page.locator('.carousel-frame')).toHaveCount(0);
		});

	test('Ungroup pictures keeps the title and the pictures, the caret at the first, one undo', async ({
		page
	}) => {
		const source = carouselDoc();
		const editor = await openCarousel(page, source);
		await clickInPlace(page.locator("[data-block-path='[1,0]']"), { button: 'right' });
		await hoverInPlace(blockMenu(page).getByRole('menuitem', { name: 'Carousel' }));
		await clickInPlace(page.getByRole('menuitem', { name: 'Ungroup pictures' }));
		const flat = `Before\n\nHike, May\n\n${PICTURES.join('\n\n')}\n\n:::note Beside it\nA note for scale.\n:::\n\nAfter\n`;
		await editor.bridge.waitForSourceEquals(flat);
		expect(await editor.bridge.getSelection()).toMatchObject({ focus: { path: [2], offset: 0 } });
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source);
	});

	test('source mode draws the box unclaimed: every picture stacked, no chrome', async ({
		page
	}) => {
		await openCarousel(page, carouselDoc(), 'source');
		const drawn = await page.evaluate(() => {
			const box = document.querySelector<HTMLElement>('.carousel')!;
			const tops = [1, 2, 3].map(
				(i) => document.querySelector(`[data-block-path='[1,${i}]']`)!.getBoundingClientRect().top
			);
			return {
				layout: box.dataset.layout,
				rule: getComputedStyle(box).borderLeftStyle,
				stacked: tops[0] < tops[1] && tops[1] < tops[2],
				chrome: box.querySelectorAll('.carousel-dots, .carousel-arrow, .carousel-caption').length
			};
		});
		expect(drawn).toEqual({ layout: 'source', rule: 'solid', stacked: true, chrome: 0 });
	});

	test('on paper every picture is stacked, with no dots, arrows or caption', async ({ page }) => {
		await openCarousel(page);
		await page.emulateMedia({ media: 'print' });
		const printed = await page.evaluate(() => {
			const box = document.querySelector('.carousel')!;
			const rects = [1, 2, 3].map((i) =>
				document.querySelector(`[data-block-path='[1,${i}]']`)!.getBoundingClientRect()
			);
			const shown = [...box.querySelectorAll('.carousel-dots, .carousel-arrow, .carousel-caption')]
				.map((el) => getComputedStyle(el).display)
				.filter((display) => display !== 'none');
			return {
				stacked: rects[0].bottom <= rects[1].top && rects[1].bottom <= rects[2].top,
				sameLeft: rects.every((rect) => Math.abs(rect.left - rects[0].left) < 1),
				shown
			};
		});
		expect(printed).toEqual({ stacked: true, sameLeft: true, shown: [] });
	});
});

test.describe('reordering slides', () => {
	const [A, B, C] = PICTURES;
	const NOTE = ':::note Beside it\nA note for scale.\n:::';
	const box = (...slides: string[]) =>
		`:::carousel Hike, May\n\n${slides.map((s) => `${s}\n\n`).join('')}:::`;
	// [row, the caret, the key, the document after]
	const ROWS: [string, [number[], number], string, string][] = [
		[
			'Alt+ArrowDown trades the slide with the next',
			[[1, 1], A.length],
			'Alt+ArrowDown',
			`Before\n\n${box(B, A, C)}\n\n${NOTE}\n\nAfter\n`
		],
		[
			'Alt+ArrowUp trades the slide with the one before',
			[[1, 2], B.length],
			'Alt+ArrowUp',
			`Before\n\n${box(B, A, C)}\n\n${NOTE}\n\nAfter\n`
		],
		[
			'Alt+ArrowUp on the first slide moves the whole carousel up',
			[[1, 1], A.length],
			'Alt+ArrowUp',
			`${box(A, B, C)}\n\nBefore\n\n${NOTE}\n\nAfter\n`
		],
		[
			'Alt+ArrowDown on the last slide moves the whole carousel down',
			[[1, 3], C.length],
			'Alt+ArrowDown',
			`Before\n\n${NOTE}\n\n${box(A, B, C)}\n\nAfter\n`
		],
		[
			'Alt+ArrowDown on the title line moves the whole carousel down',
			[[1, 0], 2],
			'Alt+ArrowDown',
			`Before\n\n${NOTE}\n\n${box(A, B, C)}\n\nAfter\n`
		]
	];
	for (const [name, [path, offset], key, after] of ROWS)
		test(`${name}, as one undo step`, async ({ page }) => {
			const source = carouselDoc();
			const editor = await openCarousel(page, source);
			await editor.focusBlockAtPath(path, offset);
			await page.keyboard.press(key);
			await editor.bridge.waitForSourceEquals(after);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
		});

	test('the moved slide stays shown, the caret in it', async ({ page }) => {
		const editor = await openCarousel(page);
		await editor.focusBlockAtPath([1, 1], PICTURES[0].length);
		await page.keyboard.press('Alt+ArrowDown');
		await expectShown(page, 1);
		expect(await caretPath(editor)).toEqual([1, 2]);
		expect((await carouselState(page)).caption).toBe('Picture 2 of 3, The ridge');
	});

	test('the shown slide’s grip stands inside the frame, where a pointer can take it', async ({
		page
	}) => {
		await openCarousel(page);
		await hoverInPlace(page.locator("[data-block-path='[1,1]']"));
		const grip = page.locator("[data-block-path='[1,1]'] > .block-drag-handle");
		await expect(grip).toBeVisible();
		const taken = await grip.evaluate((el) => {
			const r = el.getBoundingClientRect();
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return !!hit && el.contains(hit);
		});
		expect(taken).toBe(true);
	});
});
