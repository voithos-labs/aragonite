import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';

// A `:::strip` box declares `reorders: true`: its children trade places by Alt+Arrow and their
// grips, and its title row stays put (`requirements/plugins/container-reorders.md`).

type Page = PluginsPage['page'];

const pic = (n: number) => `![p${n}](/test-fixtures/sample.png)`;
const strip = (body: string[]) => [':::strip T', ...body, ':::'].join('\n\n');
const doc = (...blocks: string[]) => blocks.join('\n\n') + '\n';

async function open(page: Page, source: string): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('strip');
	await editor.loadContent(source);
	await editor.waitForRenderFlush();
	return editor;
}

const host = (page: Page, path: number[]) =>
	page.locator(`[data-block-path='${JSON.stringify(path)}']`);
const grip = (page: Page, path: number[]) =>
	host(page, path).locator(':scope > .block-drag-handle');

test.describe('a :::strip box whose children reorder', () => {
	test('draws a grip on each picture and none on its title row', async ({ page }) => {
		await open(page, doc('before', strip([pic(1), pic(2), pic(3)]), 'after'));
		await expect(grip(page, [1, 0])).toHaveCount(0);
		await expect(host(page, [1, 0])).not.toHaveClass(/reorder-host/);
		for (const i of [1, 2, 3]) await expect(grip(page, [1, i])).toHaveCount(1);
	});

	test('Alt+ArrowUp trades two children, and one Ctrl+Z puts them back', async ({ page }) => {
		const source = doc('before', strip(['one', 'two', 'three']), 'after');
		const editor = await open(page, source);
		await editor.focusBlockAtPath([1, 2], 1);
		await page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceEquals(doc('before', strip(['two', 'one', 'three']), 'after'));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source);
	});

	test('the first child and the title row move the box whole', async ({ page }) => {
		const box = strip(['one', 'two']);
		const editor = await open(page, doc('before', box, 'after'));
		await editor.focusBlockAtPath([1, 1], 1);
		await page.keyboard.press('Alt+ArrowUp');
		await editor.bridge.waitForSourceEquals(doc(box, 'before', 'after'));
		await editor.focusBlockAtPath([0, 0], 1);
		await page.keyboard.press('Alt+ArrowDown');
		await page.keyboard.press('Alt+ArrowDown');
		await editor.bridge.waitForSourceEquals(doc('before', 'after', box));
	});

	test('a declined Alt+ArrowUp pushes no undo entry', async ({ page }) => {
		const editor = await open(page, doc(strip(['one', 'two'])));
		await editor.focusBlockAtPath([0, 1], 0);
		await page.keyboard.type('X');
		await editor.bridge.waitForSourceEquals(doc(strip(['Xone', 'two'])));
		await editor.pressDeclined('Alt+ArrowUp');
		expect(await editor.bridge.getSource()).toBe(doc(strip(['Xone', 'two'])));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(doc(strip(['one', 'two'])));
	});

	test.describe('a grip dragged sideways, in a strip showing three children', () => {
		const source = doc('before', strip([pic(1), pic(2), pic(3), pic(4)]), 'after');

		/** Drags child 1's grip to `x` of the way across the child at `to`, then lets go; answers
		 *  the drop line's box as it stood before the release. */
		async function drag(page: Page, to: number, x: number) {
			// Three children in view, unclipped and unsnapped, so a grip and its targets sit on screen.
			await page.addStyleTag({
				content:
					'.strip-box .block-list.block-list { grid-auto-columns: 30%; padding-left: 24px;' +
					' scroll-snap-type: none } .strip-box .block-list > .block-host { overflow: visible }'
			});
			const own = (await host(page, [1, 1]).boundingBox())!;
			await page.mouse.move(own.x + own.width / 2, own.y + own.height / 2);
			const g = (await grip(page, [1, 1]).boundingBox())!;
			const t = (await host(page, [1, to]).boundingBox())!;
			await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
			await page.mouse.down();
			await page.mouse.move(t.x + t.width * x, t.y + t.height / 2, { steps: 12 });
			const line = await page.locator('.reorder-line').boundingBox();
			await page.mouse.up();
			return line;
		}

		test('lands after the third child from its right half, the line drawn down', async ({
			page
		}) => {
			const editor = await open(page, source);
			const line = await drag(page, 3, 0.8);
			expect(line && line.height > line.width).toBe(true);
			await editor.bridge.waitForSourceEquals(
				doc('before', strip([pic(2), pic(3), pic(1), pic(4)]), 'after')
			);
		});

		test('moves nothing when dropped on its own child', async ({ page }) => {
			const editor = await open(page, source);
			await drag(page, 1, 0.7);
			await editor.waitForRenderFlush();
			expect(await editor.bridge.getSource()).toBe(source);
		});
	});
});
