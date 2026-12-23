import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { gotoReady } from '../../goto-ready';
import { clickInPlace } from '../../click-in-place';
import { edgeKey } from '../../platform-keys';
import { pointAtRaw } from '../../text-runs';
import { waitForAllImagesLoaded } from '../blocks/image/helpers';

/** `view.pin` and `view.track` in a browser (requirements/plugins/pin.md). */

interface Box {
	left: number;
	top: number;
	height: number;
}

const view = <T>(page: Page, call: string, ...args: unknown[]) =>
	page.evaluate(({ call, args }) => (window as any).__test.view[call](...args) as T, {
		call,
		args
	});

const pinBox = (page: Page): Promise<Box | null> =>
	page.evaluate(() => {
		const el = document.querySelector<HTMLElement>('[data-testid="view-pin"]');
		if (!el || el.style.visibility === 'hidden') return null;
		const { left, top, height } = el.getBoundingClientRect();
		return { left, top, height };
	});

const far = (a: Box | null, b: Box | null) =>
	a && b
		? Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.height - b.height))
		: Infinity;

const pinIsAt = (page: Page, box: () => Promise<Box | null>) =>
	expect.poll(async () => far(await pinBox(page), await box())).toBeLessThan(0.6);

test('a pin goes with its word through both people’s typing', async ({ page }) => {
	await gotoReady(page, '/test/collab');
	await page.evaluate(() => {
		const { source, editor } = (window as any).__test;
		source('first line\n\nthe quick heron\n');
		const el = document.createElement('div');
		el.dataset.testid = 'view-pin';
		el.style.cssText = 'width: 2px; height: var(--editor-pin-height); background: magenta';
		editor('b').view.pin(el, editor('b').doc.text.indexOf('heron'));
	});
	const heronInB = () =>
		page.evaluate(() => {
			const b = (window as any).__test.editor('b');
			const { left, top, height } = b.view.caretBoxAt(b.doc.text.indexOf('heron'));
			return { left, top, height };
		});
	await pinIsAt(page, heronInB);
	const start = (await pinBox(page))!.left;
	for (const at of ['a', 'b'] as const) {
		const quick = page.getByTestId(`editor-${at}`).getByText('the quick heron');
		await clickInPlace(quick, { position: { x: 2, y: 8 } });
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.type('see ');
		await expect
			.poll(() => page.evaluate(() => (window as any).__test.text('b')))
			.toContain(at === 'a' ? 'see the quick heron' : 'see see the quick heron');
		await pinIsAt(page, heronInB);
	}
	expect((await pinBox(page))!.left).toBeGreaterThan(start + 30);
});

test.describe('where a real caret is, a pin at its byte has its box', () => {
	const click = (path: number[], raw: number) => async (editor: EditorPage) => {
		const point = await pointAtRaw(editor.page, path, raw);
		await editor.page.mouse.click(point.x, point.y);
	};
	const ROWS: Record<string, { source: string; caret(editor: EditorPage): Promise<unknown> }> = {
		'in a table cell': {
			source: '| one | two |\n| --- | --- |\n| ant | bee |\n',
			caret: async ({ page }) => {
				await clickInPlace(page.locator('.editor [role="cell"]').last());
				await page.keyboard.press(edgeKey('lineEnd'));
			}
		},
		'in a code block': { source: '```\nlet a = 1;\nlet b = 2;\n```\n', caret: click([0], 4 + 15) },
		'in an empty list item': {
			source: '- ant\n- bee\n',
			caret: async (editor) => {
				await editor.focusBlockAtPath([0, 1, 0], 3);
				await editor.page.keyboard.press('Enter');
			}
		},
		'at the end of a line': {
			source: 'one two\n\nthree\n',
			caret: (editor) => editor.focusBlockEnd(0)
		},
		'beside a picture': {
			source: 'see ![cat|80](/test-fixtures/sample.png)\n',
			caret: async (editor) => {
				await editor.focusBlockEnd(0);
				await editor.page.keyboard.press(edgeKey('lineEnd'));
			}
		}
	};
	for (const [name, { source, caret }] of Object.entries(ROWS)) {
		test(name, async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			await editor.loadContent(source);
			await waitForAllImagesLoaded(page);
			await caret(editor);
			await editor.waitForRenderFlush();
			const head = await view<number>(page, 'head');
			await view(page, 'pin', head);
			await pinIsAt(page, () => view<Box>(page, 'caretBox'));
			expect((await pinBox(page))!.height).toBeGreaterThan(8);
		});
	}
});

test('a pin on a divider stands at the block’s corner', async ({ page }) => {
	const editor = new EditorPage(page);
	await editor.goto('?presentationMode=live');
	await editor.loadContent('one\n\n---\n\ntwo\n');
	await view(page, 'pin', 'one\n\n'.length);
	await view(page, 'hold', 1);
	await pinIsAt(page, () => view<Box>(page, 'boxOf'));
});

test('a pin stays at its byte’s caret through the modes, and grows with a heading', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto();
	const source = 'a **bold** word here\n\nlast\n';
	await editor.loadContent(source);
	const at = source.indexOf('here');
	await view(page, 'pin', at);
	for (const mode of ['live', 'reading', 'preview-block', 'source'] as const) {
		await editor.setPresentationMode(mode);
		await pinIsAt(page, () => view<Box>(page, 'caretBoxAt', at));
	}
	const small = (await pinBox(page))!.height;
	await editor.focusBlockStart(0);
	await page.keyboard.type('# ');
	await pinIsAt(page, () => view<Box>(page, 'caretBoxAt', at + 2));
	expect((await pinBox(page))!.height).toBeGreaterThan(small + 4);
});

test.describe('a host’s own measure', () => {
	test('two notes in the page’s column stay level and stacked as a picture above loads', async ({
		page
	}) => {
		await gotoReady(page, '/test/page-scroll?blocks=12');
		const tops = () =>
			page.evaluate(() => {
				const { view, getSource } = (window as any).__test;
				const at = getSource().indexOf('Paragraph 9');
				const line = view.boxesOf(at, at + 9)[0].top;
				const notes = [...document.querySelectorAll('[data-testid="notes"] > div')];
				return { line, notes: notes.map((el) => el.getBoundingClientRect().top) };
			});
		await page.evaluate(() => {
			const { view, getSource } = (window as any).__test;
			const at = getSource().indexOf('Paragraph 9');
			view.notes(
				[
					{ from: at, to: at + 9 },
					{ from: at + 12, to: at + 20 }
				],
				30
			);
		});
		const before = await tops();
		expect(Math.abs(before.notes[0] - before.line)).toBeLessThan(1);
		await page.evaluate(() => (window as any).__pageScroll.loadDocumentImage());
		await expect.poll(async () => (await tops()).line - before.line).toBeGreaterThan(100);
		await expect
			.poll(async () => {
				const { line, notes } = await tops();
				return Math.max(Math.abs(notes[0] - line), Math.abs(notes[1] - line - 30));
			})
			.toBeLessThan(1);
	});

	test('one whose write changes the editor’s height settles, with no size loop reported', async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(`${'one two three '.repeat(60)}\n\nfour\n`);
		await page.evaluate(() => {
			(window as any).__loops = [];
			window.addEventListener('error', (e) => (window as any).__loops.push(e.message));
		});
		await view(page, 'narrowByHeight');
		const padding = () =>
			page.evaluate(() => document.querySelector<HTMLElement>('.editor')!.style.paddingRight);
		const start = await padding();
		// Taller by style alone, so the size report is what runs the measure.
		await page.evaluate(() => {
			document.querySelector<HTMLElement>('.editor [data-block-path]')!.style.paddingBottom =
				'400px';
		});
		await expect.poll(padding).not.toBe(start);
		await editor.waitForRenderFlush();
		const settled = await padding();
		await editor.waitForResizeObserverFlush();
		expect(await padding()).toBe(settled);
		expect(await page.evaluate(() => (window as any).__loops)).toEqual([]);
	});
});
