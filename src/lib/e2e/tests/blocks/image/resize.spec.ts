import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { undoDepth, waitForFirstImageLoaded } from './helpers';

const P200 = '/test-fixtures/photos/logo-200x200.png';
const P600 = '/test-fixtures/photos/photo-600x400.png';

test.describe('image resize', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('pointer drag commits |N to source', async ({ page }) => {
		await editor.loadContent('![cat|400](/test-fixtures/sample.png)\n');
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		const handle = page.locator('.md-resize-handle-right').first();
		const handleBox = await handle.boundingBox();
		if (!handleBox) throw new Error('handle missing');
		await page.mouse.move(handleBox.x + 4, handleBox.y + 4);
		await page.mouse.down();
		await page.mouse.move(handleBox.x + 4 - 100, handleBox.y + 4, { steps: 10 });
		await page.mouse.up();
		await editor.bridge.waitForSourceNotContains('|400');
		const src = await editor.bridge.getSource();
		const match = src.match(/\|(\d+)\]/);
		expect(match).not.toBeNull();
		expect(Number(match![1])).toBeLessThan(400);
	});

	// The handles look the widget up when needed: a captured `widgetEl` goes stale once a commit
	// rebuilds the inline DOM, so the second drag would measure 0 and do nothing.
	test('back-to-back drags both commit (handle resolves widget on demand)', async ({ page }) => {
		await editor.loadContent('![cat|300](/test-fixtures/sample.png)\n');
		await page.locator('[data-image-widget]').first().click();
		await page.locator('.md-resize-handle-right').first().waitFor({ state: 'visible' });

		const dragLeft = async (px: number) => {
			const box = await page.locator('.md-resize-handle-right').first().boundingBox();
			if (!box) throw new Error('handle missing');
			await page.mouse.move(box.x + 4, box.y + 4);
			await page.mouse.down();
			await page.mouse.move(box.x + 4 - px, box.y + 4, { steps: 10 });
			await page.mouse.up();
		};

		await dragLeft(50);
		await editor.bridge.waitForSourceContains('|250');
		await dragLeft(50);
		await editor.bridge.waitForSourceContains('|200');
	});

	test('Shift+ArrowRight grows and Shift+ArrowLeft shrinks the width', async ({ page }) => {
		const selectFresh = async () => {
			await editor.loadContent('![cat|400](/test-fixtures/sample.png)\n');
			await page.locator('[data-image-widget]').first().click();
		};

		await test.step('Shift+ArrowRight grows by 20', async () => {
			await selectFresh();
			await page.keyboard.press('Shift+ArrowRight');
			await editor.bridge.waitForSourceContains('|420');
		});

		await test.step('Shift+ArrowLeft shrinks by 20', async () => {
			await selectFresh();
			await page.keyboard.press('Shift+ArrowLeft');
			await editor.bridge.waitForSourceContains('|380');
		});
	});

	// The drag's upper clamp, wired to the keyboard too; the column caps the width the key steps from.
	test('Shift+ArrowRight never writes past the editor content width', async ({ page }) => {
		const contentWidth = await editor.editorContainer.evaluate((el) => el.clientWidth);
		await editor.loadContent(`![cat|${contentWidth - 30}](/test-fixtures/sample.png)\n`);
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
		await editor.bridge.waitForSourceNotContains(`|${contentWidth - 30}]`);
		const src = await editor.bridge.getSource();
		expect(Number(src.match(/\|(\d+)\]/)![1])).toBeLessThanOrEqual(contentWidth);
	});

	test('click-and-release without drag is no-op', async ({ page }) => {
		await editor.loadContent('![cat|400](/test-fixtures/sample.png)\n');
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		const undoBefore = await undoDepth(page);
		const handle = page.locator('.md-resize-handle-right').first();
		await handle.click();
		expect(await undoDepth(page)).toBe(undoBefore);
	});

	test('broken image shows popover but no resize handles', async ({ page }) => {
		await editor.loadContent('![broken](/test-fixtures/nonexistent.png)\n');
		const widget = page.locator('[data-image-widget]').first();
		await expect(widget).toHaveClass(/md-image-broken/, { timeout: 5000 });
		await widget.click();
		await expect(page.locator('[data-image-overlay]')).toBeVisible();
		await expect(page.locator('.md-resize-handle')).toHaveCount(0);
	});

	test('right handle is positioned at the image edge, not the editor edge', async ({ page }) => {
		await editor.loadContent('![cat|200](/test-fixtures/sample.png)\n');
		const widget = page.locator('[data-image-widget]').first();
		await widget.click();
		const img = page.locator('[data-image-widget] img').first();
		const handle = page.locator('.md-resize-handle-right').first();
		const imgBox = await img.boundingBox();
		const handleBox = await handle.boundingBox();
		if (!imgBox || !handleBox) throw new Error('img or handle missing');
		const handleCenterX = handleBox.x + handleBox.width / 2;
		const imageRightX = imgBox.x + imgBox.width;
		expect(Math.abs(handleCenterX - imageRightX)).toBeLessThan(10);
	});

	// The keyboard steps from the width the picture shows, as a drag does, sized or not.
	for (const { name, source, key, written } of [
		{
			name: 'grows an unsized picture',
			source: `![cat](${P200})`,
			key: 'Shift+ArrowRight',
			written: 220
		},
		{
			name: 'shrinks an unsized picture',
			source: `![cat](${P600})`,
			key: 'Shift+ArrowLeft',
			written: 580
		},
		{
			name: 'shrinks a small unsized picture',
			source: `![cat](${P200})`,
			key: 'Shift+ArrowLeft',
			written: 180
		}
	]) {
		test(`Shift+Arrow ${name} from the width it shows`, async ({ page }) => {
			await editor.loadContent(`${source}\n`);
			await waitForFirstImageLoaded(page);
			await page.locator('[data-image-widget]').first().click();
			await page.keyboard.press(key);
			await editor.bridge.waitForSourceContains(`|${written}]`);
		});
	}

	test('Shift+ArrowLeft on a picture wider than the column steps from the column', async ({
		page
	}) => {
		const contentWidth = await editor.editorContainer.evaluate((el) => el.clientWidth);
		await editor.loadContent(`![cat|${contentWidth + 500}](${P600})\n`);
		await waitForFirstImageLoaded(page);
		const widget = page.locator('[data-image-widget]').first();
		const shown = await widget.evaluate((el) => Math.round(el.getBoundingClientRect().width));
		await widget.click();
		await page.keyboard.press('Shift+ArrowLeft');
		await editor.bridge.waitForSourceContains(`|${shown - 20}]`);
	});

	// The drag's preview keeps a `|WxH` box's shape, so the bytes it writes keep it too.
	test('a drag of a sized box keeps its shape', async ({ page }) => {
		await editor.loadContent(`![a|400x100](${P600})\n`);
		await waitForFirstImageLoaded(page);
		await page.locator('[data-image-widget]').first().click();
		const box = await page.locator('.md-resize-handle-right').first().boundingBox();
		if (!box) throw new Error('handle missing');
		await page.mouse.move(box.x + 4, box.y + 4);
		await page.mouse.down();
		await page.mouse.move(box.x + 4 - 50, box.y + 4, { steps: 10 });
		await page.mouse.up();
		await editor.bridge.waitForSourceContains('|350x88]');
	});

	// A zoomed crop pans a picture wider than its frame, so the key steps from the frame.
	test('Shift+ArrowRight on a zoomed crop steps from its frame', async ({ page }) => {
		await editor.loadContent(`![a|300x200@10,10,2](${P600})\n`);
		await waitForFirstImageLoaded(page);
		await page.locator('[data-image-widget]').first().click();
		await page.keyboard.press('Shift+ArrowRight');
		await editor.bridge.waitForSourceContains('|320x213@10,10,2]');
	});
});
