import { test, expect } from '../../fixtures';
import { edgeKey } from '../../platform-keys';
import { getCalls, releaseImport, setResponses } from '../clipboard/image-paste-harness';
import { PluginsPage } from './helpers';

// A plugin hands picked pictures to the host's import at a slot of its box
// (`requirements/plugins/import-images.md`), on `/test/plugins?seed=strip`.

type Page = PluginsPage['page'];

const N = '![N](n.png)';
const M = '![M](m.png)';
const A = '![A](a.png)';
const B = '![B](b.png)';
const box = (title: string, ...children: string[]) =>
	`before\n\n:::strip ${title}\n\n${children.map((c) => `${c}\n\n`).join('')}:::\n\nafter\n`;
const DOC = box('T', A, B);

async function open(page: Page, hook = true): Promise<PluginsPage> {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins(hook ? 'strip&imagePaste=on' : 'strip');
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await editor.loadContent(DOC);
	await editor.waitForRenderFlush();
	return editor;
}

const probe = <T>(page: Page, call: string, ...args: unknown[]) =>
	page.evaluate(({ call, args }) => (window as any).__test.imagePaste[call](...args) as T, {
		call,
		args
	});

const png = (name: string) => ({ name, type: 'image/png' });

/** The strip's slot `slot` handed `names`, the first import held until `releaseImport`. */
async function importHeld(page: Page, slot: number, names = ['n.png'], answers = [N]) {
	await setResponses(page, [
		{ markdown: answers[0], hold: true },
		...answers.slice(1).map((markdown) => ({ markdown }))
	]);
	await probe(page, 'importImages', [1], slot, names.map(png));
	await expect.poll(() => getCalls(page).then((calls) => calls.length)).toBeGreaterThan(0);
}

const settled = (page: Page) =>
	probe<{ landed: string[]; declined: string[]; failed: string[] }>(page, 'importSettled');

const byteOf = (doc: string, needle: string) => doc.indexOf(needle);

const hostWrite = (page: Page, from: number, to: number, text: string) =>
	page.evaluate(([f, t, x]) => (window as any).__test.hostReplace(f, t, x), [
		from,
		to,
		text
	] as const);

// [row, slot, what happens while the import waits, the slot read then, the bytes after]
const ROWS: [
	string,
	number,
	((editor: PluginsPage) => Promise<unknown>) | null,
	number | null,
	string
][] = [
	['G5-1 between two pictures', 1, null, 1, box('T', A, N, B)],
	['G5-3 right after the title row', 0, null, 0, box('T', N, A, B)],
	['G5-4 after the last picture, the blank line over `:::` kept', 2, null, 2, box('T', A, B, N)],
	[
		'G5-5 a letter typed above the box',
		1,
		async (editor) => {
			await editor.focusBlockAtPath([0], 6);
			await editor.page.keyboard.type('X');
			await editor.bridge.waitForSourceContains('beforeX');
		},
		1,
		box('T', A, N, B).replace('before', 'beforeX')
	],
	[
		'G5-6 the picture before the slot deleted',
		1,
		(editor) => hostWrite(editor.page, byteOf(DOC, A), byteOf(DOC, B), ''),
		0,
		box('T', N, B)
	],
	[
		'G5-7 a picture written at the next one’s first byte goes in front',
		1,
		(editor) => hostWrite(editor.page, byteOf(DOC, B), byteOf(DOC, B), '![Z](z.png)\n\n'),
		2,
		box('T', A, '![Z](z.png)', N, B)
	],
	[
		'G5-8 a picture written after the one before',
		1,
		(editor) =>
			hostWrite(
				editor.page,
				byteOf(DOC, A) + A.length,
				byteOf(DOC, A) + A.length,
				'\n\n![Z](z.png)'
			),
		2,
		box('T', A, '![Z](z.png)', N, B)
	],
	[
		'G5-9 the title rewritten',
		0,
		(editor) =>
			hostWrite(editor.page, byteOf(DOC, ':::strip T') + 9, byteOf(DOC, ':::strip T') + 10, 'Trip'),
		0,
		box('Trip', N, A, B)
	],
	[
		'G5-10 the last picture deleted with the blank line over it, the slot at the end',
		2,
		(editor) => hostWrite(editor.page, byteOf(DOC, A) + A.length, byteOf(DOC, B) + B.length, ''),
		1,
		box('T', A, N)
	],
	[
		'G5-10 the last picture deleted with the blank line under it, the slot at the end',
		2,
		(editor) => hostWrite(editor.page, byteOf(DOC, B), byteOf(DOC, ':::\n\nafter'), ''),
		1,
		box('T', A, N)
	]
];

test.describe('editor.importImages at a slot', () => {
	for (const [name, slot, during, slotDuring, after] of ROWS)
		test(name, async ({ page }) => {
			const editor = await open(page);
			await importHeld(page, slot);
			expect(await probe(page, 'importSlot')).toBe(slot);
			if (during) await during(editor);
			expect(await probe(page, 'importSlot')).toBe(slotDuring);
			await releaseImport(page);
			expect(await settled(page)).toEqual({ landed: ['n.png'], declined: [], failed: [] });
			expect(await editor.bridge.getSource()).toBe(after);
			expect(await editor.parseConverged()).toBe(true);
			expect(await probe(page, 'importSlot')).toBe(null);
		});

	test('G5-2 two pictures land as a child each, in order, one undo step', async ({ page }) => {
		const editor = await open(page);
		const depth = await editor.bridge.getUndoDepth();
		await importHeld(page, 1, ['n.png', 'm.png'], [N, M]);
		await releaseImport(page);
		expect(await settled(page)).toEqual({ landed: ['n.png', 'm.png'], declined: [], failed: [] });
		expect(await editor.bridge.getSource()).toBe(box('T', A, N, M, B));
		expect(await editor.bridge.getUndoDepth()).toBe(depth + 1);
		await editor.focusBlockAtPath([2], 0);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => editor.bridge.getSource()).toBe(DOC);
	});

	test('G5-11 the box deleted while it waits: nothing lands, and the error says so', async ({
		page
	}) => {
		const editor = await open(page);
		await importHeld(page, 1);
		await hostWrite(page, byteOf(DOC, ':::strip'), byteOf(DOC, 'after'), '');
		expect(await probe(page, 'importSlot')).toBe(null);
		await releaseImport(page);
		expect(await settled(page)).toEqual({ landed: [], declined: [], failed: ['n.png'] });
		expect(await editor.bridge.getSource()).toBe('before\n\nafter\n');
		expect(await probe(page, 'errors')).toEqual([
			{ message: 'an imported image had nowhere to land; nothing inserted', hooks: false }
		]);
	});

	test('a landing is heard as one edit', async ({ page }) => {
		await open(page);
		await importHeld(page, 1);
		await page.evaluate(() => (window as any).__test.startEditOpCapture());
		await releaseImport(page);
		await settled(page);
		expect(await page.evaluate(() => (window as any).__test.stopEditOpCapture())).toHaveLength(1);
	});

	test('a failed import reaches `error` with the hook’s own error, and lands nothing', async ({
		page
	}) => {
		const editor = await open(page);
		await setResponses(page, [{ reject: true }]);
		await probe(page, 'importImages', [1], 1, [png('n.png')]);
		expect(await settled(page)).toEqual({ landed: [], declined: [], failed: ['n.png'] });
		expect(await probe(page, 'errors')).toEqual([
			{ message: 'harness image import rejected', hooks: true }
		]);
		expect(await editor.bridge.getSource()).toBe(DOC);
	});

	test('a picture the host declines lands nothing and reports nothing', async ({ page }) => {
		const editor = await open(page);
		await setResponses(page, [{ markdown: null }, { markdown: N }]);
		await probe(page, 'importImages', [1], 1, [
			png('a.png'),
			png('n.png'),
			{ name: 'x.pdf', type: 'application/pdf' }
		]);
		expect(await settled(page)).toEqual({
			landed: ['n.png'],
			declined: ['a.png', 'x.pdf'],
			failed: []
		});
		expect(await probe(page, 'errors')).toEqual([]);
		expect(await editor.bridge.getSource()).toBe(box('T', A, N, B));
	});

	test('with no import hook, nothing is handed over and nothing lands', async ({ page }) => {
		const editor = await open(page, false);
		expect(await probe(page, 'canImportImages')).toBe(false);
		await probe(page, 'importImages', [1], 1, [png('n.png')]);
		expect(await probe(page, 'importSlot')).toBe(null);
		expect(await settled(page)).toEqual({ landed: [], declined: ['n.png'], failed: [] });
		expect(await getCalls(page)).toEqual([]);
		expect(await editor.bridge.getSource()).toBe(DOC);
	});
});

/** Where the caret and focus stand: the selection's anchor, and the focused element's class. */
const standing = (editor: PluginsPage) =>
	editor.page.evaluate(() => ({
		anchor: (window as any).__test.getSelection()?.anchor ?? null,
		focus: (document.activeElement as HTMLElement | null)?.className ?? null
	}));

async function caretInAfter(editor: PluginsPage) {
	await editor.focusBlockAtPath([2], 0);
	await editor.page.keyboard.press(edgeKey('lineEnd'));
}

/** The strip's own `+` pressed and `n.png` picked, its import held. */
async function pressPlus(page: Page) {
	await setResponses(page, [{ markdown: N, hold: true }]);
	const chooser = page.waitForEvent('filechooser');
	await page.locator('.strip-add').click();
	await (
		await chooser
	).setFiles({ name: 'n.png', mimeType: 'image/png', buffer: Buffer.from('x') });
	await expect.poll(() => getCalls(page).then((calls) => calls.length)).toBe(1);
}

test.describe('an add at a named place moves no caret and no focus', () => {
	test('C-1 the caret in the text after the box stays there', async ({ page }) => {
		const editor = await open(page);
		await caretInAfter(editor);
		const was = await standing(editor);
		await importHeld(page, 2);
		await releaseImport(page);
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', A, B, N));
		expect(await standing(editor)).toEqual(was);
	});

	test('C-2 the strip’s own `+` pressed: focus and the caret stay put', async ({ page }) => {
		const editor = await open(page);
		await caretInAfter(editor);
		const typing = await standing(editor);
		await pressPlus(page);
		const was = await standing(editor);
		expect(was.focus, 'the press takes focus out of the text').not.toBe(typing.focus);
		await releaseImport(page);
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', A, B, N));
		expect(await standing(editor)).toEqual(was);
	});

	test('C-3 a host button pressed: focus stays put', async ({ page }) => {
		const editor = await open(page);
		await caretInAfter(editor);
		await page.evaluate(() => {
			const button = document.createElement('button');
			button.className = 'host-add';
			button.textContent = 'Add';
			button.addEventListener('click', () =>
				(window as any).__test.imagePaste.importImages([1], 2, [
					{ name: 'n.png', type: 'image/png' }
				])
			);
			document.body.prepend(button);
		});
		await setResponses(page, [{ markdown: N, hold: true }]);
		const typing = await standing(editor);
		await page.locator('.host-add').click();
		await expect.poll(() => getCalls(page).then((calls) => calls.length)).toBe(1);
		const was = await standing(editor);
		expect(was.focus, 'the press takes focus out of the text').not.toBe(typing.focus);
		await releaseImport(page);
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', A, B, N));
		expect(await standing(editor)).toEqual(was);
	});

	test('C-4 a click back in the text while it waits keeps the caret there', async ({ page }) => {
		const editor = await open(page);
		await pressPlus(page);
		await caretInAfter(editor);
		const was = await standing(editor);
		await releaseImport(page);
		await expect.poll(() => editor.bridge.getSource()).toBe(box('T', A, B, N));
		expect(await standing(editor)).toEqual(was);
	});

	test('C-5 a letter typed while it waits keeps the caret after it', async ({ page }) => {
		const editor = await open(page);
		await caretInAfter(editor);
		await importHeld(page, 2);
		await page.keyboard.type('Z');
		const was = await standing(editor);
		await releaseImport(page);
		await expect
			.poll(() => editor.bridge.getSource())
			.toBe(box('T', A, B, N).replace('after', 'afterZ'));
		expect(await standing(editor)).toEqual(was);
	});
});
