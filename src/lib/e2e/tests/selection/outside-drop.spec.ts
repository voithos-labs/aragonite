import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { pastLineEnd } from './multi-click-helpers';
import { pointAtRaw, textRunCenter, textRunEnd, textRunStart } from '../../text-runs';
import {
	dropCaretOverDrag,
	dropFromOutside,
	firedDropFromApp,
	firedDropFromOutside
} from '../../outside-drag';
import { getCalls, gotoWithHook, setResponses } from '../clipboard/image-paste-harness';
import { isFirefox, isWebKit, skipUnlessSupported } from '../../browser-engine';
import {
	dragSelection,
	holdSelectionDrag,
	outsideEditor,
	type DragOptions
} from '../../selection-drag';
import { gotoReady } from '../../goto-ready';
import { multiClick } from '../../multi-click';
import { COPY_DRAG_MODIFIERS, extendKey, isMacOS } from '../../platform-keys';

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

/** Fires `dragover` and `drop` carrying a word (and `files`) at the element under `to`, and says
 *  which the page prevented: a drop the editor leaves alone is prevented by neither. */
function firedPrevents(
	page: Page,
	to: { x: number; y: number },
	files: { name: string; type: string }[] = []
): Promise<{ dragover: boolean; drop: boolean }> {
	return page.evaluate(
		({ to, files }) => {
			const data = new DataTransfer();
			for (const { name, type } of files) data.items.add(new File(['x'], name, { type }));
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
		},
		{ to, files }
	);
}

/** The middle of the element `selector` names. */
async function centreOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
	const box = (await page.locator(selector).first().boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('a drop from outside the editor', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument(DOC);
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

	test('without the host’s image import, a dropped image is left to the browser', async ({
		page
	}) => {
		const to = await pastLineEnd(page, 'bravo');
		const prevented = await firedPrevents(page, to, [{ name: 'pic.png', type: 'image/png' }]);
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

	test('an editable a plugin keeps for itself keeps the browser’s drop', async ({ page }) => {
		await page.evaluate(() => {
			const field = document.createElement('div');
			field.contentEditable = 'true';
			field.dataset.testid = 'own-field';
			field.textContent = 'field';
			document.querySelector("[data-block-path='[1]']")!.appendChild(field);
		});
		const prevented = await firedPrevents(page, await centreOf(page, '[data-testid="own-field"]'));
		expect(prevented).toEqual({ dragover: false, drop: false });
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	test('a word on an empty cell lands in the cell', async ({ page }) => {
		const table = '| aa | bb |\n| --- | --- |\n|  | dd |\n\nlast\n';
		await editor.loadContent(table);
		const cell = page.locator('[data-table-row-idx="1"] .table-cell').first();
		const box = (await cell.boundingBox())!;
		await landsAsOneStep(
			WORD,
			{ x: box.x + box.width / 2, y: box.y + box.height / 2 },
			table.replace('|  |', '| chip |'),
			table
		);
	});

	test('the drop caret stands over the editor and goes when the drag leaves', async ({ page }) => {
		test.skip(isFirefox(page) || (isMacOS && isWebKit(page)), 'the drag is fired by hand there');
		const shown = await dropCaretOverDrag(page, WORD, await pastLineEnd(page, 'bravo'));
		expect(shown).toEqual({ during: 1, after: 0 });
		expect(await editor.bridge.getSource()).toBe(DOC);
	});
	test('the drop caret goes when the drag is cancelled over the editor', async ({ page }) => {
		test.skip(isFirefox(page) || (isMacOS && isWebKit(page)), 'the drag is fired by hand there');
		const at = await pastLineEnd(page, 'bravo');
		expect(await dropCaretOverDrag(page, WORD, at, 'escape')).toEqual({ during: 1, after: 0 });
		expect(await editor.bridge.getSource()).toBe(DOC);
	});
	test('the drop caret stands over an empty cell and over the gap above a code block', async ({
		page
	}) => {
		test.skip(isFirefox(page) || (isMacOS && isWebKit(page)), 'the drag is fired by hand there');
		await editor.loadContent('| aa | bb |\n| --- | --- |\n|  | dd |\n\nlast\n');
		const cell = await centreOf(page, '[data-table-row-idx="1"] .table-cell');
		expect(await dropCaretOverDrag(page, WORD, cell)).toEqual({ during: 1, after: 0 });
		await editor.loadContent('```\ncode\n```\n\nend\n');
		const gap = await page.evaluate(() => {
			const root = document.querySelector('.editor')!.getBoundingClientRect();
			const first = document.querySelector("[data-block-path='[0]']")!.getBoundingClientRect();
			return { x: first.left + 8, y: (root.top + first.top) / 2 };
		});
		expect(await dropCaretOverDrag(page, WORD, gap)).toEqual({ during: 1, after: 0 });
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

test.describe('a selection dragged out of the editor', () => {
	test('carries its Markdown and the editor’s own entry', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.openDocument('some **bold** words\n\nnext\n', '?presentationMode=live');
		await page.evaluate(() => {
			window.addEventListener('dragstart', (e) => {
				const data = e.dataTransfer!;
				(window as any).__dragged = {
					text: data.getData('text/plain'),
					own: data.getData('application/x-aragonite-range') !== ''
				};
			});
		});
		const word = await textRunCenter(page, 'bold');
		await multiClick(page, word, 2);
		await dragSelection(page, word, await pastLineEnd(page, 'next'));
		const dragged = await page.evaluate(() => (window as any).__dragged);
		// In live mode the browser's own text would drop the bold's markers.
		expect(dragged).toEqual({ text: '**bold**', own: true });
	});
});

test.describe('an image file dropped from outside', () => {
	const PNG = { name: 'shot.png', type: 'image/png' };
	const PICTURE = '![pic](asset://pic.png)';
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
		await editor.loadContent(DOC);
		await setResponses(page, [{ markdown: PICTURE }]);
	});

	test('goes to the host’s import and lands its Markdown at the drop point', async ({ page }) => {
		const depth = await editor.bridge.getUndoDepth();
		await firedDropFromOutside(page, {}, await pastLineEnd(page, 'bravo'), [PNG]);
		await expect
			.poll(() => editor.bridge.getSource())
			.toBe(DOC.replace('bravo', `bravo${PICTURE}`));
		expect((await getCalls(page)).map((call) => call.mimeType)).toEqual(['image/png']);
		expect(await editor.bridge.getUndoDepth()).toBe(depth + 1);
		await editor.undo();
		await expect.poll(() => editor.bridge.getSource()).toBe(DOC);
	});

	test('is heard as one edit and leaves the caret after its Markdown', async ({ page }) => {
		await page.evaluate(() => (window as any).__test.startEditOpCapture());
		await firedDropFromOutside(page, {}, await pastLineEnd(page, 'bravo'), [PNG]);
		await editor.bridge.waitForSourceContains(PICTURE);
		expect(await page.evaluate(() => (window as any).__test.stopEditOpCapture())).toHaveLength(1);
		await page.keyboard.type('X');
		await editor.bridge.waitForSourceContains(`bravo${PICTURE}X`);
	});

	test('an image beside text lands the image alone, as its paste does', async ({ page }) => {
		const to = await pastLineEnd(page, 'bravo');
		await firedDropFromOutside(page, { 'text/plain': 'caption' }, to, [PNG]);
		await expect
			.poll(() => editor.bridge.getSource())
			.toBe(DOC.replace('bravo', `bravo${PICTURE}`));
	});

	test('a file that is no image is left to the browser', async ({ page }) => {
		const to = await pastLineEnd(page, 'bravo');
		const note = { name: 'note.txt', type: 'text/plain' };
		await firedDropFromOutside(page, { 'text/plain': 'chip' }, to, [note]);
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSource()).toBe(DOC);
		expect(await getCalls(page)).toEqual([]);
	});
});

test.describe('a drop on the host’s header', () => {
	test('its text field and its own editable keep the browser’s drop', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.goto('?header=on');
		const before = await editor.bridge.getSource();
		for (const field of ['[data-testid="hero-title"]', '[data-testid="hero-note"]']) {
			const prevented = await firedPrevents(page, await centreOf(page, field));
			expect(prevented, field).toEqual({ dragover: false, drop: false });
		}
		expect(await editor.bridge.getSource()).toBe(before);
	});
});

test.describe('a drop on a block drawn in place of its source', () => {
	const DRAWN = [
		{ seed: 'mathblock', target: '.editor .katex', what: 'block math' },
		{ seed: 'toc', target: '.editor .toc-block-item', what: 'a toc' }
	];
	for (const { seed, target, what } of DRAWN) {
		test(`a word dropped on ${what} lands nothing and is left to the browser`, async ({ page }) => {
			const editor = new PluginsPage(page);
			await editor.gotoPlugins(seed);
			const before = await editor.bridge.getSource();
			const at = await centreOf(page, target);
			expect(await firedPrevents(page, at)).toEqual({ dragover: false, drop: false });
			await dropFromOutside(page, WORD, at);
			expect(await editor.bridge.getSource()).toBe(before);
			expect(await textShowsBytes(page)).toBe(true);
		});
	}

	test('a word dropped beside a table, where a click places nothing, lands nothing', async ({
		page
	}) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('mathtable');
		const before = await editor.bridge.getSource();
		const at = await page.evaluate(() => {
			const editorBox = document.querySelector('.editor')!.getBoundingClientRect();
			const table = document.querySelector("[data-block-path='[0]'] [role=table]")!;
			const box = table.getBoundingClientRect();
			return { x: Math.min(editorBox.right - 6, box.right + 40), y: box.top + box.height / 4 };
		});
		// Taken and landed nowhere: Firefox would otherwise write it into the nearest cell itself.
		expect(await firedPrevents(page, at)).toEqual({ dragover: true, drop: true });
		expect(await editor.bridge.getSource()).toBe(before);
	});

	test('a drag carried over a toc and let go on the text beside it lands there', async ({
		page
	}) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('toc');
		const toc = await centreOf(page, '.editor .toc-block-item');
		await dropFromOutside(page, WORD, await textRunEnd(page, 'Footer'), toc);
		await expect.poll(() => editor.bridge.getSource()).toMatch(/\n\nFooterchip\n$/);
	});
});

// Ruling 60: the drop caret stands at the formula's edge, so the drop lands there, beside it.
test('a word dropped on an inline formula lands beside it, where its caret is drawn', async ({
	page
}) => {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('math');
	await dropFromOutside(page, WORD, await centreOf(page, '.editor .katex'));
	await expect
		.poll(() => editor.bridge.getSource())
		.toMatch(/^Before (chip\$x\^2\$|\$x\^2\$chip) after\n/);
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

test.describe('a drop from another editor on the page', () => {
	/** Each editor's second line, the paragraph a word moves between, first editor first. */
	const paragraphs = (page: Page) =>
		page.evaluate(() =>
			(window as any).__parityDocuments.map(
				(read: () => { children: { raw: string }[] }) => read().children[1].raw
			)
		);

	/** The box of the line holding `text` in editor `index`: the page has no test bridge to aim with. */
	async function lineBox(page: Page, index: number, text: string) {
		const box = await page.locator('.editor').nth(index).getByText(text).boundingBox();
		if (!box) throw new Error(`no line ${text} in editor ${index}`);
		return box;
	}

	/** Double-clicks `Alpha`, the first word of the first editor's paragraph, and drags it past the
	 *  end of the second editor's paragraph line. */
	async function dragAlphaAcross(page: Page, options: DragOptions = {}): Promise<void> {
		await gotoReady(page, '/test/multi-editor');
		const alpha = await lineBox(page, 0, 'Alpha paragraph');
		const from = { x: alpha.x + 12, y: alpha.y + alpha.height / 2 };
		await multiClick(page, from, 2);
		const beta = await lineBox(page, 1, 'Beta paragraph');
		const to = { x: beta.x + beta.width - 20, y: beta.y + beta.height / 2 };
		await dragSelection(page, from, to, options);
	}

	test('a moved word leaves the first editor, and each undoes on its own', async ({ page }) => {
		await dragAlphaAcross(page);
		await expect.poll(() => paragraphs(page)).toEqual([' paragraph\n', 'Beta paragraphAlpha\n']);
		// Focus stays where the word went.
		expect(
			await page
				.locator('.editor')
				.nth(1)
				.evaluate((e) => e.contains(document.activeElement))
		).toBe(true);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => paragraphs(page)).toEqual([' paragraph\n', 'Beta paragraph\n']);
		const rest = await lineBox(page, 0, 'paragraph');
		await page.mouse.click(rest.x + rest.width - 20, rest.y + rest.height / 2);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => paragraphs(page)).toEqual(['Alpha paragraph\n', 'Beta paragraph\n']);
	});

	for (const into of [0, 1]) {
		test(`a drag the page cancels at its start moves nothing at a later drop into editor ${into}`, async ({
			page
		}) => {
			await gotoReady(page, '/test/multi-editor');
			const alpha = await lineBox(page, 0, 'Alpha paragraph');
			const from = { x: alpha.x + 12, y: alpha.y + alpha.height / 2 };
			await multiClick(page, from, 2);
			// A host that turns dragging off: the editor hears the drag start, and no drag follows.
			await page.evaluate(({ x, y }) => {
				document.addEventListener('dragstart', (e) => e.preventDefault());
				const init = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
				document.elementFromPoint(x, y)!.dispatchEvent(new DragEvent('dragstart', init));
			}, from);
			const line = await lineBox(page, into, 'paragraph');
			const end = { x: line.x + line.width - 20, y: line.y + line.height / 2 };
			await firedDropFromApp(page, WORD, end);
			const landed = ['Alpha paragraph\n', 'Beta paragraph\n'];
			landed[into] = landed[into].replace('\n', 'chip\n');
			await expect.poll(() => paragraphs(page)).toEqual(landed);
		});
	}

	test('a drop from an app into the first editor afterwards lands as its paste', async ({
		page
	}) => {
		await dragAlphaAcross(page);
		await expect.poll(() => paragraphs(page)).toEqual([' paragraph\n', 'Beta paragraphAlpha\n']);
		const rest = await lineBox(page, 0, 'paragraph');
		await firedDropFromApp(page, WORD, {
			x: rest.x + rest.width - 20,
			y: rest.y + rest.height / 2
		});
		await expect
			.poll(() => paragraphs(page))
			.toEqual([' paragraphchip\n', 'Beta paragraphAlpha\n']);
	});

	test('a drop from an app after a word was dragged to a text field lands as its paste', async ({
		page
	}) => {
		await gotoReady(page, '/test/multi-editor');
		const alpha = await lineBox(page, 0, 'Alpha paragraph');
		const from = { x: alpha.x + 12, y: alpha.y + alpha.height / 2 };
		await multiClick(page, from, 2);
		const field = (await page.getByTestId('outside-input').boundingBox())!;
		await dragSelection(page, from, { x: field.x + 20, y: field.y + field.height / 2 });
		const [first] = await paragraphs(page);
		const rest = await lineBox(page, 0, 'paragraph');
		await firedDropFromApp(page, WORD, {
			x: rest.x + rest.width - 20,
			y: rest.y + rest.height / 2
		});
		await expect
			.poll(() => paragraphs(page))
			.toEqual([first.replace('\n', 'chip\n'), 'Beta paragraph\n']);
	});

	test('with a copy key held the first editor keeps the word', async ({ page }) => {
		skipUnlessSupported(page, 'modifierDrop');
		await dragAlphaAcross(page, { copyWith: COPY_DRAG_MODIFIERS[0] });
		await expect
			.poll(() => paragraphs(page))
			.toEqual(['Alpha paragraph\n', 'Beta paragraphAlpha\n']);
	});
});

test.describe('a drop after the editor’s own drag ended outside it', () => {
	test('a word whose block scrolled away mid-drag stays, and a drop from an app lands', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto();
		const filler = Array.from({ length: 300 }, (_, i) => `para ${i} filler`);
		await editor.loadContent(['firstword tail', ...filler].join('\n\n') + '\n');
		const at = await textRunCenter(page, 'firstword');
		await multiClick(page, at, 2);
		const drag = await holdSelectionDrag(page, at, { x: at.x + 40, y: at.y + 80 });
		await editor.scrollEditorTo(1_000_000);
		// The dragged text's block is unmounted, so its `dragend` reaches no listener above it.
		expect(await page.locator("[data-block-path='[0]']").count()).toBe(0);
		await drag.moveTo(await outsideEditor(page), 6);
		await drag.release();
		await editor.scrollEditorTo(0);
		await firedDropFromApp(page, WORD, await textRunEnd(page, 'tail'));
		await expect.poll(() => editor.bridge.getSource()).toMatch(/^firstword tailchip\n/);
	});
});
