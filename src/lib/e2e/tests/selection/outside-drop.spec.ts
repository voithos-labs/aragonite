import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { pastLineEnd } from './multi-click-helpers';
import { pointAtRaw, textRunEnd, textRunStart } from '../../text-runs';
import { dropCaretOverDrag, dropFromOutside, firedDropFromOutside } from '../../outside-drag';
import { isFirefox, isWebKit } from '../../browser-engine';
import { extendKey, isMacOS } from '../../platform-keys';

// Text dropped from outside the editor lands as its paste (`requirements/selection/outside-drop.md`).

const DOC = [
	'# Heading text',
	'',
	'para alpha bravo',
	'',
	'> quote line',
	'',
	'| aa | bb |',
	'| --- | --- |',
	'| cee | dd |',
	'',
	'last para',
	''
].join('\n');

const WORD = { 'text/plain': 'chip' };
const PARAGRAPHS = { 'text/plain': 'one\n\ntwo', 'text/html': '<p>one</p><p>two</p>' };
const LIVE = 'some **bold** and [link](https://x.y/) and `code` end\n\nsecond para\n';

/** Whether every top-level text block shows exactly its bytes, as source mode paints them: a native
 *  insert the editor never read shows on screen and not in the tree. */
function textShowsBytes(page: Page): Promise<boolean> {
	return page.evaluate(() => {
		const doc = (window as any).__test.getDocument();
		return doc.children.every((block: { kind: string; raw: string }, i: number) => {
			if (block.kind !== 'paragraph' && block.kind !== 'heading') return true;
			const host = document.querySelector(`[data-block-path='[${i}]']`);
			const surface = host?.querySelector('[contenteditable="true"]');
			return surface?.textContent === block.raw.replace(/\r?\n$/, '');
		});
	});
}

test.describe('a drop from outside the editor', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(DOC);
	});

	/** Drops `data` at `to`, expects `expected` in one undo step, then undoes back to `DOC`. */
	async function landsAsOneStep(
		data: Record<string, string>,
		to: { x: number; y: number },
		expected: string,
		before = DOC
	): Promise<void> {
		const depth = await editor.bridge.getUndoDepth();
		await dropFromOutside(editor.page, data, to);
		await expect.poll(() => editor.bridge.getSource()).toBe(expected);
		expect(await editor.bridge.getUndoDepth()).toBe(depth + 1);
		expect(await textShowsBytes(editor.page)).toBe(true);
		await editor.undo();
		await expect.poll(() => editor.bridge.getSource()).toBe(before);
	}

	test('a word between two letters lands with no space added', async ({ page }) => {
		const to = await pointAtRaw(page, [1], 13);
		await landsAsOneStep(WORD, to, DOC.replace('bravo', 'brchipavo'));
	});

	test('a word past a line end joins the line', async ({ page }) => {
		await landsAsOneStep(WORD, await pastLineEnd(page, 'bravo'), DOC.replace('bravo', 'bravochip'));
	});

	test('two paragraphs land as two paragraphs', async ({ page }) => {
		const expected = DOC.replace('bravo', 'bravoone\n\ntwo');
		await landsAsOneStep(PARAGRAPHS, await pastLineEnd(page, 'bravo'), expected);
	});

	test('two paragraphs at a quoted line keep the quote', async ({ page }) => {
		const expected = DOC.replace('> quote line', '> quote lineone\n>\n> two');
		await landsAsOneStep(PARAGRAPHS, await pastLineEnd(page, 'quote line'), expected);
	});

	test('a list dropped mid-paragraph lands as the list', async ({ page }) => {
		const to = await pointAtRaw(page, [1], 13);
		const expected = DOC.replace('para alpha bravo', 'para alpha br\n\n- a\n- bavo');
		await landsAsOneStep({ 'text/plain': '- a\n- b' }, to, expected);
	});

	test('a link lands its URL', async ({ page }) => {
		const link = {
			'text/uri-list': 'https://e.com/p',
			'text/plain': 'https://e.com/p',
			'text/html': '<a href="https://e.com/p">a link</a>'
		};
		const expected = DOC.replace('bravo', 'bravohttps://e.com/p');
		await landsAsOneStep(link, await pastLineEnd(page, 'bravo'), expected);
	});

	test('a word at a cell end lands in the cell', async ({ page }) => {
		const to = await textRunEnd(page, 'cee');
		await landsAsOneStep(WORD, to, DOC.replace('| cee |', '| ceechip |'));
	});

	test('two lines on a cell land after the table', async ({ page }) => {
		const to = await textRunEnd(page, 'cee');
		const expected = DOC.replace('| cee | dd |\n', '| cee | dd |\n\none\n\ntwo\n');
		await landsAsOneStep(PARAGRAPHS, to, expected);
	});

	test('a word on the top padding above a code block lands in the gap', async ({ page }) => {
		const fenced = '```\ncode\n```\n\nend para\n';
		await editor.loadContent(fenced);
		const to = await page.evaluate(() => {
			const root = document.querySelector('.editor')!.getBoundingClientRect();
			const first = document.querySelector("[data-block-path='[0]']")!.getBoundingClientRect();
			return { x: first.left + 8, y: (root.top + first.top) / 2 };
		});
		await landsAsOneStep(WORD, to, `chip\n\n${fenced}`, fenced);
	});

	test('a held range across blocks ends, and the word lands at the drop point', async ({
		page
	}) => {
		await editor.clickBlockAtPath([0], 3);
		await editor.shiftClickBlock([1], 5);
		await editor.waitForCrossBlock(true);
		await dropFromOutside(page, WORD, await pastLineEnd(page, 'last para'));
		await expect
			.poll(() => editor.bridge.getSource())
			.toBe(DOC.replace('last para', 'last parachip'));
		await editor.waitForCrossBlock(false);
	});

	test('text equal to the last copy lands as text, not as the copy', async ({ page }) => {
		await editor.loadContent('# bravo\n\nlast para\n');
		await editor.clickBlockAtPath([0], 0);
		await page.keyboard.press(extendKey('lineEnd'));
		await page.keyboard.press('ControlOrMeta+c');
		await editor.waitForClipboardWrite();
		await dropFromOutside(page, { 'text/plain': '# bravo' }, await pastLineEnd(page, 'last para'));
		await expect.poll(() => editor.bridge.getSource()).toBe('# bravo\n\nlast para# bravo\n');
	});

	test('a data: picture address lands nothing', async ({ page }) => {
		const depth = await editor.bridge.getUndoDepth();
		await dropFromOutside(
			page,
			{ 'text/plain': 'data:image/png;base64,AAAA' },
			await pastLineEnd(page, 'bravo')
		);
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(DOC);
		expect(await editor.bridge.getUndoDepth()).toBe(depth);
	});

	test('a drag carrying a file is left to the browser', async ({ page }) => {
		const to = await pastLineEnd(page, 'bravo');
		const prevented = await page.evaluate((to) => {
			const data = new DataTransfer();
			data.items.add(new File(['x'], 'pic.png', { type: 'image/png' }));
			data.setData('text/plain', 'chip');
			const over = document.elementFromPoint(to.x, to.y)!;
			const init = {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
				clientX: to.x,
				clientY: to.y
			};
			const dragover = new DragEvent('dragover', init);
			const drop = new DragEvent('drop', init);
			over.dispatchEvent(dragover);
			over.dispatchEvent(drop);
			return { dragover: dragover.defaultPrevented, drop: drop.defaultPrevented };
		}, to);
		expect(prevented).toEqual({ dragover: false, drop: false });
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	test('a drop the page already handled is not taken', async ({ page }) => {
		await page.evaluate(() => {
			const parent = document.querySelector('.editor')!.parentElement!;
			parent.addEventListener('drop', (e) => e.preventDefault(), { capture: true });
		});
		await dropFromOutside(page, WORD, await pastLineEnd(page, 'bravo'));
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	test('reading mode lands nothing', async ({ page }) => {
		await editor.setPresentationMode('reading');
		await dropFromOutside(page, WORD, await pastLineEnd(page, 'bravo'));
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	test('the word lands at the drawn point when focus leaving moves the lines', async ({ page }) => {
		await editor.loadContent('# Title\n\nalpha bravo\n\ncharlie delta\n');
		await editor.clickBlockAtPath([0], 7);
		for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
		const drawnAt = await textRunStart(page, 'alpha');
		// Fired, so focus stays in the emptied heading until the drop, as a drag from another app.
		await firedDropFromOutside(page, WORD, await pastLineEnd(page, 'charlie delta'));
		await expect.poll(() => editor.bridge.getSource()).toBe('\nalpha bravo\n\ncharlie deltachip\n');
		// The row's premise: the heading gave way as focus left it, which moved the lines up.
		expect((await textRunStart(page, 'alpha')).y).toBeLessThan(drawnAt.y);
	});

	test('the drop caret stands over the editor and goes when the drag leaves', async ({ page }) => {
		test.skip(isFirefox(page) || (isMacOS && isWebKit(page)), 'the drag is fired by hand there');
		const shown = await dropCaretOverDrag(page, WORD, await pastLineEnd(page, 'bravo'));
		expect(shown).toEqual({ during: 1, after: 0 });
		expect(await editor.bridge.getSource()).toBe(DOC);
	});
});

test.describe('a drop from outside in live mode', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
	});

	for (const [edge, landed] of [
		['bold', 'some **boldX** and'],
		['link', '[link](https://x.y/)X and'],
		['code', '`codeX` end']
	] as const) {
		test(`a letter at the ${edge} run's end lands where a typed letter goes`, async ({ page }) => {
			await editor.loadContent(LIVE);
			await dropFromOutside(page, { 'text/plain': 'X' }, await textRunEnd(page, edge));
			await expect.poll(() => editor.bridge.getSource()).toContain(landed);
		});
	}
});

test.describe('a drop from outside with a paste rewrite', () => {
	test('the rewrite runs, as on a paste', async ({ page }) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('alerts');
		const to = await pastLineEnd(page, 'intro');
		await dropFromOutside(page, { 'text/plain': 'wow!! ok' }, to);
		await expect.poll(() => editor.bridge.getSource()).toContain('introWOW!! OK\n');
	});
});
