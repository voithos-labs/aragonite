import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { gotoReady } from '../../goto-ready';
import { multiClick } from '../../multi-click';
import { COPY_DRAG_MODIFIERS, extendKey } from '../../platform-keys';
import { dragSelection, holdSelectionDrag } from '../../selection-drag';
import { skipUnlessSupported } from '../../browser-engine';
import { pointAtRaw, type Point } from '../../text-runs';
import { pastLineEnd } from './multi-click-helpers';
import { fingerDrag } from '../../touch';

// Dragging a range the editor paints across blocks (`requirements/selection/range-drag.md`). Drops
// aim past a line's end, the one point no font metric moves.

const PARAS =
	'first alpha line\n\nsecond bravo line\n\nthird charlie line\n\nfourth delta line\n\nfifth echo line\n';
const ACROSS = { anchor: { path: [0], offset: 8 }, focus: { path: [2], offset: 8 } };

type End = { path: number[]; offset: number };

/** A range from `anchor` to `focus`, made by a click and a Shift+click. */
async function selectAcross(editor: EditorPage, anchor: End, focus: End): Promise<void> {
	await editor.focusBlockAtPath(anchor.path, anchor.offset);
	await editor.shiftClickBlock(focus.path, focus.offset);
	await editor.waitForCrossBlock(true);
}

/** Counts each drag that starts on the range's paint, the drag this feature adds. */
function countPaintDrags(page: Page): Promise<void> {
	return page.evaluate(() => {
		const w = window as unknown as { __paintDrags: number };
		w.__paintDrags = 0;
		document.addEventListener(
			'dragstart',
			(e) => {
				if ((e.target as Element).hasAttribute?.('data-range-drag')) w.__paintDrags++;
			},
			true
		);
	});
}

const paintDrags = (page: Page) =>
	page.evaluate(() => (window as unknown as { __paintDrags: number }).__paintDrags);

/** What Ctrl+X over the range, a click at `drop` and a paste leave: the expected result of a drop. */
async function cutClickPaste(
	editor: EditorPage,
	doc: string,
	select: () => Promise<void>,
	drop: () => Promise<Point>
): Promise<string> {
	await editor.loadContent(doc);
	await select();
	await editor.page.keyboard.press('ControlOrMeta+x');
	await editor.waitForClipboardWrite();
	const at = await drop();
	await editor.page.mouse.click(at.x, at.y);
	await editor.paste();
	await editor.waitForRenderFlush();
	return editor.bridge.getSource();
}

test.describe('dragging a range across blocks', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	/** The drop of `select`'s range at `drop`, pressed at `press`, beside its cut-and-paste twin. */
	async function dropBesideTwin(
		doc: string,
		select: () => Promise<void>,
		press: () => Promise<Point>,
		drop: () => Promise<Point>
	): Promise<string> {
		const twin = await cutClickPaste(editor, doc, select, drop);
		expect(twin).not.toBe(doc);
		await editor.loadContent(doc);
		await select();
		await countPaintDrags(editor.page);
		await dragSelection(editor.page, await press(), await drop());
		await editor.bridge.waitForSourceEquals(twin);
		expect(await paintDrags(editor.page)).toBe(1);
		return twin;
	}

	// The bar hides while a drag is in flight; a drop that lands rewrites the node the drag began on.
	for (const route of ['range', 'word'] as const) {
		test(`the selection toolbar comes back after a ${route} dropped in the editor`, async ({
			page
		}) => {
			skipUnlessSupported(page, 'pointerAfterDrag');
			await editor.loadContent(PARAS);
			const toolbar = page.locator('[data-testid="selection-toolbar"]');
			if (route === 'range') {
				await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
				await dragSelection(page, await pointAtRaw(page, [1], 9), await pastLineEnd(page, 'fifth'));
			} else {
				const bravo = await pointAtRaw(page, [1], 9);
				await multiClick(page, bravo, 2);
				await dragSelection(page, bravo, await pastLineEnd(page, 'fifth'));
			}
			await editor.bridge.waitForSource((s) => s !== PARAS);
			await editor.focusBlockEnd(0);
			await page.keyboard.press('Shift+ArrowDown');
			await editor.waitForCrossBlock(true);
			await expect(toolbar).toBeVisible();
		});
	}

	test('a range across paragraphs dropped two paragraphs down equals cut, click, paste', async ({
		page
	}) => {
		const select = () => selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const moved = await dropBesideTwin(
			PARAS,
			select,
			() => pointAtRaw(page, [1], 9),
			() => pastLineEnd(page, 'fourth delta line')
		);
		expect(moved).toBe(
			'first alarlie line\n\nfourth delta linepha line\n\nsecond bravo line\n\nthird ch\n\nfifth echo line\n'
		);
		expect(await page.evaluate(() => (window as any).__test.parseConverged())).toBe(true);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(PARAS);
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
		await editor.redo();
		await editor.bridge.waitForSourceEquals(moved);
	});

	test('live mode, a range from a bold run dropped two paragraphs down equals cut, click, paste', async ({
		page
	}) => {
		await editor.setPresentationMode('live');
		await dropBesideTwin(
			'first **alpha** line\n\nsecond bravo line\n\nthird charlie line\n\nfourth delta line\n',
			() => selectAcross(editor, { path: [0], offset: 10 }, ACROSS.focus),
			() => pointAtRaw(page, [1], 9),
			() => pastLineEnd(page, 'fourth delta line')
		);
	});

	test('a range across list items dropped below the list equals cut, click, paste', async ({
		page
	}) => {
		const doc = 'lead\n\n- item one\n- item two\n- item three\n\nlast line here\n';
		await dropBesideTwin(
			doc,
			() => selectAcross(editor, { path: [1, 0, 0], offset: 5 }, { path: [1, 1, 0], offset: 5 }),
			() => pointAtRaw(page, [1, 0, 0], 7),
			() => pastLineEnd(page, 'last line here')
		);
	});

	test('a rule and a heading held whole dropped past the last line equal cut, click, paste', async ({
		page
	}) => {
		const doc = 'first\n\n***\n\n# head\n\nlast\n';
		const select = async () => {
			await editor.holdBlockWhole('hr');
			await editor.shiftClickBlock([2], 6);
			await editor.waitForCrossBlock(true);
		};
		await dropBesideTwin(
			doc,
			select,
			() => pointAtRaw(page, [2], 3),
			() => pastLineEnd(page, 'last')
		);
	});

	// The core's mapping of a drop point through lines the cut joins to the block above.
	test('a range from a heading into a quote dropped on that quote line equals cut, click, paste', async ({
		page
	}) => {
		const doc = '# wwk wxk\n\n> wyk wzk\n> wak wbk\n> wck wdk\n';
		await dropBesideTwin(
			doc,
			() => selectAcross(editor, { path: [0], offset: 9 }, { path: [1, 0], offset: 0 }),
			async () => {
				const end = await pointAtRaw(page, [0], 8);
				return { x: end.x + 40, y: end.y };
			},
			() => pastLineEnd(page, 'wyk wzk')
		);
	});

	for (const modifier of COPY_DRAG_MODIFIERS) {
		test(`released with ${modifier} held, the range stays and a copy lands`, async ({ page }) => {
			skipUnlessSupported(page, 'modifierDrop');
			await editor.loadContent(PARAS);
			await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
			await dragSelection(
				page,
				await pointAtRaw(page, [1], 9),
				await pastLineEnd(page, 'fourth delta line'),
				{ copyWith: modifier }
			);
			await editor.bridge.waitForSource((s) => s.includes('fourth delta linepha line'));
			expect(await editor.bridge.getSource()).toContain('first alpha line\n\nsecond bravo line');
		});
	}

	test('a drop inside the range writes nothing and adds no undo step', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		await countPaintDrags(page);
		await dragSelection(page, await pointAtRaw(page, [1], 3), await pointAtRaw(page, [1], 12));
		await editor.waitForNoSourceMutation();
		expect(await paintDrags(page)).toBe(1);
		expect(await editor.bridge.getSource()).toBe(PARAS);
		expect(await editor.bridge.getUndoDepth()).toBe(0);
	});

	test('a press inside a list taller than the window drags an image no taller than it', async ({
		page
	}) => {
		const items = Array.from({ length: 300 }, (_, i) => `- list item number ${i}`).join('\n');
		await editor.loadContent(`top line\n\n${items}\n\nlow line\n`);
		await page.evaluate(() => {
			const set = DataTransfer.prototype.setDragImage;
			DataTransfer.prototype.setDragImage = function (image, x, y) {
				const w = window as unknown as { __imageHeight: number };
				w.__imageHeight = image.getBoundingClientRect().height;
				set.call(this, image, x, y);
			};
		});
		await editor.focusBlockAtPath([0], 2);
		await page.keyboard.press(extendKey('docEnd'));
		await editor.waitForCrossBlock(true);
		// The range paints before its end reaches the document's end, and the item mounts after that.
		const item = [1, 290, 0];
		await expect
			.poll(() =>
				page.evaluate((path) => (window as any).__test.pointAtRaw(path, 3) !== null, item)
			)
			.toBe(true);
		const at = await pointAtRaw(page, item, 3);
		const held = await holdSelectionDrag(page, at, { x: at.x + 40, y: at.y - 80 });
		await held.cancel();
		const height = await page.evaluate(
			() => (window as unknown as { __imageHeight: number }).__imageHeight
		);
		expect(height).toBeGreaterThan(0);
		expect(height).toBeLessThanOrEqual(page.viewportSize()!.height);
	});

	test('a drop onto a table cell writes nothing', async ({ page }) => {
		const doc = 'first alpha line\n\nsecond bravo line\n\n| a | b |\n| --- | --- |\n| c | d |\n';
		await editor.loadContent(doc);
		await selectAcross(editor, ACROSS.anchor, { path: [1], offset: 8 });
		const cell = await page.locator('.table-cell', { hasText: 'd' }).last().boundingBox();
		if (!cell) throw new Error('no cell');
		await dragSelection(page, await pointAtRaw(page, [0], 12), {
			x: cell.x + cell.width / 2,
			y: cell.y + cell.height / 2
		});
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(doc);
	});

	test('Escape mid-drag writes nothing and keeps the range for Backspace', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		await countPaintDrags(page);
		const held = await holdSelectionDrag(
			page,
			await pointAtRaw(page, [1], 9),
			await pastLineEnd(page, 'fourth delta')
		);
		await held.cancel();
		await editor.waitForNoSourceMutation();
		expect(await paintDrags(page)).toBe(1);
		expect(await editor.bridge.getSource()).toBe(PARAS);
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
		// The drag's end let go of the range it held, so writes stop being recorded for it.
		expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
		await page.keyboard.press('Backspace');
		await editor.bridge.waitForSource((s) => s.startsWith('first alarlie line\n'));
	});

	test('a click sent at a cancelled drag’s release over the range keeps it', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const release = await pointAtRaw(page, [2], 3);
		const held = await holdSelectionDrag(page, await pointAtRaw(page, [1], 9), release);
		await held.cancel();
		// Firefox sends this click after Escape ends a drag; Chromium sends none.
		await page.evaluate(({ x, y }) => {
			const init = { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y };
			document.elementFromPoint(x, y)!.dispatchEvent(new MouseEvent('click', init));
		}, release);
		await editor.waitForRenderFlush();
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
	});

	// A write landing mid-drag, from the host or a collaborator, moves the range with its bytes; only
	// a write inside it declines the drop. The drop point is read at the release, after the write.
	const MOVED =
		'first alarlie line\n\nfourth delta linepha line\n\nsecond bravo line\n\nthird ch\n\nfifth echo line\n';
	const MID_DRAG: { name: string; write: [string, string, string] | null; landed: string }[] = [
		{ name: 'nothing written', write: null, landed: MOVED },
		{
			name: 'a paragraph written above the range',
			write: ['first', '', 'zero line\n\n'],
			landed: `zero line\n\n${MOVED}`
		},
		{
			name: 'a paragraph written between the range and the drop',
			write: ['fourth', '', 'inserted line\n\n'],
			landed: MOVED.replace('fourth', 'inserted line\n\nfourth')
		},
		{
			name: 'a word rewritten below both',
			write: ['echo', 'echo', 'ECHO'],
			landed: MOVED.replace('echo', 'ECHO')
		},
		{
			name: 'a word rewritten inside the range',
			write: ['bravo', 'bravo', 'BRAVO'],
			landed: PARAS.replace('bravo', 'BRAVO')
		}
	];
	for (const row of MID_DRAG) {
		test(`a draft committed mid-drag, ${row.name}: the drop lands on what the range holds`, async ({
			page
		}) => {
			await editor.loadContent(PARAS);
			await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
			const held = await holdSelectionDrag(
				page,
				await pointAtRaw(page, [1], 9),
				await pastLineEnd(page, 'fourth delta')
			);
			if (row.write) {
				const [at, replaced, text] = row.write;
				const from = PARAS.indexOf(at);
				const landed = await page.evaluate(
					([f, t, x]) => (window as any).__test.hostReplace(f, t, x),
					[from, from + replaced.length, text] as const
				);
				expect(landed).toBe(true);
			}
			await held.moveTo(await pastLineEnd(page, 'fourth delta'), 2);
			await held.release();
			await editor.bridge.waitForSourceEquals(row.landed);
			await editor.waitForNoSourceMutation();
			expect(await editor.bridge.getSource()).toBe(row.landed);
			// The drop let go of what the drag held, so writes stop being recorded for it.
			expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
		});
	}

	test('a source swap mid-drag: the drop writes nothing', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const held = await holdSelectionDrag(
			page,
			await pointAtRaw(page, [1], 9),
			await pastLineEnd(page, 'fourth delta')
		);
		const written = PARAS.replace('fifth echo', 'fifth ECHO');
		await page.evaluate((md) => (window as any).__test.setSource(md), written);
		await held.moveTo(await pastLineEnd(page, 'fourth delta'), 2);
		await held.release();
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(written);
	});

	test('dragged into a textarea, the range lands there as a copy and stays', async ({ page }) => {
		skipUnlessSupported(page, 'nativeDrop');
		await editor.loadContent(PARAS);
		await page.evaluate(() => {
			const field = document.createElement('textarea');
			field.id = 'e2e-outside-field';
			field.style.cssText = 'position:fixed;right:12px;top:60px;width:240px;height:120px';
			document.body.appendChild(field);
		});
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const field = await page.locator('#e2e-outside-field').boundingBox();
		if (!field) throw new Error('no textarea');
		await dragSelection(page, await pointAtRaw(page, [1], 9), { x: field.x + 20, y: field.y + 20 });
		await expect(page.locator('#e2e-outside-field')).toHaveValue(
			'pha line\n\nsecond bravo line\n\nthird ch'
		);
		expect(await editor.bridge.getSource()).toBe(PARAS);
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
	});

	test('a move under the drag threshold is a click at the press', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + 2, at.y, { steps: 2 });
		await page.mouse.up();
		const caret = { path: [1], offset: 9 };
		await expect
			.poll(() => editor.bridge.getSelectionPaths())
			.toEqual({ anchor: caret, focus: caret });
	});

	test('a click inside the range puts the caret at the press', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		await page.mouse.click(at.x, at.y);
		const caret = { path: [1], offset: 9 };
		await expect
			.poll(() => editor.bridge.getSelectionPaths())
			.toEqual({ anchor: caret, focus: caret });
		await page.keyboard.type('X');
		await editor.bridge.waitForSource((s) => s.includes('second brXavo line'));
	});

	test('a double click inside the range selects the word', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		await multiClick(page, await pointAtRaw(page, [1], 9), 2);
		await expect
			.poll(() => editor.bridge.getSelectionPaths())
			.toEqual({ anchor: { path: [1], offset: 7 }, focus: { path: [1], offset: 12 } });
	});

	test('Shift+click inside the range moves its focus there', async () => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		await editor.shiftClickBlock([1], 9);
		await expect
			.poll(() => editor.bridge.getSelectionPaths())
			.toEqual({ anchor: ACROSS.anchor, focus: { path: [1], offset: 9 } });
	});

	test('a right-click inside the range keeps it for Cut and Copy', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		await page.mouse.click(at.x, at.y, { button: 'right' });
		await expect(page.getByRole('menuitem', { name: 'Cut', exact: true })).toBeEnabled();
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
	});

	test('the mouse over the range shows the arrow', async ({ page }) => {
		await editor.loadContent(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		await page.mouse.move(at.x, at.y);
		const cursor = await page.evaluate(
			({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor,
			at
		);
		expect(cursor).toBe('default');
	});

	test("the host page's root element sees no change while the range is painted", async ({
		page
	}) => {
		await editor.loadContent(PARAS);
		await page.evaluate(() => {
			const w = window as unknown as { __htmlChanges: number };
			w.__htmlChanges = 0;
			new MutationObserver((records) => (w.__htmlChanges += records.length)).observe(
				document.documentElement,
				{ attributes: true }
			);
		});
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		await page.mouse.move(at.x, at.y, { steps: 4 });
		await page.keyboard.press('Shift+ArrowDown');
		await page.mouse.click(at.x, at.y);
		await editor.waitForCrossBlock(false);
		const changes = await page.evaluate(
			() => (window as unknown as { __htmlChanges: number }).__htmlChanges
		);
		expect(changes).toBe(0);
	});

	test("a click on a to-do's box inside the range toggles it", async ({ page }) => {
		const doc = 'top alpha line\n\n- [ ] task one\n- [ ] task two\n\nlow bravo line\n';
		await editor.loadContent(doc);
		await selectAcross(editor, { path: [0], offset: 4 }, { path: [2], offset: 4 });
		const box = await page.locator('.task-checkbox').nth(1).boundingBox();
		if (!box) throw new Error('no box');
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await editor.bridge.waitForSource((s) => s.includes('- [x] task two'));
	});

	test("a range made by keyboard under a mouse resting on a to-do's box: a click toggles it", async ({
		page
	}) => {
		await editor.loadContent('top alpha line\n\n- [ ] task one\n\nlow bravo line\n');
		await editor.focusBlockAtPath([0], 4);
		const box = await page.locator('.task-checkbox').boundingBox();
		if (!box) throw new Error('no box');
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.keyboard.press(extendKey('docEnd'));
		await editor.waitForCrossBlock(true);
		await page.mouse.down();
		await page.mouse.up();
		await editor.bridge.waitForSource((s) => s.includes('- [x] task one'));
	});

	test('after a word is dragged, a range made by keyboard drags from its paint', async ({
		page
	}) => {
		await editor.loadContent(PARAS);
		const bravo = await pointAtRaw(page, [1], 9);
		await multiClick(page, bravo, 2);
		await dragSelection(page, bravo, await pastLineEnd(page, 'fifth'));
		await editor.bridge.waitForSource((s) => s !== PARAS);
		await editor.focusBlockAtPath([0], 2);
		await page.keyboard.press(extendKey('docEnd'));
		await editor.waitForCrossBlock(true);
		const at = await pointAtRaw(page, [2], 3);
		const top = await page.evaluate(
			({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-range-drag'),
			at
		);
		expect(top).toBe(true);
	});

	test('the drag handle of a block beside the range still reorders it', async ({ page }) => {
		const doc = 'first alpha line\n\nsecond bravo line\n\n```\nA\n```\n\n```\nB\n```\n';
		await editor.loadContent(doc);
		await selectAcross(editor, { path: [0], offset: 8 }, { path: [1], offset: 8 });
		const card = page.locator('.block-host', { hasText: 'A' }).last();
		await card.hover();
		const grip = await card.locator('.block-drag-handle').first().boundingBox();
		const below = await page.locator('.block-host', { hasText: 'B' }).last().boundingBox();
		if (!grip || !below) throw new Error('no handle');
		await page.mouse.move(grip.x + grip.width / 2, grip.y + 10);
		await page.mouse.down();
		await page.mouse.move(below.x + below.width / 2, below.y + below.height - 2, { steps: 14 });
		await page.mouse.up();
		await editor.bridge.waitForSourceMatches(/B[\s\S]*A/);
	});
});

test.describe('the drag handle of an item the range holds whole', () => {
	test('shows when the mouse rests on its text, and reorders its item', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.openDocument('top line\n\n- one\n- two\n- three\n\nlow line\n');
		await selectAcross(editor, { path: [0], offset: 2 }, { path: [2], offset: 2 });
		const item = page.locator('.list-item-block', { hasText: 'two' }).last();
		const text = await pointAtRaw(page, [1, 1, 0], 1);
		await page.mouse.move(text.x, text.y, { steps: 3 });
		await expect(item.locator('.block-drag-handle').first()).toHaveCSS('opacity', '1');
		const grip = await item.locator('.block-drag-handle .grip').boundingBox();
		const below = await page.locator('.list-item-block', { hasText: 'three' }).last().boundingBox();
		if (!grip || !below) throw new Error('no handle');
		const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
		await page.mouse.move(at.x, at.y, { steps: 4 });
		await page.mouse.down();
		await page.mouse.move(below.x + below.width / 2, below.y + below.height - 2, { steps: 14 });
		await page.mouse.up();
		await editor.bridge.waitForSourceMatches(/- one[\s\S]*- three[\s\S]*- two/);
	});
});

// Ruling 60: the drop caret stands at the formula's edge, so the range lands there, beside it.
test('a range dropped on an inline formula lands beside it, where its caret is drawn', async ({
	page
}) => {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('math');
	await editor.loadContent('Before $x^2$ after\n\nNext one\n\nLast two\n');
	await selectAcross(editor, { path: [1], offset: 5 }, { path: [2], offset: 4 });
	const katex = await page.locator('.editor .katex').first().boundingBox();
	if (!katex) throw new Error('no formula');
	await dragSelection(page, await pointAtRaw(page, [1], 6), {
		x: katex.x + katex.width / 2,
		y: katex.y + katex.height / 2
	});
	await expect
		.poll(() => editor.bridge.getSource())
		.toMatch(/^Before (one\n\nLast\$x\^2\$|\$x\^2\$one\n\nLast) after\n/);
});

test.describe('a range dragged between editors', () => {
	const documents = (page: Page) =>
		page.evaluate(() =>
			(window as any).__parityDocuments.map((read: () => { children: { raw: string }[] }) =>
				read()
					.children.map((c) => c.raw)
					.join('')
			)
		);

	// A drop's removal runs after its paste lands, which can be after the drag's end.
	for (const fired of [false, true])
		test(`it leaves the first editor and lands in the second${fired ? ', the drag ended first' : ''}`, async ({
			page
		}) => {
			await gotoReady(page, '/test/multi-editor');
			const first = page.locator('.editor').nth(0);
			const one = await first.getByText('One').boundingBox();
			const alpha = await first.getByText('Alpha paragraph').boundingBox();
			const beta = await page.locator('.editor').nth(1).getByText('Beta paragraph').boundingBox();
			if (!one || !alpha || !beta) throw new Error('no line');
			await page.mouse.click(one.x + 4, one.y + one.height / 2);
			await page.keyboard.down('Shift');
			await page.mouse.click(alpha.x + 30, alpha.y + alpha.height / 2);
			await page.keyboard.up('Shift');
			await expect(first.locator('[data-range-drag]').first()).toBeAttached();
			await dragSelection(
				page,
				{ x: alpha.x + 10, y: alpha.y + alpha.height / 2 },
				{ x: beta.x + beta.width - 20, y: beta.y + beta.height / 2 },
				{ fired }
			);
			await expect.poll(async () => (await documents(page))[1]).toContain('One');
			await expect.poll(async () => (await documents(page))[0]).not.toContain('One');
			const [left, right] = await documents(page);
			expect(left).toContain('agraph');
			expect(right).toContain('Beta paragraph');
			expect(right).toContain('Alp');
			// The removal let go of the range it took out, so neither editor records writes for it.
			await expect
				.poll(() => page.evaluate(() => (window as any).__recordsWrites()))
				.toEqual([false, false]);
		});

	test('a drag out of the second editor, cancelled, lets go of its range', async ({ page }) => {
		await gotoReady(page, '/test/multi-editor');
		const second = page.locator('.editor').nth(1);
		const two = await second.getByText('Two').boundingBox();
		const beta = await second.getByText('Beta paragraph').boundingBox();
		if (!two || !beta) throw new Error('no line');
		await page.mouse.click(two.x + 4, two.y + two.height / 2);
		await page.keyboard.down('Shift');
		await page.mouse.click(beta.x + 30, beta.y + beta.height / 2);
		await page.keyboard.up('Shift');
		await expect(second.locator('[data-range-drag]').first()).toBeAttached();
		const from = { x: beta.x + 10, y: beta.y + beta.height / 2 };
		const held = await holdSelectionDrag(page, from, { x: from.x + 60, y: from.y + 40 });
		expect(await page.evaluate(() => (window as any).__recordsWrites())).toEqual([false, true]);
		await held.cancel();
		// Every editor hears the end, and the first doesn't end the second's drag for it.
		await expect
			.poll(() => page.evaluate(() => (window as any).__recordsWrites()))
			.toEqual([false, false]);
	});
});

test.describe('a finger on a touch screen', () => {
	test.use({ hasTouch: true });

	test('a tap inside the range ends it at the tap', async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		const editor = new EditorPage(page);
		await editor.openDocument(PARAS);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		expect(
			await page.evaluate(
				({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-range-drag'),
				at
			)
		).toBe(false);
		await page.touchscreen.tap(at.x, at.y);
		await expect.poll(() => editor.bridge.ownsRange()).toBe(false);
	});
});

// A touch laptop: the primary pointer hovers, so the paint takes the mouse, and a finger meets it.
test.describe('a finger on a screen whose mouse hovers', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		skipUnlessSupported(page, 'cdp');
		editor = new EditorPage(page);
		await editor.goto();
		const filler = Array.from({ length: 30 }, (_, i) => `filler line ${i + 1}`).join('\n\n');
		await editor.loadContent(`${PARAS}\n${filler}\n`);
		await selectAcross(editor, ACROSS.anchor, ACROSS.focus);
		const at = await pointAtRaw(page, [1], 9);
		const onPaint = await page.evaluate(
			({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-range-drag'),
			at
		);
		expect(onPaint).toBe(true);
	});

	test('a swipe from inside the range keeps it', async ({ page }) => {
		const at = await pointAtRaw(page, [1], 9);
		await fingerDrag(page, at, { x: at.x, y: at.y - 300 }, { steps: 10 });
		expect(await editor.bridge.getSelectionPaths()).toEqual(ACROSS);
	});

	test('a tap inside the range ends it', async ({ page }) => {
		const at = await pointAtRaw(page, [1], 9);
		await fingerDrag(page, at, at, { steps: 1 });
		await expect.poll(() => editor.bridge.ownsRange()).toBe(false);
	});
});

// Ruling 59: a block drawn in place of its source takes no drop, its drop caret declined too.
test.describe('a range dropped on a block drawn in place of its source', () => {
	const DRAWN = [
		{
			what: 'block math',
			target: '.editor .katex',
			doc: 'one line\n\ntwo line\n\n$$x^2$$\n\nAfter\n'
		},
		{
			what: 'a toc',
			target: '.editor .toc-block-item',
			doc: '# Head\n\none line\n\ntwo line\n\n[[toc]]\n\nAfter\n'
		}
	];
	for (const { what, target, doc } of DRAWN) {
		test(`lands nothing on ${what}`, async ({ page }) => {
			const editor = new PluginsPage(page);
			await editor.gotoPlugins(what === 'a toc' ? 'toc' : 'mathblock');
			await editor.loadContent(doc);
			const first = what === 'a toc' ? 1 : 0;
			await selectAcross(editor, { path: [first], offset: 2 }, { path: [first + 1], offset: 2 });
			const box = await page.locator(target).first().boundingBox();
			if (!box) throw new Error(`no ${what}`);
			const drop = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			const held = await holdSelectionDrag(page, await pointAtRaw(page, [first], 4), drop);
			await expect(page.locator('.drop-caret')).toHaveCount(0);
			await held.release();
			await editor.waitForNoSourceMutation();
			expect(await editor.bridge.getSource()).toBe(doc);
		});
	}
});
