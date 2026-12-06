import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { extendKey } from '../../platform-keys';
import { blockDifferences, renderedBlocks } from '../../page-probes';

test.describe('cross-block paste over selection: undo / redo', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('paste → Ctrl+Z → Ctrl+Y reproduces the post-paste state', async () => {
		const original = 'Alpha\n\nBeta\n\nGamma\n';
		await editor.loadContent(original);

		await editor.focusBlockStart(0);
		await editor.page.keyboard.press(extendKey('docEnd'));

		const pasteMd = 'One\n\nTwo\n';
		await editor.seedClipboard(pasteMd);
		await editor.paste();

		await editor.bridge.waitForSourceWith((s, e) => s.trim() === e.trim(), pasteMd);
		const postPasteSource = (await editor.bridge.getSource()).trim();

		await editor.undo();
		await editor.bridge.waitForSourceWith((s, e) => s.trim() === e.trim(), original);

		await editor.redo();
		await editor.bridge.waitForSourceWith((s, e) => s.trim() === e, postPasteSource);

		expect(await editor.bridge.isCrossBlockSelection()).toBe(false);
	});

	test('single-paragraph paste over cross-block selection: one undo restores', async () => {
		const original = '# Heading\n\nPara one\n\nPara two\n';
		await editor.loadContent(original);

		await editor.focusBlockStart(0);
		await editor.page.keyboard.press(extendKey('docEnd'));

		await editor.seedClipboard('replacement');
		await editor.paste();
		await editor.bridge.waitForSourceContains('replacement');

		await editor.undo();
		await editor.bridge.waitForSourceWith((s, e) => s.trim() === e.trim(), original);
	});

	test('cross-block top-level paste of multi-block content is one undo unit', async () => {
		await editor.loadContent('hello\n\nworld\n');
		const before = await editor.bridge.getSource();

		await editor.seedClipboard('alpha\n\nbeta\n');

		await editor.focusBlockAtPath([0], 0);
		await editor.shiftClickBlock([1], 'world'.length);
		await editor.waitForCrossBlock(true);

		await editor.paste();
		await editor.bridge.waitForSourceContains('alpha');

		const afterPaste = await editor.bridge.getSource();
		expect(afterPaste).toContain('beta');
		expect(afterPaste).not.toContain('hello');
		expect(afterPaste).not.toContain('world');

		await editor.page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceWith((s, b) => s.trim() === b.trim(), before);
	});

	test('cross-block paste across list items is one undo unit', async () => {
		await editor.loadContent('1. one\n2. two\n3. three\n');
		const before = await editor.bridge.getSource();

		await editor.seedClipboard('alpha\n\nbeta\n');

		await editor.focusBlockAtPath([0, 0, 0], 0);
		await editor.shiftClickBlock([0, 1, 0], 'two'.length);
		await editor.waitForCrossBlock(true);
		await editor.paste();
		await editor.bridge.waitForSourceContains('alpha');

		expect(await editor.bridge.getSource()).toContain('beta');

		await editor.page.keyboard.press('ControlOrMeta+z');
		await editor.bridge.waitForSourceWith((s, b) => s.trim() === b.trim(), before);
	});
});

// Out of the describe: the fresh editor beside it navigates a second page.
test('paste read back block for block in a quote shows each state as a fresh load does', async ({
	page
}) => {
	const original = '> aX\n>\n> bX\n\nc\n';
	const pasted = '> aY\n>\n> ```\n> bY\n> ```\n\nc\n';
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent(original);
	const fresh = new EditorPage(await page.context().newPage());
	await fresh.goto();
	await fresh.loadContent(pasted);
	const before = await renderedBlocks(page);

	await editor.focusBlockAtPath([0, 0], 1);
	await editor.shiftClickBlock([0, 1], 2);
	await editor.waitForCrossBlock(true);
	await editor.seedClipboard('Y\n\n```\nbY\n```');
	await editor.paste();
	await editor.bridge.waitForSourceContains('bY');
	expect(await editor.bridge.getSource()).toBe(pasted);
	await expect
		.poll(async () =>
			blockDifferences(await renderedBlocks(page), await renderedBlocks(fresh.page))
		)
		.toEqual([]);
	const after = await renderedBlocks(page);

	await editor.undo();
	await editor.bridge.waitForSourceContains('bX');
	expect(await editor.bridge.getSource()).toBe(original);
	await expect.poll(() => renderedBlocks(page)).toEqual(before);

	await editor.redo();
	await editor.bridge.waitForSourceContains('bY');
	await expect.poll(() => renderedBlocks(page)).toEqual(after);
});
