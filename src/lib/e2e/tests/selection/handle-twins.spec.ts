import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { pointAtRaw } from '../../text-runs';

/**
 * The handle's old selection and geometry members against their twins, read at one moment
 * (requirements/selection/handle-twins.md): each old member goes once its row agrees.
 */

type Page = EditorPage['page'];
type Read = { anchor: number | null; head: number | null };
type Box = { top: number; left: number; width: number; height: number };

const twins = <T>(page: Page, call: string, ...args: unknown[]) =>
	page.evaluate(({ call, args }) => (window as any).__test.twins[call](...args) as T, {
		call,
		args
	});

const PROSE =
	'first paragraph of plain words\n\nsecond paragraph here\n\nthird, where the caret parks\n';
const PARKED = PROSE.indexOf('third') + 5;

test.describe('the handle twins', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const [where, source, path, offset] of [
		['a paragraph', PROSE, [0], 5],
		['a list item', '- one item here\n- two\n', [0, 0, 0], 4]
	] as const) {
		test(`at each keydown getSelection and selection name one place, in ${where}`, async ({
			page
		}) => {
			await editor.loadContent(source);
			const point = await pointAtRaw(page, [...path], offset);
			await page.mouse.click(point.x, point.y);
			await editor.waitForRenderFlush();
			await twins(page, 'startKeydown');
			for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'x', 'Shift+ArrowLeft', 'Enter'])
				await page.keyboard.press(key);
			await editor.waitForRenderFlush();
			const keys = await twins<{ key: string; legacy: Read; selection: Read }[]>(
				page,
				'stopKeydown'
			);
			// Shift+ArrowLeft is two keydowns.
			expect(keys).toHaveLength(7);
			expect(keys.every((k) => k.legacy !== null)).toBe(true);
			const read = (side: 'legacy' | 'selection') =>
				keys.map((k) => `${k.key} ${k[side]?.anchor}-${k[side]?.head}`);
			expect(read('selection')).toEqual(read('legacy'));
		});
	}

	test('getRects and view give the same boxes for a block, a range and the caret', async ({
		page
	}) => {
		await editor.loadContent(PROSE);
		const point = await pointAtRaw(page, [0], 6);
		await page.mouse.click(point.x, point.y);
		await editor.waitForRenderFlush();
		const r = await twins<Record<string, Box | Box[] | null>>(page, 'rects', [0], 2, 12);
		expect(r.blockRect).not.toBeNull();
		expect(r.boxOf).toEqual(r.blockRect);
		expect((r.rangeRects as Box[]).length).toBeGreaterThan(0);
		expect(r.boxesOf).toEqual(r.rangeRects);
		expect(r.caretRect).not.toBeNull();
		expect(r.caretBox).toEqual(r.caretRect);
	});

	test('a range over two lines of one paragraph has the same box per line', async ({ page }) => {
		const long = `${'word '.repeat(60)}end\n`;
		await editor.loadContent(long);
		const r = await twins<Record<string, Box[]>>(page, 'rects', [0], 3, 290);
		expect(r.rangeRects.length).toBeGreaterThan(1);
		expect(r.boxesOf).toEqual(r.rangeRects);
	});

	// Each point is read twice, the caret parked in the third paragraph between, so a call that lands
	// nothing reads as the park, never as the other call's landing.
	const landings = async (page: Page, x: number, y: number) => {
		const park = await pointAtRaw(page, [2], 5);
		await page.mouse.click(park.x, park.y);
		await editor.waitForRenderFlush();
		const placed = await twins<{ placed: boolean; head: number | null }>(
			page,
			'placeCaretAtPoint',
			x,
			y
		);
		await page.mouse.click(park.x, park.y);
		await editor.waitForRenderFlush();
		const selected = await twins<{ at: number | null; placed: boolean; head: number | null }>(
			page,
			'selectPosAt',
			x,
			y
		);
		expect([placed.placed, selected.at !== null, selected.placed]).toEqual([true, true, true]);
		expect([placed.head, selected.head]).not.toContain(PARKED);
		return { placed: placed.head, selected: selected.head };
	};

	test('placeCaretAtPoint and select at posAt land on one byte over text', async ({ page }) => {
		await editor.loadContent(PROSE);
		for (const offset of [0, 9, 14]) {
			const p = await pointAtRaw(page, [0], offset);
			const { placed, selected } = await landings(page, p.x, p.y);
			expect(placed, `offset ${offset}`).not.toBeNull();
			expect(selected, `offset ${offset}`).toBe(placed);
		}
	});

	test('past a line end and in the gap between paragraphs, the two calls agree', async ({
		page
	}) => {
		await editor.loadContent(PROSE);
		const end = await pointAtRaw(page, [0], 'first paragraph of plain words'.length);
		const second = await pointAtRaw(page, [1], 0);
		const points = {
			'past the line end': { x: end.x + 80, y: end.y },
			'the gap between paragraphs': { x: second.x + 20, y: (end.y + second.y) / 2 }
		};
		for (const [name, { x, y }] of Object.entries(points)) {
			const { placed, selected } = await landings(page, x, y);
			expect(selected, name).toBe(placed);
		}
	});
	test('run and runCommand write the same bytes over a range across two paragraphs', async ({
		page
	}) => {
		const bytes: string[] = [];
		for (const old of [true, false]) {
			await editor.loadContent(PROSE);
			await editor.clickBlockAtPath([0], 6);
			await editor.shiftClickBlock([1], 6);
			await editor.waitForRenderFlush();
			const r = await twins<{ ran: boolean; source: string }>(
				page,
				'run',
				'format.toggleStrong',
				old
			);
			expect(r.ran).toBe(true);
			bytes.push(r.source);
		}
		expect(bytes[0]).not.toBe(PROSE);
		expect(bytes[1]).toBe(bytes[0]);
	});

	test('placeCaretAtPoint and select at posAt agree over an inline image', async ({ page }) => {
		await editor.loadContent(
			'words before ![pic](missing.png) and after\n\nthird, where the caret parks\n'
		);
		await editor.waitForRenderFlush();
		const box = await page
			.locator('[data-block-path="[0]"] [data-inline-widget]')
			.first()
			.boundingBox();
		expect(box).not.toBeNull();
		const read = async (method: string) => {
			const park = await pointAtRaw(page, [1], 5);
			await page.mouse.click(park.x, park.y);
			await editor.waitForRenderFlush();
			return twins<{ head: number | null }>(
				page,
				method,
				box!.x + box!.width / 2,
				box!.y + box!.height / 2
			);
		};
		const placed = await read('placeCaretAtPoint');
		const selected = await read('selectPosAt');
		expect(placed.head).not.toBeNull();
		expect(selected.head).toBe(placed.head);
	});

	const FAR = `${Array.from({ length: 300 }, (_, i) => `paragraph ${i} of the far document`).join('\n\n')}\n`;

	test('scrollTo and view.reveal leave a far block at one place', async ({ page }) => {
		const reads = [];
		for (const old of [true, false]) {
			await editor.loadContent(FAR);
			await editor.waitForRenderFlush();
			reads.push(await twins<{ done: boolean; top: number | null }>(page, 'scrollTo', [250], old));
		}
		expect(reads[0].done).toBe(true);
		expect(reads[0].top).not.toBeNull();
		expect(reads[1]).toEqual(reads[0]);
	});

	test('navigateTo and reveal then select land the caret on one byte of a far block', async ({
		page
	}) => {
		const reads = [];
		for (const old of [true, false]) {
			await editor.loadContent(FAR);
			await editor.waitForRenderFlush();
			reads.push(await twins(page, 'navigate', [250], 4, old));
		}
		expect(reads[0]).toMatchObject({ done: true, focused: true });
		expect(reads[1]).toEqual(reads[0]);
	});
});
