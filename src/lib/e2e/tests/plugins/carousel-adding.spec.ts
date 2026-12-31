import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { desktopDrag } from '../../desktop-drag';
import { edgeKey } from '../../platform-keys';
import {
	getCalls,
	pasteFiles,
	releaseImport,
	setResponses,
	type ImagePasteResponse
} from '../clipboard/image-paste-harness';
import { waitForImagesDecoded } from '../blocks/image/helpers';
import {
	arrowShows,
	caretBeside,
	carouselState,
	expectSelected,
	expectShown,
	PICTURES,
	pictureUi
} from './carousel-helpers';
import { PluginsPage } from './helpers';

// Pictures added to a carousel by a drop, its `+` and a paste, with the wait and a failure
// (`requirements/plugins/carousel-adding.md`), on `/test/plugins?seed=carousel&imagePaste=on`.

type Page = PluginsPage['page'];

const [A, B, C] = PICTURES;
const N = '![N](n.png)';
const M = '![M](m.png)';
const L = '![L](l.png)';
const carousel = (...slides: string[]) =>
	`Before\n\n:::carousel Hike\n\n${slides.map((s) => `${s}\n\n`).join('')}:::\n\nAfter\n`;
const THREE = carousel(A, B, C);
// The insert row's carousel, and one written with no line between its colons.
const EMPTY = 'Before\n\n:::carousel\n\n:::\n\nAfter\n';
const BARE = 'Before\n\n:::carousel\n:::\n\nAfter\n';
const EMPTY_N = `Before\n\n:::carousel\n\n${N}\n\n:::\n\nAfter\n`;
// A carousel inside a `:::note`, and both written with nothing between their colon lines.
const NESTED = (...slides: string[]) =>
	`Before\n\n::::note Outer\n\n:::carousel Hike\n\n${slides.map((s) => `${s}\n\n`).join('')}:::\n\n::::\n\nAfter\n`;
const NESTED_BARE = 'Before\n\n::::note Outer\n:::carousel\n:::\n::::\n\nAfter\n';
const PHOTO = readFileSync(resolve('static/test-fixtures/photos/sunset-120x80.png'));

async function open(page: Page, source = THREE, hook = true): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins(hook ? 'carousel&imagePaste=on' : 'carousel');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(source);
	await editor.setPresentationMode('live');
	await editor.waitForRenderFlush();
	return editor;
}

/** The caret's place and the focused element, which an add at a named place leaves alone. */
const standing = (page: Page) =>
	page.evaluate(() => ({
		caret: (window as any).__test.getSelection() ?? null,
		focus: (document.activeElement as HTMLElement | null)?.className ?? null
	}));

/** The caret at the end of `Before`, above the carousel, so the carousel stays in view. */
async function caretInBefore(editor: PluginsPage) {
	await editor.focusBlockAtPath([0], 0);
	await editor.page.keyboard.press(edgeKey('lineEnd'));
}

async function caretInAfter(editor: PluginsPage) {
	await editor.focusBlockAtPath([2], 0);
	await editor.page.keyboard.press(edgeKey('lineEnd'));
}

/** A point `fx`, `fy` of the way across the box of the block at `path`. */
const pointIn = (page: Page, path: number[], fx = 0.5, fy = 0.5) =>
	page.evaluate(
		({ path, fx, fy }) => {
			const box = document
				.querySelector(`[data-block-path='${JSON.stringify(path)}']`)!
				.getBoundingClientRect();
			return { x: box.left + box.width * fx, y: box.top + box.height * fy };
		},
		{ path, fx, fy }
	);

/** The centre of the `index`th element `selector` names: the carousel's own chrome. */
const centreOf = (page: Page, selector: string, index = 0) =>
	page.evaluate(
		({ selector, index }) => {
			const box = document.querySelectorAll(selector)[index].getBoundingClientRect();
			return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
		},
		{ selector, index }
	);

/** `names` dropped from the desktop at the point `where` gives, each a real PNG. */
async function dropAt(page: Page, names: string[], where: (page: Page) => Promise<unknown>) {
	const at = (await where(page)) as { x: number; y: number };
	const drag = await desktopDrag(page, names, PHOTO);
	await drag.over(at);
	await drag.drop(at);
}

/** The `+` pressed and `names` picked in the browser's file chooser. */
async function pickFiles(page: Page, names: string[]) {
	const chooser = page.waitForEvent('filechooser');
	await hoverInPlace(page.locator('.carousel'));
	await page.locator('.carousel-add').click();
	await (
		await chooser
	).setFiles(names.map((name) => ({ name, mimeType: 'image/png', buffer: PHOTO })));
}

const called = (page: Page, calls: number) =>
	expect.poll(() => getCalls(page).then((c) => c.length)).toBe(calls);
const source = (editor: PluginsPage) => editor.bridge.getSource();
const caption = (page: Page) => carouselState(page).then((state) => state.caption);
type Caret = { path: number[]; offset: number };
/** The waiting ring's slot: how many slide dots stand before it. */
const ringAt = (marks: Element[]) =>
	marks
		.slice(
			0,
			marks.findIndex((mark) => mark.classList.contains('waiting'))
		)
		.filter((mark) => mark.classList.contains('carousel-dot')).length;

/** Wheels the page by `dy` until `count` carousels are drawn. */
const wheelUntil = (page: Page, dy: number, count: number) =>
	expect
		.poll(async () => {
			const drawn = await page.locator('.carousel').count();
			if (drawn !== count) await page.mouse.wheel(0, dy);
			return drawn;
		})
		.toBe(count);

test.describe('a picture dropped on a carousel lands as a slide', () => {
	// [row, the carousel, where the files go down, their names, the bytes after]
	const ROWS: [string, string, (page: Page) => Promise<unknown>, string[], string][] = [
		[
			'one file, the frame’s right half',
			THREE,
			(p) => pointIn(p, [1, 1], 0.75),
			['n.png'],
			carousel(A, N, B, C)
		],
		[
			'three files, the frame’s left half: in file order',
			THREE,
			(p) => pointIn(p, [1, 1], 0.25),
			['n.png', 'm.png', 'l.png'],
			carousel(N, M, L, A, B, C)
		],
		[
			'on the title line: first',
			THREE,
			(p) => pointIn(p, [1, 0], 0.6),
			['n.png'],
			carousel(N, A, B, C)
		],
		[
			'on the dots: first',
			THREE,
			(p) => centreOf(p, '.carousel-dot', 2),
			['n.png'],
			carousel(N, A, B, C)
		],
		[
			'on the `+`: first',
			THREE,
			(p) => centreOf(p, '.carousel-add'),
			['n.png'],
			carousel(N, A, B, C)
		],
		[
			'on an empty carousel: a blank line off both colons',
			EMPTY,
			(p) => pointIn(p, [1, 1]),
			['n.png'],
			EMPTY_N
		],
		[
			'one slide, its right half',
			carousel(A),
			(p) => pointIn(p, [1, 1], 0.75),
			['n.png'],
			carousel(A, N)
		],
		[
			'one slide, its left half',
			carousel(A),
			(p) => pointIn(p, [1, 1], 0.25),
			['n.png'],
			carousel(N, A)
		],
		[
			'a carousel in a note: in the carousel, the note’s lines untouched',
			NESTED(A, B),
			(p) => pointIn(p, [1, 1, 1], 0.75),
			['n.png'],
			NESTED(A, N, B)
		]
	];
	for (const [name, before, where, names, after] of ROWS)
		test(name, async ({ page }) => {
			skipUnlessSupported(page, 'cdp');
			const editor = await open(page, before);
			await setResponses(page, [{ markdown: N }, { markdown: M }, { markdown: L }]);
			await caretInBefore(editor);
			const was = await standing(page);
			await dropAt(page, names, where);
			await expect.poll(() => source(editor)).toBe(after);
			expect(await standing(page)).toEqual(was);
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => source(editor)).toBe(before);
		});

	test('in source mode, the slot is read down the stacked slides', async ({ page }) => {
		skipUnlessSupported(page, 'cdp');
		const editor = await open(page);
		await editor.setPresentationMode('source');
		await setResponses(page, [{ markdown: N }]);
		// The upper half of the second slide, left of its middle: before it, not first.
		await dropAt(page, ['n.png'], (p) => pointIn(p, [1, 2], 0.25, 0.25));
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
	});

	test('on a strip stepped sideways: at the slot beside the slide shown', async ({ page }) => {
		skipUnlessSupported(page, 'cdp');
		const editor = await open(page);
		await setResponses(page, [{ markdown: N }]);
		await hoverInPlace(page.locator('.carousel'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await clickInPlace(page.locator('.carousel-arrow.next'));
		await expectShown(page, 2);
		await dropAt(page, ['n.png'], (p) => pointIn(p, [1, 3], 0.75));
		await expect.poll(() => source(editor)).toBe(carousel(A, B, C, N));
		await expectShown(page, 3);
	});
});

test.describe('the cue while a picture is dragged over', () => {
	const cue = (page: Page) =>
		page.evaluate(() => {
			const box = document.querySelector('.carousel')!;
			const dots = [...box.querySelectorAll('.carousel-dots > *')];
			return {
				dragging: box.classList.contains('dragging'),
				edge: box.querySelector('.carousel-edge')
					? box.querySelector('.carousel-edge.after')
						? 'right'
						: 'left'
					: null,
				tick: dots.findIndex((dot) => dot.classList.contains('carousel-tick'))
			};
		});

	test('the line stands at the edge it lands against, and the tick between the dots', async ({
		page
	}) => {
		skipUnlessSupported(page, 'cdp');
		await open(page);
		const drag = await desktopDrag(page, ['n.png'], PHOTO);
		await drag.over(await pointIn(page, [1, 1], 0.75));
		await expect.poll(() => cue(page)).toEqual({ dragging: true, edge: 'right', tick: 1 });
		expect(await arrowShows(page, 'next')).toBe(false);
		// The line runs the picture's height, not up into the title line.
		const line = (await page.locator('.carousel-edge').boundingBox())!;
		const slide = (await page.locator("[data-block-path='[1,1]']").boundingBox())!;
		expect(Math.abs(line.y - slide.y)).toBeLessThanOrEqual(1);
		expect(Math.abs(line.y + line.height - (slide.y + slide.height))).toBeLessThanOrEqual(1);
		await drag.over(await pointIn(page, [1, 1], 0.25));
		await expect.poll(() => cue(page)).toEqual({ dragging: true, edge: 'left', tick: 0 });
		// The whole title line is the first slot, the dots and the `+` drawn over it included.
		for (const at of [
			pointIn(page, [1, 0], 0.6),
			centreOf(page, '.carousel-dot', 2),
			centreOf(page, '.carousel-add')
		]) {
			await drag.over(await at);
			await expect.poll(() => cue(page)).toEqual({ dragging: true, edge: 'left', tick: 0 });
		}
		await drag.over(await pointIn(page, [0]));
		await expect.poll(() => cue(page)).toEqual({ dragging: false, edge: null, tick: -1 });
		await drag.cancel(await pointIn(page, [0]));
	});

	test('an empty carousel takes the line under its hint, and its frame stays shut', async ({
		page
	}) => {
		skipUnlessSupported(page, 'cdp');
		const editor = await open(page, EMPTY);
		const height = (await page.locator('.carousel').boundingBox())!.height;
		const drag = await desktopDrag(page, ['n.png'], PHOTO);
		await drag.over(await pointIn(page, [1, 1]));
		await expect.poll(() => cue(page).then((c) => c.dragging)).toBe(true);
		const line = await page.evaluate(
			() => getComputedStyle(document.querySelector('.carousel-empty')!, '::after').content
		);
		expect(line).not.toBe('none');
		expect((await page.locator('.carousel').boundingBox())!.height).toBe(height);
		expect(await carouselState(page).then((s) => s.layout)).toBe('empty');
		await drag.cancel(await pointIn(page, [1, 1]));
		expect(await source(editor)).toBe(EMPTY);
	});
});

test.describe('the `+`', () => {
	// [row, the carousel, the names picked, the bytes after]
	const ROWS: [string, string, string[], string][] = [
		['one picture: after the slide shown', THREE, ['n.png'], carousel(A, N, B, C)],
		['three: in file order', THREE, ['n.png', 'm.png', 'l.png'], carousel(A, N, M, L, B, C)],
		['on an empty carousel: a blank line off both colons', EMPTY, ['n.png'], EMPTY_N],
		['on a carousel with nothing between its colons', BARE, ['n.png'], EMPTY_N],
		[
			'on a bare carousel in a bare note: the carousel’s lines only',
			NESTED_BARE,
			['n.png'],
			NESTED_BARE.replace(':::carousel\n', `:::carousel\n\n${N}\n\n`)
		]
	];
	for (const [name, before, names, after] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page, before);
			await setResponses(page, [{ markdown: N, hold: true }, { markdown: M }, { markdown: L }]);
			await caretInAfter(editor);
			const typing = await standing(page);
			await pickFiles(page, names);
			await called(page, 1);
			const was = await standing(page);
			expect(was.focus, 'the press takes focus out of the text').not.toBe(typing.focus);
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(after);
			expect(await standing(page)).toEqual(was);
			await editor.focusBlockAtPath([2], 0);
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => source(editor)).toBe(before);
		});

	test('the empty line offers “add pictures”, which opens the chooser too', async ({ page }) => {
		const editor = await open(page, EMPTY);
		await setResponses(page, [{ markdown: N }]);
		await expect(page.locator('.carousel-empty')).toHaveText(
			'No pictures yet. Drop or paste some, or add pictures.'
		);
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'add pictures', exact: true }).click();
		await (await chooser).setFiles({ name: 'n.png', mimeType: 'image/png', buffer: PHOTO });
		await expect.poll(() => source(editor)).toBe(EMPTY_N);
	});

	test('no image import from the host, no `+`', async ({ page }) => {
		await open(page, THREE, false);
		await hoverInPlace(page.locator('.carousel'));
		await expect(page.locator('.carousel-add')).toHaveCount(0);
		await expect(page.locator('.carousel-empty')).toHaveCount(0);
	});

	test('reading mode draws no `+`', async ({ page }) => {
		const editor = await open(page);
		await editor.setPresentationMode('reading');
		await expect(page.locator('.carousel-add')).toHaveCount(0);
	});
});

test.describe('the wait, and a failed import', () => {
	test('a slow import shows the picture dimmed in the frame, then lands', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ markdown: N, hold: true }]);
		await pickFiles(page, ['n.png']);
		await called(page, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveAttribute('src', /^blob:/);
		await expect(page.locator('.carousel-dot.waiting')).toHaveCount(1);
		expect(await caption(page)).toBe('Adding n.png…');
		expect(await source(editor)).toBe(THREE);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
		await expect(page.locator('img.carousel-waiting')).toHaveCount(0);
		await expectShown(page, 1);
		await expect.poll(() => caption(page)).toBe('Picture 2 of 4, N');
	});

	test('while a picture waits, none moves by its dot or the menu', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ markdown: N, hold: true }]);
		await pickFiles(page, ['n.png']);
		await called(page, 1);
		await expect(page.locator('.carousel-dot.waiting')).toHaveCount(1);
		const [first, last] = [
			(await centreOf(page, '.carousel-dot', 0)) as { x: number; y: number },
			(await centreOf(page, '.carousel-dot', 3)) as { x: number; y: number }
		];
		await page.mouse.move(first.x, first.y);
		await page.mouse.down();
		await page.mouse.move(last.x + 5, last.y, { steps: 5 });
		await expect(page.locator('.carousel-tick')).toHaveCount(0);
		await page.mouse.up();
		await page.mouse.click(first.x, first.y, { button: 'right' });
		for (const name of ['Move picture left', 'Move picture right'])
			await expect(page.getByRole('menuitem', { name })).toBeDisabled();
		await page.keyboard.press('Escape');
		expect(await source(editor)).toBe(THREE);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
	});

	test('the waiting picture stands alone: the slide shown before it is covered', async ({
		page
	}) => {
		await open(page);
		await setResponses(page, [{ markdown: N, hold: true }]);
		await pickFiles(page, ['n.png']);
		await called(page, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(1);
		// With the dimmed picture hidden, what's left is behind it: one wash, or the slide showing through.
		await page.addStyleTag({ content: 'img.carousel-waiting { visibility: hidden }' });
		const frame = (await page.locator('.carousel-frame').boundingBox())!;
		/** The brightness in the frame's middle row, `fx` of the way across it. */
		const shade = async (fx: number) => {
			const [x, y] = [frame.x + frame.width * fx, frame.y + frame.height / 2].map(Math.round);
			const clip = { x, y, width: 8, height: 8 };
			const shot = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
			return page.evaluate(async (shot) => {
				const bytes = Uint8Array.from(atob(shot), (char) => char.charCodeAt(0));
				const pixels = await createImageBitmap(new Blob([bytes]));
				const ink = document.createElement('canvas').getContext('2d')!;
				ink.drawImage(pixels, 0, 0);
				const { data } = ink.getImageData(0, 0, pixels.width, pixels.height);
				return data.reduce((sum, value) => sum + value, 0) / data.length;
			}, shot);
		};
		// Chromium dithers the wash, so two places on it can be a shade apart.
		const apart = Math.abs((await shade(0.5)) - (await shade(0.1)));
		expect(apart, 'the slide shown before shows through the wait').toBeLessThan(1.5);
		await releaseImport(page);
	});

	test('a dropped picture waits too', async ({ page }) => {
		skipUnlessSupported(page, 'cdp');
		const editor = await open(page);
		await setResponses(page, [{ markdown: N, hold: true }]);
		await dropAt(page, ['n.png'], (p) => pointIn(p, [1, 1], 0.75));
		await called(page, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(1);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
	});

	test('drawn again after scrolling away, the carousel still shows the picture waiting', async ({
		page
	}) => {
		const tail = Array.from({ length: 300 }, (_, i) => `Line ${i}`).join('\n\n');
		const editor = await open(page, `${THREE}\n${tail}\n`);
		await setResponses(page, [{ markdown: N, hold: true }]);
		await pickFiles(page, ['n.png']);
		await called(page, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(1);
		await caretInAfter(editor);
		await wheelUntil(page, 3000, 0);
		await wheelUntil(page, -3000, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(1);
		await expect(page.locator('.carousel-dot.waiting')).toHaveCount(1);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(`${carousel(A, N, B, C)}\n${tail}\n`);
	});

	// [row, where the caret goes and what's typed, the bytes after, the caret after, the slot it
	// lands at, which the frame shows]
	const TYPING: [string, (editor: PluginsPage) => Promise<void>, string, Caret, number][] = [
		[
			'letters typed in `After` stay, the caret after them',
			async (editor) => {
				await caretInAfter(editor);
				await editor.page.keyboard.type('xyz');
			},
			carousel(A, N, B, C).replace('After', 'Afterxyz'),
			{ path: [2], offset: 8 },
			1
		],
		[
			'letters typed on the title line stay, the caret after them',
			async (editor) => {
				await editor.focusBlockAtPath([1, 0], ':::carousel Hike'.length);
				await editor.page.keyboard.type('xy');
			},
			carousel(A, N, B, C).replace('Hike', 'Hikexy'),
			{ path: [1, 0], offset: ':::carousel Hikexy'.length },
			1
		],
		[
			'a letter typed after the next slide’s picture stays, the caret after it',
			async (editor) => {
				await caretBeside(editor, 2);
				await editor.page.keyboard.type('z');
			},
			carousel(A, N, `${B}z`, C),
			{ path: [1, 3], offset: B.length + 1 },
			1
		],
		[
			'Enter at the shown slide’s start: the slot moves down one, and the frame follows it',
			async (editor) => {
				await caretBeside(editor, 1, 'before');
				await editor.page.keyboard.press('Enter');
			},
			carousel(A, N, B, C).replace('Hike\n\n', 'Hike\n\n\n'),
			{ path: [1, 2], offset: 0 },
			2
		]
	];
	for (const [name, act, after, caret, shown] of TYPING)
		test(`while it waits, ${name}`, async ({ page }) => {
			const editor = await open(page);
			await setResponses(page, [{ markdown: N, hold: true }]);
			await pickFiles(page, ['n.png']);
			await called(page, 1);
			await act(editor);
			// The ring stands at the slot the ticket reads now, among the slides typed around it.
			await expect.poll(() => page.locator('.carousel-dots > *').evaluateAll(ringAt)).toBe(shown);
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(after);
			expect(await standing(page).then((s) => s.caret?.focus)).toEqual(caret);
			await expectShown(page, shown);
		});

	test('a failed import says so in the caption, and Dismiss takes it away', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ reject: true }]);
		await pickFiles(page, ['n.png']);
		await expect.poll(() => caption(page)).toBe("Couldn't add n.png. Retry Dismiss");
		expect(await source(editor)).toBe(THREE);
		await page.getByRole('button', { name: 'Dismiss' }).click();
		await expect.poll(() => caption(page)).toBe('Picture 1 of 3, The ridge');
	});

	test('Retry hands the same picture over again, at its slot', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ reject: true }, { markdown: N }]);
		await pickFiles(page, ['n.png']);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
		await called(page, 2);
		await expect.poll(() => caption(page)).toBe('Picture 2 of 4, N');
	});

	test('the first of three failing: two land, the note names the first, Retry puts it first', async ({
		page
	}) => {
		const editor = await open(page);
		await setResponses(page, [{ reject: true }, { markdown: M }, { markdown: L }]);
		await pickFiles(page, ['n.png', 'm.png', 'l.png']);
		await expect.poll(() => source(editor)).toBe(carousel(A, M, L, B, C));
		expect(await caption(page)).toBe("Couldn't add n.png. Retry Dismiss");
		await setResponses(page, [{ markdown: N }]);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect.poll(() => source(editor)).toBe(carousel(A, N, M, L, B, C));
	});

	test('the middle of three failing: Retry puts it back between the two that landed', async ({
		page
	}) => {
		const editor = await open(page);
		await setResponses(page, [{ markdown: N }, { reject: true }, { markdown: L }]);
		await pickFiles(page, ['n.png', 'm.png', 'l.png']);
		await expect.poll(() => source(editor)).toBe(carousel(A, N, L, B, C));
		expect(await caption(page)).toBe("Couldn't add m.png. Retry Dismiss");
		await setResponses(page, [{ markdown: M }]);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect.poll(() => source(editor)).toBe(carousel(A, N, M, L, B, C));
	});

	test('a declined picture leaves quietly', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ markdown: null }]);
		await pickFiles(page, ['n.png']);
		await called(page, 1);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(0);
		expect(await caption(page)).toBe('Picture 1 of 3, The ridge');
		expect(await source(editor)).toBe(THREE);
	});
});

test.describe('a picture pasted in a carousel', () => {
	/** A picture pasted at the caret, its import answered as `answers` say. */
	async function pastePicture(page: Page, answers: ImagePasteResponse[], calls = 1) {
		await setResponses(page, answers);
		await pasteFiles(page, [{ name: 'n.png', type: 'image/png' }]);
		await called(page, calls);
	}

	const ringSlot = (page: Page) => page.locator('.carousel-dots > *').evaluateAll(ringAt);
	const caret = (page: Page) => standing(page).then((s) => s.caret?.focus);

	// [row, the carousel, where the paste is, the ring's slot (null: the wait is in the empty line),
	// the bytes after, the slide it lands in]
	type At = (editor: PluginsPage) => Promise<unknown>;
	const ROWS: [string, string, At, number | null, string, number][] = [
		['at a slide’s end: after it', THREE, (e) => caretBeside(e, 1), 1, carousel(A, N, B, C), 2],
		[
			'at a slide’s start: before it',
			THREE,
			(e) => caretBeside(e, 2, 'before'),
			1,
			carousel(A, N, B, C),
			2
		],
		[
			'with a picture selected: after it',
			THREE,
			(e) => clickInPlace(e.page.locator("[data-block-path='[1,1]'] img")),
			1,
			carousel(A, N, B, C),
			2
		],
		[
			'on an empty carousel’s blank slide: a blank line off both colons',
			EMPTY,
			(e) => e.focusBlockAtPath([1, 1], 0),
			null,
			EMPTY_N,
			1
		],
		[
			'at the title’s end: first',
			THREE,
			(e) => e.focusBlockAtPath([1, 0], 4),
			0,
			carousel(N, A, B, C),
			1
		]
	];
	for (const [name, before, stand, ring, after, slide] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page, before);
			await stand(editor);
			await pastePicture(page, [{ markdown: N, hold: true }]);
			// It waits as a dropped picture does, at the slot it will land at.
			if (ring === null)
				await expect(page.locator('.carousel-empty')).toContainText('Adding n.png…');
			else {
				await expect(page.locator('img.carousel-waiting')).toHaveAttribute('src', /^blob:/);
				await expect.poll(() => ringSlot(page)).toBe(ring);
				expect(await caption(page)).toBe('Adding n.png…');
			}
			expect(await source(editor)).toBe(before);
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(after);
			await expect(page.locator('img.carousel-waiting')).toHaveCount(0);
			// Nothing moved meanwhile, so the picture is selected, its caret after it.
			await expectSelected(page, slide);
			expect(await caret(page)).toEqual({ path: [1, slide], offset: N.length });
		});

	const pick = async (page: Page) => {
		await clickInPlace(page.locator("[data-block-path='[1,1]'] img"));
		await expectSelected(page, 1);
	};

	// [route, the paste over the first picture, the slides it lands]
	const ROUTES: [string, (editor: PluginsPage) => Promise<unknown>, string[]][] = [
		[
			'two pictures at once',
			async (e) => {
				await setResponses(e.page, [{ markdown: N }, { markdown: M }]);
				await pasteFiles(e.page, [
					{ name: 'n.png', type: 'image/png' },
					{ name: 'm.png', type: 'image/png' }
				]);
			},
			[N, M]
		],
		[
			'a picture’s Markdown',
			async (e) => {
				await e.seedClipboard(N);
				await e.paste();
			},
			[N]
		],
		[
			'two pictures’ Markdown',
			async (e) => {
				await e.seedClipboard(`${N}\n\n${M}`);
				await e.paste();
			},
			[N, M]
		],
		[
			'the menu’s Paste',
			async (e) => {
				await e.seedClipboard(N);
				await clickInPlace(e.page.locator("[data-block-path='[1,1]'] img"), { button: 'right' });
				await clickInPlace(e.page.getByRole('menuitem', { name: 'Paste', exact: true }));
			},
			[N]
		],
		[
			'the picture itself, copied',
			async (e) => {
				await e.page.keyboard.press('ControlOrMeta+c');
				await e.clipboard.waitForContains(A, 5000);
				await e.paste();
			},
			[A]
		]
	];
	for (const [route, paste, landed] of ROUTES)
		test(`with a picture selected, ${route}: after it, in one undo step`, async ({ page }) => {
			const editor = await open(page);
			await pick(page);
			await paste(editor);
			await expect.poll(() => source(editor)).toBe(carousel(A, ...landed, B, C));
			await expectSelected(page, 1 + landed.length);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(THREE);
			await expectSelected(page, 1);
		});

	test('text pasted over a selected picture takes its place', async ({ page }) => {
		const editor = await open(page);
		await pick(page);
		await editor.seedClipboard('words');
		await editor.paste();
		await expect.poll(() => source(editor)).toBe(carousel('words', B, C));
	});

	// Each box around a picture that is no slide.
	const AROUND: [string, (picture: string) => string][] = [
		['on its own', (picture) => `${picture}\n`],
		['in a note', (picture) => `:::note T\n${picture}\n:::\n`],
		[
			'in a details block',
			(picture) => `<details open>\n<summary>S</summary>\n\n${picture}\n\n</details>\n`
		]
	];
	for (const [where, around] of AROUND)
		test(`outside a carousel, ${where}: a selected picture is replaced`, async ({ page }) => {
			const editor = await open(page, around(A));
			await clickInPlace(page.locator('[data-image-widget] img'));
			await expect(pictureUi(page)).toBeVisible();
			await pastePicture(page, [{ markdown: N }]);
			await expect.poll(() => source(editor)).toBe(around(N));
			await expect(pictureUi(page)).toHaveCount(0);
		});

	test('three pictures pasted one after another are three slides', async ({ page }) => {
		const editor = await open(page);
		await editor.focusBlockAtPath([1, 0], ':::carousel Hike'.length);
		const landed: string[] = [];
		for (const picture of [N, M, L]) {
			await pastePicture(page, [{ markdown: picture }], landed.length + 1);
			landed.push(picture);
			await expect.poll(() => source(editor)).toBe(carousel(...landed, A, B, C));
			await expectSelected(page, landed.length);
		}
	});

	test('letters typed in `After` while it waits stay, the caret after them', async ({ page }) => {
		const editor = await open(page);
		await caretBeside(editor, 1);
		await pastePicture(page, [{ markdown: N, hold: true }]);
		await caretInAfter(editor);
		await page.keyboard.type('xyz');
		await expect.poll(() => ringSlot(page)).toBe(1);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C).replace('After', 'Afterxyz'));
		expect(await caret(page)).toEqual({ path: [2], offset: 'Afterxyz'.length });
	});

	test('a failed paste says so, and Retry lands it at its slot as the carousel’s own add', async ({
		page
	}) => {
		const editor = await open(page);
		await caretBeside(editor, 1);
		await pastePicture(page, [{ reject: true }, { markdown: N }]);
		await expect.poll(() => caption(page)).toBe("Couldn't add n.png. Retry Dismiss");
		expect(await source(editor)).toBe(THREE);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
		await called(page, 2);
		await expectShown(page, 1);
		// A named place moves no caret, so none is put after the picture.
		expect(await caret(page)).not.toEqual({ path: [1, 2], offset: N.length });
	});

	test('a failed paste’s note goes on Dismiss', async ({ page }) => {
		const editor = await open(page);
		await caretBeside(editor, 1);
		await pastePicture(page, [{ reject: true }]);
		await expect.poll(() => caption(page)).toBe("Couldn't add n.png. Retry Dismiss");
		await page.getByRole('button', { name: 'Dismiss' }).click();
		await expect.poll(() => caption(page)).toBe('Picture 1 of 3, The ridge');
		expect(await source(editor)).toBe(THREE);
	});

	test('a failed paste with a picture selected leaves it so; retried, it lands after', async ({
		page
	}) => {
		const editor = await open(page);
		await pick(page);
		await pastePicture(page, [{ reject: true }, { markdown: N }]);
		await expect.poll(() => caption(page)).toBe("Couldn't add n.png. Retry Dismiss");
		expect(await source(editor)).toBe(THREE);
		await expectSelected(page, 1);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect.poll(() => source(editor)).toBe(carousel(A, N, B, C));
	});

	// [row, the page's width, the picture]: smaller than the frame, and larger than it on both sides.
	const SIZES: [string, number, string][] = [
		['a picture smaller than the frame', 900, 'sunset-120x80'],
		['one larger than the frame', 375, 'mountain-500x350']
	];
	for (const [name, width, picture] of SIZES)
		test(`${name} waits at the size and place it lands at`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			const editor = await open(page);
			await caretBeside(editor, 1);
			const file = `test-fixtures/photos/${picture}.png`;
			const landing = `![N](/${file})`;
			await setResponses(page, [{ markdown: landing, hold: true }]);
			const base64 = readFileSync(resolve('static', file)).toString('base64');
			await pasteFiles(page, [{ name: 'n.png', type: 'image/png', base64 }]);
			await called(page, 1);
			const drawn = async (img: Locator) => {
				await waitForImagesDecoded(img);
				const { x, y, width, height } = (await img.boundingBox())!;
				return [x, y, width, height].map(Math.round);
			};
			const waited = await drawn(page.locator('img.carousel-waiting'));
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(carousel(A, landing, B, C));
			await expect(page.locator('img.carousel-waiting')).toHaveCount(0);
			await expectShown(page, 1);
			expect(await drawn(page.locator("[data-block-path='[1,2]'] img"))).toEqual(waited);
		});

	test('a picture pasted in `Before` draws no wait in the carousel', async ({ page }) => {
		const editor = await open(page);
		await caretInBefore(editor);
		await pastePicture(page, [{ markdown: N, hold: true }]);
		await editor.waitForRenderFlush();
		await expect(page.locator('.carousel-dot.waiting')).toHaveCount(0);
		await expect(page.locator('img.carousel-waiting')).toHaveCount(0);
		expect(await caption(page)).toBe('Picture 1 of 3, The ridge');
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(THREE.replace('Before', `Before${N}`));
		expect(await caret(page)).toEqual({ path: [0], offset: 'Before'.length + N.length });
	});
});
