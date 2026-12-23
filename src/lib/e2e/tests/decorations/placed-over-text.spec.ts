import { createRequire } from 'node:module';
import { test, expect } from '../../fixtures';
import type { Page, Route } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { gotoReady } from '../../goto-ready';
import { clickInPlace } from '../../click-in-place';
import { textRunCenter } from '../../text-runs';
import {
	openImageField,
	waitForAllImagesLoaded,
	waitForImagesDecoded
} from '../blocks/image/helpers';
import { openCardOn } from '../presentation/link-card-helpers';
import { PluginsPage } from '../plugins/helpers';
import { expectShown, openCarousel } from '../plugins/carousel-helpers';

/**
 * What the editor draws over its blocks from outside them stays on what it marks, whatever moves
 * it (requirements/decorations/placed-over-text.md): a `view.overlay` and a `view.pin` at a byte, the
 * link card and the picture's ring, each through every way the text under it moves.
 */

type Drawn = 'overlay' | 'pin' | 'card' | 'ring';

const LINK = '[spot](https://example.com)';
const LINE = `a **bold** then ${LINK} or ![cat|80](/test-fixtures/sample.png) mark end`;

interface Place {
	left: number;
	top: number;
}
interface Places {
	/** Where the drawn element is; null while it is hidden or not there. */
	drawn: Place | null;
	/** Where it belongs; null while its text is not mounted. */
	marked: Place | null;
}

const places = (page: Page, what: Drawn): Promise<Places> =>
	page.evaluate(
		({ what, link }) => {
			const t = (window as any).__test;
			const at = (el: Element | undefined | null) => {
				if (!el || (el as HTMLElement).style.visibility === 'hidden') return null;
				const { left, top } = el.getBoundingClientRect();
				return { left, top };
			};
			if (what === 'ring') {
				const widgets = document.querySelectorAll('.editor [data-image-widget]');
				return {
					drawn: at(document.querySelector('[data-image-overlay]')),
					marked: at(widgets[widgets.length - 1])
				};
			}
			const source: string = t.getSource();
			const from = source.indexOf(what === 'card' ? link : 'mark end');
			const to = from + (what === 'card' ? link.length : 1);
			const box = what === 'pin' ? t.view.caretBoxAt(from) : t.view.boxesOf(from, to)[0];
			const el = what === 'card' ? '.md-link-card-anchor' : `[data-testid="view-${what}"]`;
			// The card hangs under its link, the overlay sits on its character's corner.
			const marked = box && {
				left: box.left,
				top: what === 'card' ? box.top + box.height : box.top
			};
			return { drawn: at(document.querySelector(el)), marked: marked ?? null };
		},
		{ what, link: LINK }
	);

/** How far the drawn element sits off what it marks, in px; null with either of them missing. */
async function drift(page: Page, what: Drawn): Promise<number | null> {
	const { drawn, marked } = await places(page, what);
	if (!drawn || !marked) return null;
	return Math.max(Math.abs(drawn.left - marked.left), Math.abs(drawn.top - marked.top));
}

const onItsMark = (page: Page, what: Drawn) =>
	expect.poll(() => drift(page, what), { message: `the ${what} is on its mark` }).toBeLessThan(1.5);

async function draw(editor: EditorPage, what: Drawn): Promise<void> {
	const { page } = editor;
	if (what === 'card') await openCardOn(editor, page, 'spot');
	else if (what === 'ring') {
		await clickInPlace(page.locator('.editor [data-image-widget]').last());
		await page.locator('.md-image-properties').waitFor({ state: 'visible' });
	} else {
		await page.evaluate((what) => {
			const t = (window as any).__test;
			t.view[what](t.getSource().indexOf('mark end'));
		}, what);
	}
	await onItsMark(page, what);
	// Past the first size report, which places everything again and would hide a missed move.
	await editor.waitForResizeObserverFlush();
}

/** Draws `what`, runs `move`, and holds that the text moved under it and it went along. */
async function goesAlong(
	editor: EditorPage,
	what: Drawn,
	move: () => Promise<unknown>
): Promise<void> {
	const { page } = editor;
	await draw(editor, what);
	const before = (await places(page, what)).marked!;
	await move();
	const moved = async () => {
		const { marked } = await places(page, what);
		return marked && Math.abs(marked.left - before.left) + Math.abs(marked.top - before.top);
	};
	await expect.poll(moved, { message: 'the text moved' }).toBeGreaterThan(5);
	await onItsMark(page, what);
}

/** Holds the answer to every request for `url` until the returned call. */
async function hold(
	page: Page,
	url: string,
	answer: Parameters<Route['fulfill']>[0]
): Promise<() => void> {
	let land = () => {};
	const held = new Promise<void>((done) => (land = done));
	await page.route(url, async (route) => {
		await held;
		await route.fulfill(answer);
	});
	return land;
}

const FACE = createRequire(import.meta.url).resolve(
	'@fontsource/inter/files/inter-latin-400-normal.woff2'
);

for (const what of ['overlay', 'pin', 'card', 'ring'] as const) {
	test.describe(`the ${what}`, () => {
		test('goes along when a box inside the document scrolls', async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await page.addStyleTag({
				content: '.editor .blockquote-block { max-height: 160px; overflow-y: auto; }'
			});
			await editor.loadContent(`> ${LINE}\n${'>\n> more\n'.repeat(5)}`);
			await waitForAllImagesLoaded(page);
			await goesAlong(editor, what, () =>
				page.evaluate(() => {
					document.querySelector('.editor .blockquote-block')!.scrollTop = 24;
				})
			);
		});

		test('goes along when a late font moves the text and no block changes height', async ({
			page
		}) => {
			const land = await hold(page, '**/late-face.woff2', {
				path: FACE,
				contentType: 'font/woff2'
			});
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await page.addStyleTag({
				content: '.test-harness { --font-editor: monospace !important; }'
			});
			await editor.loadContent(`${LINE}\n`);
			await waitForAllImagesLoaded(page);
			await page.addStyleTag({
				content: `@font-face { font-family: Late; font-display: swap; src: url(/late-face.woff2); }
					.test-harness.test-harness { --font-editor: Late, monospace !important; }
					.editor [data-block-path] { height: 90px; }`
			});
			await goesAlong(editor, what, async () => land());
		});

		test('goes along when the header grows', async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live&header=on');
			await editor.loadContent(`first\n\n${LINE}\n`);
			await waitForAllImagesLoaded(page);
			// The toggle's own click would close the card and drop the ring first.
			await goesAlong(editor, what, () =>
				page.evaluate(() =>
					document
						.querySelector('[data-testid="header-height-toggle"]')!
						.dispatchEvent(new MouseEvent('click', { bubbles: true }))
				)
			);
		});

		test('goes along when a picture above it finishes loading', async ({ page }) => {
			const land = await hold(page, '**/late.svg', {
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"/>',
				contentType: 'image/svg+xml'
			});
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await editor.loadContent(`![](/late.svg)\n\n${LINE}\n`);
			await waitForAllImagesLoaded(page, '.editor [data-block-path="[1]"]');
			await goesAlong(editor, what, async () => land());
		});

		test('goes along when the shorter of two pictures before it lands last, and its line keeps its height', async ({
			page
		}) => {
			const picture = (width: number, height: number) => ({
				body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
				contentType: 'image/svg+xml'
			});
			await page.route('**/tall.svg', (route) => route.fulfill(picture(60, 120)));
			const land = await hold(page, '**/late.svg', picture(80, 40));
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await editor.loadContent(`![tall](/tall.svg) ![late](/late.svg) ${LINE}\n`);
			const height = () =>
				page.evaluate(() => document.querySelector('.editor > .block-list')!.scrollHeight);
			const pictures = page.locator('.editor [data-image-widget] img');
			await waitForImagesDecoded(pictures.first());
			await waitForImagesDecoded(pictures.last());
			const before = await height();
			await goesAlong(editor, what, async () => land());
			expect(await height(), 'nothing changed height').toBe(before);
		});

		for (const scroller of ['the editor', 'the page'] as const) {
			test(`stays on it while blocks above window in and out as ${scroller} scrolls`, async ({
				page
			}) => {
				const editor = new EditorPage(page);
				if (scroller === 'the page') {
					await gotoReady(page, '/test/page-scroll');
					await editor.setPresentationMode('live');
					// The page holds its pictures back until a spec asks.
					await page.evaluate(() => (window as any).__pageScroll.loadDocumentImage());
				} else await editor.goto('?presentationMode=live');
				const uneven = (from: number) =>
					Array.from(
						{ length: 200 },
						(_, i) => `P${from + i} ${'words wide and narrow '.repeat(1 + ((i * 7) % 23))}\n`
					).join('\n');
				await editor.loadContent(`${uneven(0)}\n${LINE}\n\n${uneven(200)}`);
				await page.evaluate(() => {
					const t = (window as any).__test;
					return t.view.reveal(t.getSource().indexOf('mark end'), 'center');
				});
				await page.locator('.editor [data-image-widget]').waitFor();
				await waitForAllImagesLoaded(page);
				await draw(editor, what);
				await page.mouse.move(400, 360);
				for (const by of [-250, -500, -1500, -3000, 5000, 1000, -750]) {
					await page.mouse.wheel(0, by);
					await editor.waitForResizeObserverFlush();
					// Hidden with its block out of the window, and on its mark with the block in it.
					await expect
						.poll(async () => {
							const { drawn, marked } = await places(page, what);
							if (!marked) return drawn === null;
							return ((await drift(page, what)) ?? Infinity) < 1.5;
						})
						.toBe(true);
				}
			});
		}
	});
}

for (const what of ['overlay', 'pin'] as const)
	test.describe(`the ${what} on text scrolled out of a box inside the document`, () => {
		const scrolledBox = async (page: Page, selector: string, by: { left?: number; top?: number }) =>
			page.evaluate(
				({ selector, by }) =>
					document.querySelector(selector)!.scrollTo({ left: 0, top: 0, ...by }),
				{ selector, by }
			);
		const drawnAt = async (page: Page) => (await places(page, what)).drawn;

		const BOXES = {
			'a quote with a height': {
				source: `> ${LINE}\n${'>\n> more\n'.repeat(8)}`,
				box: '.editor .blockquote-block',
				by: { top: 120 }
			},
			'a code block with a long line': {
				source: `\`\`\`\n${'long '.repeat(20)}mark end ${'long '.repeat(80)}\n\`\`\`\n`,
				box: '.editor .code-block',
				by: { left: 1400 }
			}
		};
		for (const [name, { source, box, by }] of Object.entries(BOXES)) {
			test(`hides in ${name}, and is back once the text is`, async ({ page }) => {
				const editor = new EditorPage(page);
				await editor.goto();
				await page.addStyleTag({
					content: '.editor .blockquote-block { max-height: 90px; overflow-y: auto; }'
				});
				await editor.loadContent(source);
				await waitForAllImagesLoaded(page);
				await draw(editor, what);
				await scrolledBox(page, box, by);
				await expect.poll(() => drawnAt(page)).toBeNull();
				await scrolledBox(page, box, {});
				await expect.poll(() => drawnAt(page)).not.toBeNull();
				await onItsMark(page, what);
			});
		}

		test('hides with its slide as a carousel steps on, and is back with it', async ({ page }) => {
			await openCarousel(page);
			await page.evaluate((what) => {
				const t = (window as any).__test;
				t.view[what](t.getSource().indexOf('![The ridge]'));
			}, what);
			await expect.poll(() => drawnAt(page)).not.toBeNull();
			await clickInPlace(page.locator('.carousel-dot').nth(1));
			await expectShown(page, 1);
			await expect.poll(() => drawnAt(page)).toBeNull();
			await clickInPlace(page.locator('.carousel-dot').nth(0));
			await expectShown(page, 0);
			await expect.poll(() => drawnAt(page)).not.toBeNull();
		});
	});

test.describe('markers and sources showing on its line', () => {
	for (const what of ['overlay', 'pin'] as const)
		test(`the ${what} goes along when the caret shows the markers before it`, async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=preview-inline');
			await editor.loadContent(`first\n\n${LINE}\n`);
			await waitForAllImagesLoaded(page);
			const bold = await textRunCenter(page, 'bold');
			await goesAlong(editor, what, () => page.mouse.click(bold.x, bold.y));
		});

	test('the ring goes along when its alt field takes the focus and the markers hide', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto('?presentationMode=preview-block');
		await editor.loadContent(`first\n\n${LINE}\n`);
		await waitForAllImagesLoaded(page);
		await goesAlong(editor, 'ring', () => openImageField(page));
	});

	test('the card goes along when an arrow walks into a formula and shows its source', async ({
		page
	}) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('latex');
		await editor.setPresentationMode('live');
		await editor.loadContent(`first\n\na $x^2+y^2$ ${LINK} mark end\n`);
		await goesAlong(editor, 'card', async () => {
			for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
		});
	});
});
