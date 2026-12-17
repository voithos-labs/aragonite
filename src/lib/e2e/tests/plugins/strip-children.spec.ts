import { test, expect } from '../../fixtures';
import { edgeKey } from '../../platform-keys';
import { waitForImagesDecoded } from '../blocks/image/helpers';
import { PluginsPage } from './helpers';
import { count, findInput, openFind, typeQuery } from '../search/helpers';

// A `:::strip` box lays its thirty children side by side and keeps every one mounted, its height
// the type's own (`requirements/plugins/strip-children.md`).

type Page = PluginsPage['page'];

const CHILDREN = 30;
// Child 28 sits far off to the side of a strip that shows one child at a time.
const FAR = 28;

const childSource = (i: number) =>
	i === FAR
		? `Slide ${i} zzneedle here`
		: i % 2 === 0
			? `Slide ${i} words`
			: `![pic ${i}](/test-fixtures/sample.png)`;

/** The strip between `before` and `after`, with `filler` paragraphs on either side. */
function stripDoc(filler = 0, children = CHILDREN): string {
	const fill = Array.from({ length: filler }, (_, i) => `filler paragraph ${i} lorem ipsum`);
	const kids = Array.from({ length: children }, (_, i) => childSource(i));
	return [...fill, 'before', ':::strip T', ...kids, ':::', 'after', ...fill].join('\n\n') + '\n';
}

async function open(page: Page, source: string): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('strip');
	await editor.loadContent(source);
	await editor.waitForRenderFlush();
	return editor;
}

const view = <T>(page: Page, call: string, ...args: unknown[]) =>
	page.evaluate(({ call, args }) => (window as any).__test.view[call](...args) as T, {
		call,
		args
	});

/** The strip at top-level index `at`: its box height and the children its list holds. */
const stripAt = (page: Page, at: number) =>
	page.evaluate((at) => {
		const host = document.querySelector(`[data-block-path='[${at}]']`);
		const list = host?.querySelector('.strip-box .block-list');
		if (!host || !list) return null;
		return {
			height: Math.round(host.getBoundingClientRect().height),
			mounted: list.querySelectorAll(':scope > .block-host').length,
			spacers: list.querySelectorAll(':scope > .vr-spacer').length
		};
	}, at);

/** Where the child at `path` sits against the strip's visible box, or null while unmounted. */
const childInStrip = (page: Page, path: number[]) =>
	page.evaluate((path) => {
		const child = document.querySelector(`[data-block-path='${JSON.stringify(path)}']`);
		const list = child?.closest('.block-list');
		if (!child || !list) return null;
		const c = child.getBoundingClientRect();
		const l = list.getBoundingClientRect();
		return { shows: c.left >= l.left - 1 && c.right <= l.right + 1, left: c.left, right: l.right };
	}, path);

const topOf = (page: Page, at: number) =>
	page.evaluate((at) => {
		const el = document.querySelector(`[data-block-path='[${at}]']`);
		return el ? Math.round(el.getBoundingClientRect().top) : null;
	}, at);

const caretPath = async (editor: PluginsPage) => (await editor.bridge.getSelection())?.focus.path;

test.describe('a :::strip box of thirty children', () => {
	test('mounts every child and holds the type’s height as children are added', async ({ page }) => {
		const source = stripDoc();
		const editor = await open(page, source);
		const first = await stripAt(page, 1);
		expect(first).toMatchObject({ mounted: CHILDREN + 1, spacers: 0 });

		// Sixteen more, written in by the host before the closing line.
		const more = Array.from({ length: 16 }, (_, i) => `Added ${i}\n\n`).join('');
		const close = source.indexOf(':::\n\nafter');
		const wrote = await page.evaluate(
			({ at, text }) => (window as any).__test.hostReplace(at, at, text),
			{ at: close, text: more }
		);
		expect(wrote).toBe(true);
		await editor.waitForRenderFlush();
		expect(await stripAt(page, 1)).toEqual({ ...first, mounted: CHILDREN + 17 });
	});

	test('a picture loading after mount moves neither the box nor the block below', async ({
		page
	}) => {
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/test-fixtures/photos/photo-600x400.png', async (route) => {
			await held;
			await route.fallback();
		});
		const source = stripDoc().replace(
			'![pic 1](/test-fixtures/sample.png)',
			'![late](/test-fixtures/photos/photo-600x400.png)'
		);
		const editor = await open(page, source);
		const box = await stripAt(page, 1);
		const below = await topOf(page, 2);
		release();
		await waitForImagesDecoded(page.locator("img[src$='photo-600x400.png']"));
		await editor.waitForResizeObserverFlush();
		expect(await stripAt(page, 1)).toEqual(box);
		expect(await topOf(page, 2)).toBe(below);
	});

	test('ArrowDown and ArrowUp walk every child, into the box and out of it', async ({ page }) => {
		const editor = await open(page, stripDoc());
		await editor.focusBlockAtPath([0], 0);
		const inside = Array.from({ length: CHILDREN + 1 }, (_, i) => [1, i]);
		const down: unknown[] = [];
		for (let i = 0; i < CHILDREN + 2; i++) {
			await page.keyboard.press('ArrowDown');
			down.push(await caretPath(editor));
		}
		expect(down).toEqual([...inside, [2]]);
		const up: unknown[] = [];
		for (let i = 0; i < CHILDREN + 2; i++) {
			await page.keyboard.press('ArrowUp');
			up.push(await caretPath(editor));
		}
		expect(up).toEqual([...inside.reverse(), [0]]);
	});

	test('ArrowRight and ArrowLeft at each line’s edge walk every child', async ({ page }) => {
		const editor = await open(page, stripDoc());
		await editor.focusBlockAtPath([0], 0);
		const inside = Array.from({ length: CHILDREN + 1 }, (_, i) => [1, i]);
		const right: unknown[] = [];
		for (let i = 0; i < CHILDREN + 2; i++) {
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('ArrowRight');
			right.push(await caretPath(editor));
		}
		expect(right).toEqual([...inside, [2]]);
		const left: unknown[] = [];
		for (let i = 0; i < CHILDREN + 2; i++) {
			await page.keyboard.press(edgeKey('lineStart'));
			await page.keyboard.press('ArrowLeft');
			left.push(await caretPath(editor));
		}
		expect(left).toEqual([...inside.reverse(), [0]]);
	});

	test('find lands on a child off to the side, and the strip shows it', async ({ page }) => {
		const editor = await open(page, stripDoc());
		expect((await childInStrip(page, [1, FAR + 1]))?.shows).not.toBe(true);
		await openFind(editor);
		await typeQuery(editor, 'zzneedle');
		await expect(count(page)).toHaveText(/1\s+of\s+1/);
		await findInput(page).press('Enter');
		await editor.waitForRenderFlush();
		expect((await childInStrip(page, [1, FAR + 1]))?.shows).toBe(true);
	});

	test('one undo takes back each edit made in children far apart', async ({ page }) => {
		const source = stripDoc();
		const editor = await open(page, source);
		await editor.focusBlockAtPath([1, FAR + 1], 0);
		await page.keyboard.type('Q');
		await editor.bridge.waitForSourceContains('QSlide 28');
		await editor.endTypingBatch();
		await editor.focusBlockAtPath([1, 3], 0);
		await page.keyboard.type('R');
		await editor.bridge.waitForSourceContains('RSlide 2 ');
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source.replace('Slide 28', 'QSlide 28'));
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source);
		await editor.redo();
		await editor.bridge.waitForSourceEquals(source.replace('Slide 28', 'QSlide 28'));
	});

	for (const gesture of ['Shift+ArrowDown', 'a drag'] as const)
		test(`a selection across it by ${gesture} copies every child’s bytes`, async ({ page }) => {
			const source = stripDoc();
			const editor = await open(page, source);
			if (gesture === 'Shift+ArrowDown') {
				await editor.focusBlockAtPath([0], 0);
				for (let i = 0; i < CHILDREN + 2; i++) await page.keyboard.press('Shift+ArrowDown');
			} else {
				await editor.dragFromTo([0], 0, [2], 3);
			}
			expect(await editor.bridge.getSelection()).toMatchObject({
				anchor: { path: [0] },
				focus: { path: [2] }
			});
			await page.keyboard.press('ControlOrMeta+c');
			const box = source.slice(source.indexOf(':::strip'), source.indexOf('\n\nafter'));
			await editor.waitForClipboardContains(box);
		});

	test('the caret box and a reveal reach a child off to the side', async ({ page }) => {
		const source = stripDoc();
		const editor = await open(page, source);
		const at = source.indexOf('zzneedle');
		const box = await view<{ left: number } | null>(page, 'caretBoxAt', at);
		const strip = await childInStrip(page, [1, FAR + 1]);
		expect(box).not.toBeNull();
		expect(box!.left).toBeGreaterThan(strip!.right);
		expect(await view(page, 'reveal', at)).toBe(true);
		await editor.waitForRenderFlush();
		expect((await childInStrip(page, [1, FAR + 1]))?.shows).toBe(true);
	});

	test('scrolling a long document past it moves its box with the page, its height held', async ({
		page
	}) => {
		const filler = 150;
		const editor = await open(page, stripDoc(filler));
		const at = filler + 1;
		await page.mouse.move(400, 300);
		const seen: { scroll: number; top: number; height: number }[] = [];
		for (let i = 0; i < 60; i++) {
			await page.mouse.wheel(0, 120);
			await editor.waitForRenderFlush();
			// One read for the box and the scroll: a wheel's scroll may still be running, and a second
			// read would see a later page.
			const step = await page.evaluate((at) => {
				const host = document.querySelector(`[data-block-path='[${at}]']`);
				if (!host?.querySelector('.strip-box .block-list')) return null;
				const box = host.getBoundingClientRect();
				const scroll = document.querySelector('.editor')!.scrollTop;
				return { scroll, top: box.top, height: Math.round(box.height) };
			}, at);
			if (step) seen.push(step);
		}
		expect(seen.length).toBeGreaterThan(2);
		for (const step of seen) {
			expect(step.height).toBe(seen[0].height);
			// The box moves by exactly what the page scrolled: nothing above or in it re-measured.
			expect(step.top + step.scroll).toBeCloseTo(seen[0].top + seen[0].scroll, 0);
		}
	});
});
