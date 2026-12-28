import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../../fixtures';
import { skipUnlessSupported } from '../../browser-engine';
import { desktopDrag } from '../../desktop-drag';
import { wholeBlockInput } from '../../whole-block-input';
import {
	getCalls,
	pasteFiles,
	releaseImport,
	setResponses
} from '../clipboard/image-paste-harness';
import { PluginsPage } from './helpers';

// A box's drawing lists every picture import waiting to land in it, a paste's too
// (`requirements/plugins/children-waits.md`), on `/test/plugins?seed=strip&imagePaste=on`.

type Page = PluginsPage['page'];

const N = '![N](n.png)';
const M = '![M](m.png)';
const Z = '![Z](z.png)';
const A = '![A](a.png)';
const B = '![B](b.png)';
const box = (title: string, ...children: string[]) =>
	`before\n\n:::strip ${title}\n\n${children.map((c) => `${c}\n\n`).join('')}:::\n\nafter\n`;
const DOC = box('T', A, B);
const CODE = (body: string) => `\`\`\`\n${body}\n\`\`\``;
const PHOTO = readFileSync(resolve('static/test-fixtures/photos/sunset-120x80.png'));

async function open(page: Page, doc = DOC): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('strip&imagePaste=on');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(doc);
	await editor.waitForRenderFlush();
	await setResponses(page, [{ markdown: N, hold: true }]);
	return editor;
}

/** What the strip writes of `ctx.imports`: each import's `slot:files`; null with none. */
const waiting = (page: Page) =>
	page.locator('.strip-box').evaluate((box) => box.getAttribute('data-waiting'));

const imported = (page: Page, calls = 1) =>
	expect.poll(() => getCalls(page).then((made) => made.length)).toBe(calls);

const pastePicture = async (page: Page, name = 'n.png', calls = 1) => {
	await pasteFiles(page, [{ name, type: 'image/png' }]);
	await imported(page, calls);
};

const source = (editor: PluginsPage) => editor.bridge.getSource();
/** What the host heard of pictures that landed nowhere. */
const refusals = (page: Page) =>
	page.evaluate(() =>
		(window as any).__test.imagePaste.errors().map((e: { message: string }) => e.message)
	);
const REFUSED = ['an imported image had nowhere to land; nothing inserted'];

const pointIn = (page: Page, path: number[], fx: number) =>
	page.evaluate(
		({ path, fx }) => {
			const box = document
				.querySelector(`[data-block-path='${JSON.stringify(path)}']`)!
				.getBoundingClientRect();
			return { x: box.left + box.width * fx, y: box.top + box.height / 2 };
		},
		{ path, fx }
	);

// [row, the document, how the picture is handed over, its listing while it waits, the bytes after]
const ROUTES: [string, string, (editor: PluginsPage) => Promise<unknown>, string, string][] = [
	[
		'Ctrl+V at A’s end',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], A.length);
			await pastePicture(editor.page);
		},
		'1:n.png',
		box('T', A, N, B)
	],
	[
		'Ctrl+V at A’s start',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], 0);
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', N, A, B)
	],
	[
		'Ctrl+V at the title’s end',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 0], ':::strip T'.length);
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', N, A, B)
	],
	[
		'Ctrl+V with a picture selected',
		DOC,
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], A.length);
			await editor.page.keyboard.press('Backspace');
			await pastePicture(editor.page);
		},
		'1:n.png',
		box('T', A, N, B)
	],
	[
		'Ctrl+V over a range from the first child into the second',
		box('T', 'one', 'two'),
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], 1);
			for (let i = 0; i < 4; i++) await editor.page.keyboard.press('Shift+ArrowRight');
			await pastePicture(editor.page);
		},
		'0:n.png',
		box('T', `o${N}wo`)
	],
	[
		'Ctrl+V on a divider focused whole',
		box('T', A, '***', B),
		async (editor) => {
			const rule = editor.page.locator('.thematic-break-block');
			await rule.click();
			await expect(wholeBlockInput(rule)).toBeFocused();
			await pastePicture(editor.page);
		},
		'2:n.png',
		box('T', A, '***', N, B)
	],
	[
		'Ctrl+V at a gap caret between two code blocks',
		box('T', CODE('one'), CODE('two')),
		async (editor) => {
			await editor.focusBlockAtPath([1, 1], '```\none\n```'.length);
			await editor.page.keyboard.press('ArrowDown');
			const gap = () => editor.page.evaluate(() => (window as any).__test.getGapCaret());
			await expect.poll(gap).toEqual({ parentPath: [1], index: 2 });
			await pastePicture(editor.page);
		},
		'1:n.png',
		box('T', CODE('one'), N, CODE('two'))
	],
	[
		'the strip’s `+`, its own ticket listed',
		DOC,
		async (editor) => {
			const chooser = editor.page.waitForEvent('filechooser');
			await editor.page.locator('.strip-add').click();
			const files = [{ name: 'n.png', mimeType: 'image/png', buffer: PHOTO }];
			await (await chooser).setFiles(files);
			await imported(editor.page);
			await expect(editor.page.locator('.strip-box')).toHaveAttribute('data-own-listed', 'true');
		},
		'2:n.png',
		box('T', A, B, N)
	],
	[
		'a picture dropped on A’s right half',
		DOC,
		async (editor) => {
			skipUnlessSupported(editor.page, 'cdp');
			const at = await pointIn(editor.page, [1, 1], 0.75);
			const drag = await desktopDrag(editor.page, ['n.png'], PHOTO);
			await drag.over(at);
			await drag.drop(at);
			await imported(editor.page);
		},
		'1:n.png',
		box('T', A, N, B)
	]
];

test.describe('every route lists its import in the box it lands in', () => {
	for (const [name, doc, hand, listed, after] of ROUTES)
		test(name, async ({ page }) => {
			const editor = await open(page, doc);
			await hand(editor);
			await expect.poll(() => waiting(page)).toBe(listed);
			expect(await source(editor)).toBe(doc);
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(after);
			await expect.poll(() => waiting(page)).toBe(null);
		});
});

test.describe('the listed slot follows what is written while it waits', () => {
	const write = (
		page: Page,
		by: 'hostReplace' | 'peerWrite',
		from: number,
		to: number,
		md: string
	) =>
		page.evaluate(([by, from, to, md]) => (window as any).__test[by as 'peerWrite'](from, to, md), [
			by,
			from,
			to,
			md
		] as const);
	// [row, the write while a paste at A's end waits, the listing then, the bytes after]
	const WRITES: [string, (editor: PluginsPage) => Promise<unknown>, string, string][] = [
		[
			'the host writes a picture at A’s first byte',
			({ page }) => write(page, 'hostReplace', DOC.indexOf(A), DOC.indexOf(A), `${Z}\n\n`),
			'2:n.png',
			box('T', Z, A, N, B)
		],
		[
			'a peer writes a paragraph above the box',
			({ page }) => write(page, 'peerWrite', 0, 0, 'peer\n\n'),
			'1:n.png',
			`peer\n\n${box('T', A, N, B)}`
		],
		[
			'a peer takes slide B out',
			({ page }) => write(page, 'peerWrite', DOC.indexOf(B), DOC.indexOf(':::\n\nafter'), ''),
			'1:n.png',
			box('T', A, N)
		]
	];
	for (const [name, act, listed, after] of WRITES)
		test(name, async ({ page }) => {
			const editor = await open(page);
			await editor.focusBlockAtPath([1, 1], A.length);
			await pastePicture(page);
			await act(editor);
			await expect.poll(() => waiting(page)).toBe(listed);
			await releaseImport(page);
			await expect.poll(() => source(editor)).toBe(after);
		});

	test('an undo takes back the empty slide above it', async ({ page }) => {
		const editor = await open(page);
		await editor.focusBlockAtPath([1, 1], 0);
		await page.keyboard.press('Enter');
		await expect.poll(() => source(editor)).not.toBe(DOC);
		await editor.focusBlockAtPath([1, 2], A.length);
		await pastePicture(page);
		await expect.poll(() => waiting(page)).toBe('2:n.png');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => source(editor)).toBe(DOC);
		await expect.poll(() => waiting(page)).toBe('1:n.png');
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(box('T', A, N, B));
	});
});

test.describe('a box that went while a picture waited in it', () => {
	test('undone away and redone, the box lists nothing and the picture is refused', async ({
		page
	}) => {
		const bare = 'before\n\nafter\n';
		const editor = await open(page, bare);
		await editor.focusBlockAtPath([0], 'before'.length);
		await page.evaluate(
			(md) => (window as any).__test.insertMarkdown(md, true),
			DOC.slice('before\n\n'.length, -'\n\nafter\n'.length)
		);
		await expect.poll(() => source(editor)).toBe(DOC);
		await editor.focusBlockAtPath([1, 1], A.length);
		await pastePicture(page);
		await expect.poll(() => waiting(page)).toBe('1:n.png');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => source(editor)).toBe(bare);
		await page.keyboard.press('ControlOrMeta+Shift+z');
		await expect.poll(() => source(editor)).toBe(DOC);
		expect(await waiting(page)).toBe(null);
		await releaseImport(page);
		await expect.poll(() => refusals(page)).toEqual(REFUSED);
		expect(await source(editor)).toBe(DOC);
	});

	test('the same document loaded again: its box lists nothing, and the picture is refused', async ({
		page
	}) => {
		const editor = await open(page);
		await editor.focusBlockAtPath([1, 1], A.length);
		await pastePicture(page);
		await expect.poll(() => waiting(page)).toBe('1:n.png');
		await editor.loadContent(DOC);
		await expect.poll(() => waiting(page)).toBe(null);
		await releaseImport(page);
		await expect.poll(() => refusals(page)).toEqual(REFUSED);
		expect(await source(editor)).toBe(DOC);
	});
});

test.describe('two pictures pasted at one caret, the second before the first landed', () => {
	/** The harness holding two imports, N and M. */
	async function openWithTwo(page: Page, doc: string) {
		const editor = await open(page, doc);
		await setResponses(page, [
			{ markdown: N, hold: true },
			{ markdown: M, hold: true }
		]);
		return editor;
	}

	// [the caret, the document, the block and offset, the slot of the first to land, the children
	// after, in the order they landed]
	const CARETS: [string, string, [number[], number], number, (x: string, y: string) => string[]][] =
		[
			['A’s end', DOC, [[1, 1], A.length], 1, (x, y) => [A, x, y, B]],
			['A’s start', DOC, [[1, 1], 0], 0, (x, y) => [x, y, A, B]],
			['the last slide’s end', DOC, [[1, 2], B.length], 2, (x, y) => [A, B, x, y]],
			['the title’s end', DOC, [[1, 0], ':::strip T'.length], 0, (x, y) => [x, y, A, B]],
			['an empty slide', box('T'), [[1, 1], 0], 0, (x, y) => [x, y]]
		];
	for (const [name, doc, [path, offset], slot, after] of CARETS)
		for (const [order, at] of [
			['first answered first', 0],
			['second answered first', 1]
		] as const)
			test(`at ${name}, the ${order}: both land, one after the other`, async ({ page }) => {
				const editor = await openWithTwo(page, doc);
				await editor.focusBlockAtPath(path, offset);
				await pastePicture(page);
				await pastePicture(page, 'm.png', 2);
				await expect.poll(() => waiting(page)).toBe(`${slot}:n.png ${slot}:m.png`);
				const [first, second] = at === 0 ? [N, M] : [M, N];
				await releaseImport(page, at);
				await expect.poll(() => waiting(page)).toBe(`${slot + 1}:${at === 0 ? 'm' : 'n'}.png`);
				await releaseImport(page);
				await expect.poll(() => source(editor)).toBe(box('T', ...after(first, second)));
				expect(await refusals(page)).toEqual([]);
			});

	test('at A’s end, with nothing done meanwhile: the caret ends after the last to land', async ({
		page
	}) => {
		const editor = await openWithTwo(page, DOC);
		await editor.focusBlockAtPath([1, 1], A.length);
		await pastePicture(page);
		await pastePicture(page, 'm.png', 2);
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(box('T', A, N, B));
		await releaseImport(page);
		await expect.poll(() => source(editor)).toBe(box('T', A, N, M, B));
		const caret = () => page.evaluate(() => (window as any).__test.getSelection()?.focus);
		await expect.poll(caret).toEqual({ path: [1, 3], offset: M.length });
	});
});

test('a picture pasted over text in the title row is listed nowhere: it lands in the title', async ({
	page
}) => {
	const editor = await open(page, box('Title', A, B));
	await editor.focusBlockAtPath([1, 0], ':::strip '.length);
	for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
	await pastePicture(page);
	await editor.waitForRenderFlush();
	expect(await waiting(page)).toBe(null);
	await releaseImport(page);
	await expect.poll(() => source(editor)).toBe(box(`${N}le`, A, B));
});

test('a paste outside any box is listed in none', async ({ page }) => {
	const editor = await open(page);
	await editor.focusBlockAtPath([0], 'before'.length);
	await pastePicture(page);
	expect(await waiting(page)).toBe(null);
	await releaseImport(page);
	await expect.poll(() => source(editor)).toBe(DOC.replace('before', `before${N}`));
	expect(await waiting(page)).toBe(null);
});
