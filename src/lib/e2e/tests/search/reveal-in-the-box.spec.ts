import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { edgeKey } from '../../platform-keys';
import { count, findInput, openFind, typeQuery } from './helpers';

/* ---- The documents ---- */

const para = (i: number) => `Paragraph ${i} with a few ordinary words.`;
const WIDE_LINE = 'x'.repeat(280) + ' zebraword ' + 'y'.repeat(20);
const FENCE = 25;

/** 25 paragraphs, a fence of one line far wider than its box, 25 paragraphs. */
function wideDoc(matchAbove = false): string {
	const above = Array.from({ length: FENCE }, (_, i) =>
		matchAbove && i === 20 ? 'A zebraword above the code.' : para(i)
	);
	const below = Array.from({ length: 25 }, (_, i) => para(i + 100));
	return [...above, '```js\n' + WIDE_LINE + '\n```', ...below].join('\n\n') + '\n';
}

/** The word's raw offset in the fence, past its opening line. */
const WORD_IN_FENCE = '```js\n'.length + WIDE_LINE.indexOf('zebraword');

function tallDoc(): string {
	const lines = Array.from({ length: 200 }, (_, i) =>
		i === 150 ? 'let zebraword = 1;' : `let v${i} = ${i};`
	);
	return [
		...Array.from({ length: FENCE }, (_, i) => para(i)),
		'```js\n' + lines.join('\n') + '\n```'
	]
		.join('\n\n')
		.concat('\n');
}

/* ---- Reading what shows ---- */

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The code box's visible rect and the editor's visible band. */
function frame(page: Page): Promise<{ code: Box; band: Box }> {
	return page.evaluate((fence) => {
		const plain = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
		const code = document.querySelector(`[data-block-path="[${fence}]"] .code-block`)!;
		const editor = document.querySelector('.editor')!.getBoundingClientRect();
		const band = { ...plain(editor), bottom: Math.min(editor.bottom, innerHeight) };
		return { code: plain(code.getBoundingClientRect()), band };
	}, FENCE);
}

const activeMatch = (page: Page): Promise<Box | null> =>
	page.evaluate(() => {
		const shown = Array.from(document.querySelectorAll('.match-overlay-active'))
			.map((o) => o.getBoundingClientRect())
			.find((r) => r.width > 0);
		return shown
			? { left: shown.left, right: shown.right, top: shown.top, bottom: shown.bottom }
			: null;
	});

const caretBox = (page: Page): Promise<Box | null> =>
	page.evaluate(() => {
		const r = (window as any).__test.rects.caretRect() as DOMRect | null;
		return r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
	});

/** Throws unless `target` lies inside the code box sideways and inside the band down. */
async function expectShown(page: Page, target: () => Promise<Box | null>): Promise<void> {
	await expect
		.poll(async () => {
			const [box, { code, band }] = await Promise.all([target(), frame(page)]);
			if (!box) return 'nothing to show';
			const sideways = box.left >= code.left - 1 && box.right <= code.right + 1;
			const down = box.top >= band.top - 1 && box.bottom <= band.bottom + 1;
			return sideways && down ? 'shown' : JSON.stringify({ box, code, band });
		})
		.toBe('shown');
}

async function load(page: Page, md: string, mode: 'source' | 'live' = 'source') {
	const editor = new EditorPage(page);
	await editor.goto(`?presentationMode=${mode}`);
	await editor.loadContent(md);
	return editor;
}

/* ---- The routes ---- */

for (const mode of ['source', 'live'] as const) {
	test(`the find bar scrolls a long code line to its match (${mode})`, async ({ page }) => {
		const editor = await load(page, wideDoc(), mode);
		await openFind(editor);
		await typeQuery(editor, 'zebraword');
		await expect(count(page)).toHaveText(/1\s+of\s+1/);
		await expectShown(page, () => activeMatch(page));
	});
}

test('Enter in the find bar steps into a long code line and shows the match', async ({ page }) => {
	const editor = await load(page, wideDoc(true));
	await openFind(editor);
	await typeQuery(editor, 'zebraword');
	await expect(count(page)).toHaveText(/1\s+of\s+2/);
	await findInput(page).press('Enter');
	await expect(count(page)).toHaveText(/2\s+of\s+2/);
	await expectShown(page, () => activeMatch(page));
});

test('the find bar scrolls down to a match deep in a tall code block', async ({ page }) => {
	const editor = await load(page, tallDoc());
	await openFind(editor);
	await typeQuery(editor, 'zebraword');
	await expect(count(page)).toHaveText(/1\s+of\s+1/);
	await expect
		.poll(async () => {
			const [box, { band }] = await Promise.all([activeMatch(page), frame(page)]);
			return !!box && box.top >= band.top - 1 && box.bottom <= band.bottom + 1;
		})
		.toBe(true);
});

test('view.reveal of a byte in a long code line shows its character', async ({ page }) => {
	const md = wideDoc();
	await load(page, md);
	const byte = md.indexOf('zebraword');
	expect(await page.evaluate((at) => (window as any).__test.view.reveal(at), byte)).toBe(true);
	await expectShown(page, async () => {
		const boxes = await page.evaluate(
			(at) => (window as any).__test.view.boxesOf(at, at + 1),
			byte
		);
		return boxes[0] ?? null;
	});
});

for (const route of ['navigateTo', 'setSelection'] as const) {
	test(`${route} into a long code line shows the caret`, async ({ page }) => {
		await load(page, wideDoc());
		await page.evaluate(
			({ route, fence, offset }) => {
				const t = (window as any).__test;
				const at = { path: [fence], offset };
				return route === 'navigateTo'
					? t.rects.navigateTo([fence], offset)
					: t.setSelection({ anchor: at, focus: at });
			},
			{ route, fence: FENCE, offset: WORD_IN_FENCE }
		);
		await expectShown(page, () => caretBox(page));
	});
}

test('undo lands its caret far along a long code line and shows it', async ({ page }) => {
	const editor = await load(page, wideDoc());
	await editor.focusBlock(FENCE, WORD_IN_FENCE);
	await page.keyboard.type('Q');
	await editor.endTypingBatch();
	await editor.focusBlockStart(0);
	await page.evaluate((fence) => {
		document.querySelector(`[data-block-path="[${fence}]"] .code-block`)!.scrollLeft = 0;
	}, FENCE);
	await editor.undo();
	await expect.poll(() => editor.bridge.getSource()).not.toContain('Q');
	await expectShown(page, () => caretBox(page));
});

test('PageDown from the end of a long code line onto short lines shows the caret', async ({
	page
}) => {
	const lines = ['x'.repeat(300), ...Array.from({ length: 120 }, (_, i) => `s${i}`)];
	const editor = await load(page, 'intro\n\n```js\n' + lines.join('\n') + '\n```\n\nafter\n');
	await editor.focusBlock(1, '```js\n'.length);
	await page.keyboard.press(edgeKey('lineEnd'));
	await page.keyboard.press('PageDown');
	await expect
		.poll(async () => {
			const box = await caretBox(page);
			const code = await page.evaluate(() => {
				const el = document.querySelector('[data-block-path="[1]"] .code-block')!;
				const r = el.getBoundingClientRect();
				return { left: r.left, right: r.left + el.clientWidth };
			});
			return !!box && box.left >= code.left - 1 && box.left <= code.right + 1;
		})
		.toBe(true);
});
