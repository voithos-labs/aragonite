import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { getCalls, setResponses } from '../clipboard/image-paste-harness';
import { PluginsPage } from './helpers';

// A file dragged over a box whose type takes children lands at the slot under the pointer, and the
// box hears the slot as `ctx.drag` (`requirements/plugins/children-drop.md`). The drags are the
// browser's own, through CDP, so `files` reads empty until the drop, as a real one does.

type Page = PluginsPage['page'];
type Point = { x: number; y: number };

const N = '![N](n.png)';
const strip = (title: string, ...children: string[]) =>
	`:::strip ${title}\n\n${children.map((c) => `${c}\n\n`).join('')}:::`;
const doc = (...blocks: string[]) => `${['before', ...blocks, 'after'].join('\n\n')}\n`;
const THREE = doc(strip('T', 'one', 'two', 'three'));
// A landing in a box with no children writes it flush against both lines, as any paste there does.
const EMPTY = doc(':::strip T\n:::');
const EMPTY_N = doc(`:::strip T\n${N}\n:::`);

async function open(page: Page, source: string, hook = true): Promise<PluginsPage> {
	skipUnlessSupported(page, 'cdp');
	const editor = new PluginsPage(page);
	await editor.gotoPlugins(hook ? 'strip&imagePaste=on' : 'strip');
	await page.evaluate(() => {
		(window as any).__test.imagePaste.reset();
		// After the editor's own listener: whether it took the drag.
		window.addEventListener('dragover', (e) => ((window as any).taken = e.defaultPrevented));
	});
	await setResponses(page, [{ markdown: N }]);
	await editor.loadContent(source);
	await editor.waitForRenderFlush();
	return editor;
}

/** A drag from the desktop carrying files named `names`, written to disk for the browser to read. */
async function desktopDrag(page: Page, names = ['n.png']) {
	// Not the test's output folder: the browser drags nothing from a path a test title spells.
	const dir = mkdtempSync(join(tmpdir(), 'drop-'));
	const files = names.map((name) => {
		const path = join(dir, name);
		writeFileSync(path, Buffer.from([137, 80, 78, 71]));
		return path;
	});
	const cdp = await page.context().newCDPSession(page);
	const data = { items: [], files, dragOperationsMask: 1 };
	const send = (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel', { x, y }: Point) =>
		cdp.send('Input.dispatchDragEvent', { type, x, y, data });
	let entered = false;
	return {
		async over(at: Point) {
			if (!entered) await send('dragEnter', at);
			entered = true;
			await send('dragOver', at);
		},
		drop: (at: Point) => send('drop', at),
		cancel: (at: Point) => send('dragCancel', at)
	};
}

/** A point `fx`, `fy` of the way across the box of the block at `path`. */
const pointIn = (page: Page, path: number[], fx = 0.5, fy = 0.5) =>
	page.evaluate(
		({ path, fx, fy }) => {
			const box = document
				.querySelector(`[data-block-path='${JSON.stringify(path)}']`)!
				.getBoundingClientRect();
			return { x: box.left + box.width * fx, y: box.top + box.height * fy };
		},
		{ path, fx, fy }
	);

/** The slot the strip at `path` draws its cue at, from `ctx.drag`; null with none. */
const cue = (page: Page, path = [1]) =>
	page.evaluate(
		(path) =>
			document
				.querySelector(`[data-block-path='${JSON.stringify(path)}'] .strip-box`)
				?.getAttribute('data-drag-slot') ?? null,
		path
	);

const scrollStrip = (page: Page, child: number) =>
	page.evaluate((child) => {
		const list = document.querySelector('.strip-box .block-list') as HTMLElement;
		list.style.scrollSnapType = 'none';
		const host = document.querySelector(`[data-block-path='[1,${child}]']`) as HTMLElement;
		list.scrollLeft += host.getBoundingClientRect().left - list.getBoundingClientRect().left;
	}, child);

const style = (page: Page, css: string) => page.addStyleTag({ content: css });

// [row, the document, set-up, where the point is, the slot, the bytes after]
const ROWS: [
	string,
	string,
	((page: Page) => Promise<unknown>) | null,
	(page: Page) => Promise<Point>,
	number,
	string
][] = [
	[
		'B1 child 1, left half',
		THREE,
		null,
		(p) => pointIn(p, [1, 1], 0.25),
		0,
		doc(strip('T', N, 'one', 'two', 'three'))
	],
	[
		'B2 child 1, right half',
		THREE,
		null,
		(p) => pointIn(p, [1, 1], 0.75),
		1,
		doc(strip('T', 'one', N, 'two', 'three'))
	],
	[
		'B3 scrolled to child 2, left half',
		THREE,
		(p) => scrollStrip(p, 2),
		(p) => pointIn(p, [1, 2], 0.25),
		1,
		doc(strip('T', 'one', N, 'two', 'three'))
	],
	[
		'B4 scrolled to child 2, right half',
		THREE,
		(p) => scrollStrip(p, 2),
		(p) => pointIn(p, [1, 2], 0.75),
		2,
		doc(strip('T', 'one', 'two', N, 'three'))
	],
	[
		'B5 scrolled to the last, right half',
		THREE,
		(p) => scrollStrip(p, 3),
		(p) => pointIn(p, [1, 3], 0.75),
		3,
		doc(strip('T', 'one', 'two', 'three', N))
	],
	[
		'B6 the gap between child 1 and 2',
		THREE,
		async (p) => {
			await style(p, '.strip-box .block-list.block-list { column-gap: 40px }');
			await scrollStrip(p, 2);
			await p.evaluate(
				() => ((document.querySelector('.strip-box .block-list') as HTMLElement).scrollLeft -= 100)
			);
		},
		async (p) => ({ ...(await pointIn(p, [1, 2], 0)), x: (await pointIn(p, [1, 2], 0)).x - 20 }),
		1,
		doc(strip('T', 'one', N, 'two', 'three'))
	],
	[
		'B7 the title row, past the first child’s middle',
		THREE,
		null,
		(p) => pointIn(p, [1, 0], 0.9),
		0,
		doc(strip('T', N, 'one', 'two', 'three'))
	],
	['B8 an empty strip’s frame', EMPTY, null, (p) => pointIn(p, [1], 0.5, 0.6), 0, EMPTY_N],
	[
		'B9 one child, right half',
		doc(strip('T', 'one')),
		null,
		(p) => pointIn(p, [1, 1], 0.75),
		1,
		doc(strip('T', 'one', N))
	],
	[
		'C8-1 the title line of a one-line empty box',
		EMPTY,
		(p) => style(p, '.strip-box .block-list.block-list { grid-template-rows: auto }'),
		(p) => pointIn(p, [1, 0]),
		0,
		EMPTY_N
	]
];

test.describe('a file dropped on a box that takes children', () => {
	for (const [name, source, setUp, at, slot, after] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page, source);
			await setUp?.(page);
			const point = await at(page);
			const drag = await desktopDrag(page);
			await drag.over(point);
			await expect.poll(() => cue(page)).toBe(String(slot));
			expect(await page.locator('.drop-caret').count()).toBe(0);
			await drag.drop(point);
			await expect.poll(() => editor.bridge.getSource()).toBe(after);
			await expect.poll(() => cue(page)).toBe(null);
		});

	const MISSES: [string, string | null][] = [
		['C8-3 just below a full box', null],
		[
			'C8-4 just below a one-line box',
			'.strip-box .block-list.block-list { grid-template-rows: auto }'
		]
	];
	for (const [name, css] of MISSES)
		test(`${name}: the drop caret stands in the paragraph below, and the picture lands at its start`, async ({
			page
		}) => {
			const editor = await open(page, EMPTY);
			if (css) await style(page, css);
			const box = await page.evaluate(() =>
				document.querySelector("[data-block-path='[1]']")!.getBoundingClientRect().toJSON()
			);
			const point = { x: box.left + 2, y: box.bottom + 2 };
			const drag = await desktopDrag(page);
			await drag.over(point);
			await expect.poll(() => cue(page)).toBe(null);
			expect(await page.locator('.drop-caret').count()).toBe(1);
			await drag.drop(point);
			await expect.poll(() => editor.bridge.getSource()).toBe(EMPTY.replace('after', `${N}after`));
		});
});

test.describe('ctx.drag', () => {
	test('is null once the drag leaves the box, leaves the editor, or is cancelled', async ({
		page
	}) => {
		const editor = await open(page, THREE);
		const drag = await desktopDrag(page);
		await drag.over(await pointIn(page, [1, 1], 0.75));
		await expect.poll(() => cue(page)).toBe('1');
		await drag.over(await pointIn(page, [2], 0.5));
		await expect.poll(() => cue(page)).toBe(null);
		await drag.over(await pointIn(page, [1, 1], 0.25));
		await expect.poll(() => cue(page)).toBe('0');
		await drag.over({ x: 2, y: 2 });
		await expect.poll(() => cue(page)).toBe(null);
		await drag.over(await pointIn(page, [1, 1], 0.25));
		await expect.poll(() => cue(page)).toBe('0');
		// CDP's cancel fires nothing in the page, so the leave Chromium sends on Escape is fired here:
		// no element entered, the point still inside.
		await page.evaluate(
			(to) => {
				const init = { bubbles: true, clientX: to.x, clientY: to.y, relatedTarget: null };
				document.elementFromPoint(to.x, to.y)!.dispatchEvent(new DragEvent('dragleave', init));
			},
			await pointIn(page, [1, 1], 0.25)
		);
		await expect.poll(() => cue(page)).toBe(null);
		expect(await editor.bridge.getSource()).toBe(THREE);
	});

	test('a drag across one box redraws nothing outside it', async ({ page }) => {
		await open(page, doc(strip('T', 'one', 'two'), 'middle', strip('U', 'three')));
		const outside = await page.evaluate(() => {
			const changes: string[] = [];
			const watch = new MutationObserver((records) =>
				records.forEach((r) => changes.push(`${r.type} ${(r.target as Element).className ?? ''}`))
			);
			for (const path of ['[2]', '[3]'])
				watch.observe(document.querySelector(`[data-block-path='${path}']`)!, {
					subtree: true,
					childList: true,
					attributes: true,
					characterData: true
				});
			(window as any).outside = changes;
			return document
				.querySelector("[data-block-path='[3]'] .strip-box")!
				.getAttribute('data-updates');
		});
		const drag = await desktopDrag(page);
		for (const fx of [0.1, 0.4, 0.6, 0.9]) await drag.over(await pointIn(page, [1, 1], fx));
		await expect.poll(() => cue(page)).toBe('1');
		await drag.cancel(await pointIn(page, [1, 1], 0.9));
		expect(await page.evaluate(() => (window as any).outside)).toEqual([]);
		expect(
			await page.evaluate(() =>
				document.querySelector("[data-block-path='[3]'] .strip-box")!.getAttribute('data-updates')
			)
		).toBe(outside);
	});
});

test.describe('what the box takes', () => {
	test('with no import hook: no cue, and the drag is not taken', async ({ page }) => {
		await open(page, THREE, false);
		const drag = await desktopDrag(page);
		await drag.over(await pointIn(page, [1, 1], 0.75));
		await expect.poll(() => cue(page)).toBe(null);
		expect(await page.evaluate(() => (window as any).taken)).toBe(false);
		await drag.cancel(await pointIn(page, [1, 1], 0.75));
	});

	test('a PDF, where the drag lists its items: no cue, not taken', async ({ page }) => {
		await open(page, THREE);
		const drag = await desktopDrag(page, ['x.pdf']);
		await drag.over(await pointIn(page, [1, 1], 0.75));
		await expect.poll(() => cue(page)).toBe(null);
		expect(await page.evaluate(() => (window as any).taken)).toBe(false);
		await drag.cancel(await pointIn(page, [1, 1], 0.75));
	});

	test('a PDF, where the drag lists no items: the cue, then nothing lands', async ({ page }) => {
		const editor = await open(page, THREE);
		const point = await pointIn(page, [1, 1], 0.75);
		const fire = (type: string) =>
			page.evaluate(
				({ type, to }) => {
					const w = window as any;
					if (!w.unlisted) {
						w.unlisted = new DataTransfer();
						w.unlisted.items.add(new File(['%PDF'], 'x.pdf', { type: 'application/pdf' }));
						// WebKit lists no items until the drop.
						Object.defineProperty(w.unlisted, 'items', { value: [] });
					}
					const init = { bubbles: true, cancelable: true, clientX: to.x, clientY: to.y };
					document
						.elementFromPoint(to.x, to.y)!
						.dispatchEvent(new DragEvent(type, { ...init, dataTransfer: w.unlisted }));
				},
				{ type, to: point }
			);
		await fire('dragover');
		await expect.poll(() => cue(page)).toBe('1');
		await fire('drop');
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(THREE);
		expect(await getCalls(page)).toEqual([]);
	});
});
