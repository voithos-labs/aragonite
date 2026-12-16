import { test, expect } from '../../fixtures';
import { gotoReady } from '../../goto-ready';
import { PNG, getCalls, pasteFiles, setResponses } from '../clipboard/image-paste-harness';
import { PluginsPage } from './helpers';

// The plugins page takes the host image hook on `?imagePaste=on`, as the editor page does, so a
// picture can land inside a plugin's container (`requirements/plugins/note-image-paste.md`).

const NOTE = ':::note\nbody\n:::\n';
const PICTURE = '![shot](/test-fixtures/sample.png)';

test('a PNG pasted into a :::note body lands as the hook’s Markdown and shows', async ({
	page
}) => {
	const editor = new PluginsPage(page);
	await gotoReady(page, '/test/plugins?imagePaste=on');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(NOTE);
	await setResponses(page, [{ markdown: PICTURE }]);
	await editor.focusBlockAtPath([0, 1], 'body'.length);
	await pasteFiles(page, [PNG]);

	await editor.bridge.waitForSourceContains(PICTURE);
	expect(await editor.bridge.getSource()).toBe(`:::note\nbody${PICTURE}\n:::\n`);
	expect(await getCalls(page)).toEqual([
		{ mimeType: 'image/png', suggestedName: 'shot.png', bytes: 4 }
	]);
	await expect(
		page.locator("[data-block-path='[0]'] img[src='/test-fixtures/sample.png']")
	).toBeVisible();

	await editor.undo();
	await editor.bridge.waitForSourceNotContains(PICTURE);
	expect(await editor.bridge.getSource()).toBe(NOTE);
});
