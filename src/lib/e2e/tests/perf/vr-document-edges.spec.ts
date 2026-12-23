import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { isWebKit, skipUnlessSupported } from '../../browser-engine';
import { clickInPlace } from '../../click-in-place';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { gotoPageScroll, settleFrames } from './vr-helpers';

// A reader who asks for the document's end or start gets there in one go, whatever the guesses
// below or above were (requirements/perf/vr-document-edges.md).

test.use({ viewport: { width: 1280, height: 720 } });

interface Layout {
	name: string;
	open(page: Page): Promise<void>;
}

const LAYOUTS: Layout[] = [
	{ name: 'self', open: (page) => gotoReady(page, '/test/editor') },
	{ name: 'host window', open: (page) => gotoPageScroll(page) },
	{ name: 'host box', open: (page) => gotoReady(page, '/test/plugins?scroll=host') }
];

// Wide letters wrap more lines than the height guess counts, so the blocks mounting on the way
// measure taller than the page had them.
const paragraph = (i: number) => `Paragraph ${i} ${'WWW MMM www mmm '.repeat(1 + (i % 7) * 4)}end`;
const documentOf = (blocks: number) =>
	Array.from({ length: blocks }, (_, i) => paragraph(i)).join('\n\n') + '\n';

/** The scroll container's position: how far from its top and from its end it sits. */
function edges(page: Page): Promise<{ top: number; toEnd: number }> {
	return page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		let box: Element = root;
		if (root.dataset.scrollMode === 'host') {
			box = document.scrollingElement!;
			for (let up = root.parentElement; up; up = up.parentElement) {
				if (/(auto|scroll)/.test(getComputedStyle(up).overflowY)) {
					box = up;
					break;
				}
			}
		}
		return { top: box.scrollTop, toEnd: box.scrollHeight - box.clientHeight - box.scrollTop };
	});
}

/** Waits for the scroll and the page height to stop changing: the key's scroll and the heights it
 *  mounted have both landed. */
async function settled(page: Page): Promise<{ top: number; toEnd: number }> {
	let last = '';
	await expect
		.poll(
			async () => {
				await settleFrames(page);
				const now = JSON.stringify(await edges(page));
				const still = now === last;
				last = now;
				return still;
			},
			{ intervals: [100] }
		)
		.toBe(true);
	return JSON.parse(last);
}

async function load(page: Page, layout: Layout, blocks: number): Promise<EditorPage> {
	const editor = new EditorPage(page);
	await layout.open(page);
	await editor.loadContent(documentOf(blocks));
	await editor.setPresentationMode('reading');
	await editor.waitForRenderFlush();
	await clickInPlace(page.locator('[data-block-path="[0]"]'));
	await settleFrames(page);
	return editor;
}

/** A thumb dragged to the bottom: the scroll follows the pointer, with no key, wheel or press on
 *  the content to say so. */
async function dragThumbToEnd(page: Page): Promise<void> {
	for (let step = 1; step <= 20; step++) {
		await page.evaluate((part) => {
			const root = document.querySelector('.editor') as HTMLElement;
			let box: Element = root;
			if (root.dataset.scrollMode === 'host') {
				box = document.scrollingElement!;
				for (let up = root.parentElement; up; up = up.parentElement) {
					if (/(auto|scroll)/.test(getComputedStyle(up).overflowY)) {
						box = up;
						break;
					}
				}
			}
			box.scrollTop = (box.scrollHeight - box.clientHeight) * part;
		}, step / 20);
		await settleFrames(page);
	}
}

for (const layout of LAYOUTS) {
	for (const blocks of [60, 600]) {
		test.describe(`${layout.name}, ${blocks} paragraphs, reading mode`, () => {
			for (const key of ['End', edgeKey('blockEnd')]) {
				test(`one ${key} reaches the end`, async ({ page }) => {
					if (key !== 'End') skipUnlessSupported(page, 'modEndScroll');
					await load(page, layout, blocks);
					await page.keyboard.press(key);
					expect((await settled(page)).toEnd).toBeLessThan(1);
				});
			}

			test('a thumb dragged to the bottom stays at the end', async ({ page }) => {
				await load(page, layout, blocks);
				await dragThumbToEnd(page);
				expect((await settled(page)).toEnd).toBeLessThan(1);
			});

			test('one Home from the end reaches the top', async ({ page }) => {
				await load(page, layout, blocks);
				await page.keyboard.press('End');
				await settled(page);
				// Focus back in the editor: the block the click focused is far above by now.
				await clickInPlace(page.locator('.editor [data-block-path]').last());
				await page.keyboard.press('Home');
				expect((await settled(page)).top).toBeLessThan(1);
			});
		});
	}
}

test("host window: Home from the end reaches the top with the editor's focus gone", async ({
	page
}) => {
	await load(page, LAYOUTS[1], 600);
	await page.keyboard.press('End');
	await settled(page);
	// The block the click focused unmounted on the way down, so the key starts from the page.
	await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
	await page.keyboard.press('Home');
	expect((await settled(page)).top).toBeLessThan(1);
});

test.describe('the end lets go once it has settled', () => {
	test('a peer paragraph appended below leaves the last lines where they are', async ({ page }) => {
		const editor = await load(page, LAYOUTS[0], 600);
		await page.keyboard.press('End');
		await settled(page);
		const lastY = () =>
			page.evaluate(
				() => document.querySelector('[data-block-path="[599]"]')!.getBoundingClientRect().top
			);
		const before = await lastY();

		const end = (await editor.bridge.getSource()).length;
		await page.evaluate((at) => (window as any).__test.peerWrite(at, at, '\nAppended.\n'), end);
		await editor.bridge.waitForSourceContains('Appended.');
		await settled(page);
		expect(Math.abs((await lastY()) - before)).toBeLessThan(1);
	});

	test('a chord the browser scrolls nowhere by holds nothing for later', async ({ page }) => {
		test.skip(!isWebKit(page), 'Ctrl+End scrolls to the end in the other engines');
		const editor = await load(page, LAYOUTS[0], 600);
		// Far from both edges, so a page taken to one shows.
		const dragThumbTo = (top: number) =>
			page.evaluate((to) => (document.querySelector('.editor')!.scrollTop = to), top);
		await dragThumbTo(700);
		await settled(page);
		await page.keyboard.press('ControlOrMeta+End');
		expect((await settled(page)).top).toBeLessThan(1000);
		// Longer than any key's own scroll takes to start, so the drag can't be taken for it.
		await page.waitForTimeout(1200);
		await dragThumbTo(1000);
		const { top } = await settled(page);
		expect(top).toBeLessThan(1500);
		await page.evaluate(() => (window as any).__test.peerWrite(3, 3, 'peer words '.repeat(40)));
		await editor.bridge.waitForSourceContains('peer words');
		// The write above grows its paragraph by a few lines, and the page follows by those alone.
		expect(Math.abs((await settled(page)).top - top)).toBeLessThan(300);
	});

	test('a wheel up after End is not pulled back down', async ({ page }) => {
		await load(page, LAYOUTS[0], 600);
		await page.keyboard.press('End');
		let { toEnd } = await settled(page);
		await page.mouse.move(640, 400);
		// WebKit on Linux animates the wheel, and a height correction on the way ends the animation,
		// so one turn can stop short: each turn must leave the reader further up.
		while (toEnd <= 1000) {
			const before = toEnd;
			await page.mouse.wheel(0, -1500);
			await expect.poll(async () => (await edges(page)).toEnd).toBeGreaterThan(before);
			({ toEnd } = await settled(page));
			expect(toEnd).toBeGreaterThan(before);
		}
	});

	test('live mode: End moves the caret and not the page', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(documentOf(600));
		await editor.focusBlockStart(0);
		await page.keyboard.press('End');
		expect((await settled(page)).top).toBe(0);
	});
});
