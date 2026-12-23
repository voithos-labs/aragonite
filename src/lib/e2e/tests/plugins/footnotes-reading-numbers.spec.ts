import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { pointAtRaw } from '../../text-runs';
import { capturedErrors } from './helpers';
import { FootnotePage } from './footnotes-helpers';

// What a footnote definition's marker shows in reading mode
// (requirements/plugins/footnotes-reading-numbers.md).

const ORDERED = 'First[^rock] then[^where].\n\n[^where]: Second note.\n\n[^rock]: First note.\n';

interface Drawn {
	/** What a reader sees of the `[^label]` link: its painted text, then its own where it has width. */
	shown: string;
	/** The marker's width, in `ch` of its own font. */
	widthCh: number;
}

/** The marker of the definition at `path`, as drawn. */
function drawnMarker(page: Page, path: number[]): Promise<Drawn> {
	return page.evaluate((key) => {
		const link = document.querySelector(`[data-block-path='${key}'] .footnote-def-marker`)!;
		const painted = getComputedStyle(link, '::before').content;
		const own = document.createRange();
		own.selectNodeContents(link);
		const shown =
			(painted.startsWith('"') ? (JSON.parse(painted) as string) : '') +
			(own.getBoundingClientRect().width > 0 ? link.textContent : '');
		const box = link.parentElement!;
		const zero = box.appendChild(document.createElement('span'));
		zero.textContent = '0';
		const ch = zero.getBoundingClientRect().width;
		zero.remove();
		return { shown, widthCh: Math.round(box.getBoundingClientRect().width / ch) };
	}, JSON.stringify(path));
}

const shownAt = async (page: Page, path: number[]) => (await drawnMarker(page, path)).shown;

test.describe('footnotes: a definition shows its number in reading mode', () => {
	let editor: FootnotePage;
	test.beforeEach(({ page }) => {
		editor = new FootnotePage(page);
	});
	test.afterEach(async ({ page }) => {
		expect(await capturedErrors(page)).toEqual([]);
	});

	test('labels that are words, defined in another order, show their numbers', async ({ page }) => {
		await editor.load(ORDERED, 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('2');
		expect(await shownAt(page, [2])).toBe('1');
	});

	test('labels that are numbers, cited out of order, show the cited order', async ({ page }) => {
		await editor.load('See[^2] then[^1].\n\n[^1]: One.\n\n[^2]: Two.\n', 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('2');
		expect(await shownAt(page, [2])).toBe('1');
	});

	test('a definition inside a quote shows its number', async ({ page }) => {
		await editor.load('Cited[^b] and[^a].\n\n> [^a]: Quoted note.\n', 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('2');
	});

	test('the number takes its own width, so the text starts after it', async ({ page }) => {
		await editor.load(ORDERED, 'reading');
		await expect.poll(() => drawnMarker(page, [1])).toEqual({ shown: '2', widthCh: '2: '.length });
	});

	test('an uncited definition keeps its label, quotes and backslashes too', async ({ page }) => {
		await editor.load('Cite[^a"b\\c] here.\n\n[^a"b\\c]: Cited.\n\n[^d"e\\f]: Alone.\n', 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('1');
		expect(await drawnMarker(page, [2])).toEqual({
			shown: '[^d"e\\f]',
			widthCh: '[^d"e\\f]: '.length
		});
	});

	test('a reference added, undone and moved while editing renumbers the definitions', async ({
		page
	}) => {
		await editor.load('A[^x].\n\nB[^y].\n\n[^x]: Ex.\n\n[^y]: Why.\n', 'live');
		const numbers = async () => {
			await editor.setPresentationMode('reading');
			const shown = [await shownAt(page, [2]), await shownAt(page, [3])];
			await editor.setPresentationMode('live');
			return shown;
		};

		await editor.focusBlockAtPath([0], 0);
		await editor.typeText('[^y]');
		await editor.bridge.waitForSourceContains('[^y]A[^x]');
		expect(await numbers()).toEqual(['2', '1']);

		await editor.focusBlockAtPath([0], 0);
		await editor.undo();
		await editor.bridge.waitForSourceContains('\nB[^y]');
		expect(await editor.bridge.getSource()).toMatch(/^A\[\^x\]/);
		expect(await numbers()).toEqual(['1', '2']);

		await editor.focusBlockAtPath([0], 1);
		await page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceContains('B[^y].\n\nA[^x].');
		expect(await numbers()).toEqual(['2', '1']);
	});

	test('live mode shows the bytes, and reading the number, both ways', async ({ page }) => {
		await editor.load(ORDERED, 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('2');
		await editor.setPresentationMode('live');
		expect(await shownAt(page, [1])).toBe('[^where]');
		await editor.setPresentationMode('reading');
		expect(await shownAt(page, [1])).toBe('2');
	});

	test('a copy across the definition gives its source marker', async ({ page }) => {
		await editor.load(ORDERED, 'reading');
		await editor.seedClipboard('SENTINEL');
		const from = await pointAtRaw(page, [0], 0);
		const to = await pointAtRaw(page, [1, 0], 'Second'.length);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('ControlOrMeta+c');

		await editor.waitForClipboardContains('Second');
		expect((await editor.readClipboard()).replace(/\r\n/g, '\n')).toBe(
			'First[^rock] then[^where].\n\n[^where]: Second'
		);
	});

	test('the number is the way back, by click and by key', async ({ page }) => {
		await editor.load(ORDERED, 'reading');
		await expect.poll(() => shownAt(page, [1])).toBe('2');
		const firstCitation = editor.refs(0).nth(1);

		await editor.defMarker(1).click();
		await expect(firstCitation).toBeFocused();

		await editor.pressFromText([1, 0], 'Second');
		await expect(editor.defMarker(1)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(firstCitation).toBeFocused();
	});

	test('a key in a plain paragraph leaves the definitions as they were', async ({ page }) => {
		await editor.load(`Plain text.\n\n${ORDERED}`, 'live');
		await page.evaluate(() => {
			const w = window as any;
			w.__defWrites = 0;
			const seen = new MutationObserver((records) => (w.__defWrites += records.length));
			for (const def of document.querySelectorAll('.footnote-def')) {
				seen.observe(def, { attributes: true, attributeFilter: ['style'] });
			}
			w.__test.perf.enable();
			w.__test.perf.reset();
		});
		const defWrites = (): Promise<number> => page.evaluate(() => (window as any).__defWrites);

		await editor.focusBlockEnd(0);
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceContains('Plain text.x');
		await editor.waitForRenderFlush();
		const paths = await page.evaluate(
			() => (window as any).__test.perf.snapshot().blockRenderPaths
		);
		expect(new Set(paths)).toEqual(new Set(['0']));
		expect(await defWrites()).toBe(0);

		// The control: a reference typed in front renumbers both definitions' drawings.
		await editor.focusBlockAtPath([1], 0);
		await editor.typeText('[^where]');
		await editor.bridge.waitForSourceContains('[^where]First');
		await expect.poll(defWrites).toBeGreaterThan(0);
		await editor.setPresentationMode('reading');
		expect(await shownAt(page, [2])).toBe('1');
		expect(await shownAt(page, [3])).toBe('2');
	});
});
