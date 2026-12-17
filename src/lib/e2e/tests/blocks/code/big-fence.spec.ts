import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { attachIme } from '../../../simulation/ime';
import { edgeKey } from '../../../platform-keys';

// A fence of 2,000 highlighted lines, drawn as runs of 64 lines with colours only near the view.
// Every line opens with `const`, so a run in view without a keyword span is a line drawn plain.
const LINES = 2000;
const line = (i: number) => `const value${i} = compute(${i}, "row");`;
const SOURCE = '```js\n' + Array.from({ length: LINES }, (_, i) => line(i)).join('\n') + '\n```\n';
/** Where line `i` starts in the block's text. */
const lineStart = (i: number) => SOURCE.indexOf(line(i) + '\n');

const park = (page: Page, offset: number) =>
	page.evaluate((at) => (window as any).__test.parkCaretInBlockComponent([0], at), offset);
const selection = (page: Page) =>
	page.evaluate(() => {
		const s = (window as any).__test.getSelection();
		return s && { anchor: s.anchor.offset as number, focus: s.focus.offset as number };
	});

/** Counts, frame by frame from now on, the frames that show a run in view without its colours. */
async function watchPlainFrames(
	page: Page
): Promise<() => Promise<{ frames: number; plain: number }>> {
	await page.evaluate(() => {
		const w = window as any;
		const code = document.querySelector('.code-block')!;
		const body = [...code.children].find((c) => c.tagName === 'SPAN' && c.className === '')!;
		const clips: Element[] = [];
		for (let at = code.parentElement; at; at = at.parentElement) {
			if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) clips.push(at);
		}
		w.__watch = { frames: 0, plain: 0, stop: false };
		const frame = () => {
			let top = 0;
			let bottom = innerHeight;
			for (const clip of clips) {
				const box = clip.getBoundingClientRect();
				top = Math.max(top, box.top);
				bottom = Math.min(bottom, box.bottom);
			}
			w.__watch.frames++;
			const plain = [...body.children].some((run) => {
				const box = run.getBoundingClientRect();
				return box.bottom > top && box.top < bottom && !run.querySelector('.code-tok-keyword');
			});
			if (plain) w.__watch.plain++;
			if (!w.__watch.stop) requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	});
	return () =>
		page.evaluate(() => {
			const w = window as any;
			w.__watch.stop = true;
			return { frames: w.__watch.frames as number, plain: w.__watch.plain as number };
		});
}

test.describe('a big code fence', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await editor.loadContent(SOURCE);
	});

	test.describe('colours keep up with the scroll', () => {
		test('runs far below the view are drawn plain', async () => {
			const runs = editor.getBlock(0).locator(':scope > span:not([class]) > span');
			await expect(runs.first().locator('.code-tok-keyword').first()).toBeVisible();
			expect(await runs.last().locator('[class^="code-tok-"]').count()).toBe(0);
		});

		test('a wheel scroll through the fence', async ({ page }) => {
			const box = (await editor.getBlock(0).boundingBox())!;
			await page.mouse.move(box.x + 40, Math.max(box.y, 0) + 80);
			const stop = await watchPlainFrames(page);
			for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 600);
			const seen = await stop();
			expect(seen.frames).toBeGreaterThan(0);
			expect(seen.plain).toBe(0);
		});

		test('PageDown from the top of the fence to its end', async ({ page }) => {
			await park(page, lineStart(0));
			const stop = await watchPlainFrames(page);
			for (let i = 0; i < 40; i++) await page.keyboard.press('PageDown');
			expect((await stop()).plain).toBe(0);
		});

		test('ArrowDown held across several screens', async ({ page }) => {
			await park(page, lineStart(0));
			const stop = await watchPlainFrames(page);
			for (let i = 0; i < 150; i++) await page.keyboard.press('ArrowDown');
			expect((await stop()).plain).toBe(0);
		});
	});

	test.describe('run boundaries are invisible to editing', () => {
		test('a letter at the start of a run lands there', async ({ page }) => {
			await park(page, lineStart(64));
			await editor.typeSlowly('Z');
			await editor.bridge.waitForSourceContains(`\nZ${line(64)}\n`);
		});

		test('a letter at the end of a run lands there', async ({ page }) => {
			await park(page, lineStart(64) - 1);
			await editor.typeSlowly('Y');
			await editor.bridge.waitForSourceContains(`${line(63)}Y\n${line(64)}\n`);
		});

		test('a range across a run boundary removed with Backspace, then undone', async ({ page }) => {
			await park(page, lineStart(63));
			await page.keyboard.press('Shift+ArrowDown');
			await page.keyboard.press('Shift+ArrowDown');
			await page.keyboard.press('Backspace');
			await editor.bridge.waitForSourceContains(`${line(62)}\n${line(65)}\n`);
			await editor.undo();
			await editor.bridge.waitForSourceContains(`${line(62)}\n${line(63)}\n${line(64)}\n`);
		});
	});

	test.describe('the selection survives the colours following the scroll', () => {
		test('a range is the same after a wheel scroll to the end and back', async ({ page }) => {
			await park(page, lineStart(10));
			for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown');
			const before = await selection(page);
			const box = (await editor.getBlock(0).boundingBox())!;
			await page.mouse.move(box.x + 40, Math.max(box.y, 0) + 80);
			for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 1500);
			for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -1500);
			expect(await selection(page)).toEqual(before);
		});

		test('a caret sent to the fence end by the keyboard, then a letter, lands there', async ({
			page
		}) => {
			await park(page, lineStart(0));
			await page.keyboard.press(edgeKey('blockEnd'));
			await editor.typeSlowly('Q');
			await editor.bridge.waitForSourceContains(`${line(LINES - 1)}Q\n`);
		});

		test('Shift+PageDown moves the focus and keeps the anchor', async ({ page }) => {
			await park(page, lineStart(5));
			for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+PageDown');
			const after = (await selection(page))!;
			expect(after.anchor).toBe(lineStart(5));
			expect(after.focus).toBeGreaterThan(lineStart(150));
		});

		test('a drag held below the editor autoscrolls and keeps its anchor', async ({ page }) => {
			const first = editor.getBlock(0).locator('.code-tok-keyword').nth(2);
			const press = (await first.boundingBox())!;
			await page.mouse.move(press.x + 1, press.y + press.height / 2);
			await page.mouse.down();
			const bottom = page.viewportSize()!.height - 2;
			// Held until the focus passes line 100, since each engine autoscrolls at its own pace.
			for (let i = 0; i < 600 && ((await selection(page))?.focus ?? 0) <= lineStart(100); i++) {
				await page.mouse.move(press.x + 40, bottom - (i % 2));
			}
			await page.mouse.up();
			const after = (await selection(page))!;
			expect(after.anchor).toBe(lineStart(2));
			expect(after.focus).toBeGreaterThan(lineStart(100));
		});
	});

	test('a tall paragraph above deleted brings the fence into view coloured, with no scroll', async ({
		page
	}) => {
		const tall = Array.from({ length: 120 }, (_, i) => `remove ${i}`).join('\n');
		await editor.loadContent(`${tall}\n\n${SOURCE}`);
		// The focus at the paragraph's start keeps the caret in view, so the delete scrolls nothing.
		await page.evaluate(
			(end) =>
				(window as any).__test.setSelection({
					anchor: { path: [0], offset: end },
					focus: { path: [0], offset: 0 }
				}),
			tall.length
		);
		const fence = editor.getBlock(1);
		await expect(fence).not.toBeInViewport();
		await page.keyboard.press('Backspace');
		await expect(fence).toBeInViewport();
		await expect(
			fence
				.locator(':scope > span:not([class]) > span')
				.first()
				.locator('.code-tok-keyword')
				.first()
		).toBeVisible();
	});

	test('a host write of 30 paragraphs above a fence a reveal holds half in view', async ({
		page
	}) => {
		const fence = '```js\n' + Array.from({ length: 300 }, (_, i) => line(i)).join('\n') + '\n```';
		const paragraphs = (label: string, n: number) =>
			Array.from({ length: n }, (_, i) => `${label} paragraph ${i}.`);
		await editor.loadContent(
			[...paragraphs('Before', 40), fence, ...paragraphs('After', 10)].join('\n\n') + '\n'
		);
		// The paragraph after the fence centred, so the fence's last lines fill the top half.
		const revealed = await page.evaluate(
			(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
			[41]
		);
		expect(revealed).toBe(true);
		const after = page.getByText('After paragraph 0.');
		const fenceBox = page.locator('.code-block');
		const positions = async () => {
			const box = (await fenceBox.boundingBox())!;
			return {
				after: Math.round((await after.boundingBox())!.y),
				fenceBottom: Math.round(box.y + box.height)
			};
		};
		const before = await positions();
		// The fence ends inside the view, so its last runs are what the reader sees.
		expect(before.fenceBottom).toBeGreaterThan(0);
		expect(before.fenceBottom).toBeLessThan(before.after);
		await expect(fenceBox).toBeInViewport();
		const stop = await watchPlainFrames(page);
		const ok = await page.evaluate(
			(text) => (window as any).__test.hostReplace(0, 0, text),
			paragraphs('Inserted', 30).join('\n\n') + '\n\n'
		);
		expect(ok).toBe(true);
		await expect.poll(() => editor.bridge.getSource()).toContain('Inserted paragraph 29.');
		await expect.poll(positions).toEqual(before);
		const seen = await stop();
		expect(seen.frames).toBeGreaterThan(0);
		expect(seen.plain).toBe(0);
	});

	test('an IME composition at a run boundary commits where it was composed', async ({ page }) => {
		const ime = await attachIme(page);
		await park(page, lineStart(128));
		await ime.compose('か');
		await ime.commit('漢');
		await editor.bridge.waitForSourceContains(`\n漢${line(128)}\n`);
	});
});
