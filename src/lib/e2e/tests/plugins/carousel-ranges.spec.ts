import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { clickInPlace } from '../../click-in-place';
import { dragBetweenPoints, type PluginsPage, type Point } from './helpers';
import { expectShown, openCarousel, PICTURES } from './carousel-helpers';

// A carousel in a range (`requirements/plugins/carousel-ranges.md`).

const box = (prefix = '') =>
	[':::carousel Trip', '', ...PICTURES.flatMap((picture) => [picture, '']), ':::']
		.map((line) => (prefix + line).trimEnd())
		.join('\n');
const BOX = box();
const DOC = `Before\n\n${BOX}\n\nAfter\n`;
const LIST = `Top\n\n- item\n\n${box('  ')}\n\n  tail\n`;
const QUOTE = `Top\n\n> quoted\n>\n${box('> ')}\n>\n> tail\n`;
const NOTE = 'Before\n\n:::note Trip\n\nOne\n\nTwo\n\n:::\n\nAfter\n';

type Path = readonly number[];
const at = (path: Path) => `[data-block-path='[${path}]']`;

/** A point in the block at `path`: at its text's start (0) or as far along its box as `x` says. */
async function pointIn(page: Page, path: Path, x: number): Promise<Point> {
	const r = (await page.locator(at(path)).first().boundingBox())!;
	return { x: r.x + r.width * x + (x === 0 ? 1 : 0), y: r.y + r.height / 2 };
}

/** The blocks a range paints whole or in part, outermost first. */
const painted = (page: Page) =>
	page.evaluate(() => {
		const marks = document.querySelectorAll('.selection-overlay:not(.selection-overlay-gap)');
		const paths = [...marks].map(
			(mark) => mark.closest<HTMLElement>('[data-block-path]')!.dataset.blockPath!
		);
		return [...new Set(paths)].map((path) => JSON.parse(path) as number[]);
	});

const hostReads = (page: Page) =>
	page.evaluate(
		() =>
			(window as any).__test.view.selected() as {
				anchor: number;
				head: number;
				text: string;
			} | null
	);

async function copied(editor: PluginsPage): Promise<string> {
	await editor.seedClipboard('nothing copied');
	await editor.page.keyboard.press('ControlOrMeta+c');
	await expect.poll(() => editor.readClipboard()).not.toBe('nothing copied');
	return editor.readClipboard();
}

/** Opens `source` with the carousel's second picture shown. */
async function open(page: Page, source: string): Promise<PluginsPage> {
	const editor = await openCarousel(page, source);
	if (source === NOTE) return editor;
	await clickInPlace(page.locator('.carousel-dot').nth(1));
	await expectShown(page, 1);
	return editor;
}

test.use({ viewport: { width: 620, height: 900 } });

test.describe('a range with one end outside the carousel takes it whole', () => {
	// [row, the document, from, to, painted, the text taken, the document after Backspace]
	const ROWS: [string, string, [Path, number], [Path, number], Path[], string, string][] = [
		[
			'After up into the frame',
			DOC,
			[[2], 0.2],
			[[1, 2], 0.5],
			[[1], [2]],
			`${BOX}\n\nAfter`,
			'Before\n\n\n'
		],
		[
			'Before down into the frame',
			DOC,
			[[0], 0],
			[[1, 2], 0.5],
			[[0], [1]],
			`Before\n\n${BOX}`,
			'\nAfter\n'
		],
		[
			'After up onto the title',
			DOC,
			[[2], 0.2],
			[[1, 0], 0.03],
			[[1], [2]],
			`${BOX}\n\nAfter`,
			'Before\n\n\n'
		],
		[
			'Before down onto the title',
			DOC,
			[[0], 0],
			[[1, 0], 0.03],
			[[0], [1]],
			`Before\n\n${BOX}`,
			'\nAfter\n'
		],
		[
			'the frame out to After',
			DOC,
			[[1, 2], 0.5],
			[[2], 0.2],
			[[1], [2]],
			`${BOX}\n\nAfter`,
			'Before\n\n\n'
		],
		[
			'a list item’s text into the frame',
			LIST,
			[[1, 0, 0], 0],
			[[1, 0, 1, 2], 0.5],
			[
				[1, 0, 0],
				[1, 0, 1]
			],
			`item\n\n${box('  ')}`,
			'Top\n\n- \n\n  tail\n'
		],
		[
			'a quote’s text into the frame',
			QUOTE,
			[[1, 2], 0.2],
			[[1, 1, 2], 0.5],
			[
				[1, 1],
				[1, 2]
			],
			`${box('> ').slice(2)}\n>\n> tail`,
			'Top\n\n> quoted\n>\n> \n'
		]
	];
	for (const [name, source, [from, x], [to, tx], paint, taken, after] of ROWS)
		test(`${name}: painted, read, copied and removed so, in one undo step`, async ({ page }) => {
			const editor = await open(page, source);
			await dragBetweenPoints(page, await pointIn(page, from, x), await pointIn(page, to, tx));
			await expect.poll(() => painted(page)).toEqual(paint);
			await expectShown(page, 1);
			expect((await hostReads(page))?.text).toBe(taken);
			// A copy out of a list or a quote leaves the lines' own prefix behind.
			const bare = taken.replace(/^(> ?| {2})/gm, '');
			expect((await copied(editor)).trimEnd()).toBe(bare);
			await page.keyboard.press('Backspace');
			await editor.bridge.waitForSourceEquals(after);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(source);
		});

	test('a Shift+click in the frame takes it too', async ({ page }) => {
		const editor = await open(page, DOC);
		await editor.focusBlock(2, 5);
		const frame = await pointIn(page, [1, 2], 0.5);
		await page.keyboard.down('Shift');
		await page.mouse.click(frame.x, frame.y);
		await page.keyboard.up('Shift');
		await expect.poll(() => painted(page)).toEqual([[1], [2]]);
		await expectShown(page, 1);
	});

	test('a host selecting the range it read paints the same one', async ({ page }) => {
		const editor = await open(page, DOC);
		await dragBetweenPoints(page, await pointIn(page, [2], 0.2), await pointIn(page, [1, 2], 0.5));
		await expect.poll(() => painted(page)).toEqual([[1], [2]]);
		const read = (await hostReads(page))!;
		await editor.focusBlock(0, 0);
		await expect.poll(() => painted(page)).toEqual([]);
		await page.evaluate(
			({ anchor, head }) => (window as any).__test.view.selectRange(anchor, head),
			read
		);
		await expect.poll(() => painted(page)).toEqual([[1], [2]]);
		expect(await hostReads(page)).toEqual(read);
	});
});

test.describe('a range the carousel is not taken whole by', () => {
	test('out of the title and back onto it is a range inside the title', async ({ page }) => {
		const editor = await open(page, DOC);
		const title = await pointIn(page, [1, 0], 0);
		const outside = await pointIn(page, [2], 0.2);
		await page.mouse.move(title.x, title.y);
		await page.mouse.down();
		await page.mouse.move(outside.x, outside.y, { steps: 8 });
		await expect.poll(() => painted(page)).toEqual([[1], [2]]);
		await page.mouse.move(title.x + 200, title.y, { steps: 8 });
		await page.mouse.up();
		await expect.poll(() => painted(page)).toEqual([]);
		expect(await copied(editor)).toBe('Trip');
	});

	test('from the title into the frame takes the title’s text alone', async ({ page }) => {
		const editor = await open(page, DOC);
		await dragBetweenPoints(page, await pointIn(page, [1, 0], 0), await pointIn(page, [1, 2], 0.5));
		await expect
			.poll(() => painted(page))
			.toEqual([
				[1, 0],
				[1, 1]
			]);
		expect(await copied(editor)).toContain('Trip');
	});

	test('a note in its place gives the part the drag covers', async ({ page }) => {
		await open(page, NOTE);
		await dragBetweenPoints(page, await pointIn(page, [2], 0.2), await pointIn(page, [1, 2], 0));
		await expect.poll(() => painted(page)).toEqual([[1, 2], [2]]);
	});
});

test.describe('the strip stays on the picture it showed', () => {
	// [row, the caret, the key, painted after one press, painted after two]
	const KEYS: [string, [number, number], string, Path[], Path[]][] = [
		['down from Before', [0, 6], 'Shift+ArrowDown', [[0], [1]], [[0], [1], [2]]],
		['up from After', [2, 0], 'Shift+ArrowUp', [[1]], [[0], [1]]],
		['left from After', [2, 0], 'Shift+ArrowLeft', [[1]], [[0], [1]]]
	];
	for (const [name, [index, offset], key, once, twice] of KEYS)
		test(`Shift+Arrow ${name}: one press takes the box, the next steps past it`, async ({
			page
		}) => {
			const editor = await open(page, DOC);
			await editor.focusBlock(index, offset);
			for (const paint of [once, twice]) {
				await page.keyboard.press(key);
				await expect.poll(() => painted(page)).toEqual(paint);
				await editor.waitForRenderFlush();
				await expectShown(page, 1);
			}
		});

	for (const [name, source, paint] of [
		['alone in the document', `${BOX}\n`, [[0]]],
		['with text around it', DOC, [[0], [1], [2]]]
	] as [string, string, Path[]][])
		test(`Mod+A twice, ${name}`, async ({ page }) => {
			const editor = await open(page, source);
			await clickInPlace(page.locator(at(source === DOC ? [2] : [0, 0])).first());
			await page.keyboard.press('ControlOrMeta+a');
			await page.keyboard.press('ControlOrMeta+a');
			await expect.poll(() => painted(page)).toEqual(paint);
			await editor.waitForRenderFlush();
			await expectShown(page, 1);
			await page.keyboard.press('Backspace');
			await expect(page.locator('.carousel')).toHaveCount(0);
			await expect.poll(() => editor.bridge.getSource()).toBe('\n');
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => editor.bridge.getSource()).toBe(source);
		});
});
