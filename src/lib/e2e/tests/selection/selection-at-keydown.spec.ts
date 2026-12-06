import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { pointAtRaw } from '../../text-runs';

/**
 * `selection` read inside a host's keydown listener names the place the editor's own key commands
 * read at that moment (requirements/selection/selection-at-keydown.md).
 */

type Read = { anchor: number | null; head: number | null };

const PROSE =
	'first paragraph of plain words\n\nsecond paragraph here\n\nthird, where the caret parks\n';

test.describe('selection at a keydown', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const [where, source, path, offset] of [
		['a paragraph', PROSE, [0], 5],
		['a list item', '- one item here\n- two\n', [0, 0, 0], 4]
	] as const) {
		test(`each keydown reads the place the key commands read, in ${where}`, async ({ page }) => {
			await editor.loadContent(source);
			const point = await pointAtRaw(page, [...path], offset);
			await page.mouse.click(point.x, point.y);
			await editor.waitForRenderFlush();
			await page.evaluate(() => (window as any).__test.keyReads.start());
			for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'x', 'Shift+ArrowLeft', 'Enter'])
				await page.keyboard.press(key);
			await editor.waitForRenderFlush();
			const keys = (await page.evaluate(() => (window as any).__test.keyReads.stop())) as {
				key: string;
				live: Read;
				selection: Read;
			}[];
			// Shift+ArrowLeft is two keydowns.
			expect(keys).toHaveLength(7);
			expect(keys.every((k) => k.live !== null)).toBe(true);
			const read = (side: 'live' | 'selection') =>
				keys.map((k) => `${k.key} ${k[side]?.anchor}-${k[side]?.head}`);
			expect(read('selection')).toEqual(read('live'));
		});
	}
});
