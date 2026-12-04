import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { pointAtRaw } from '../../text-runs';
import { edgeKey, extendKey } from '../../platform-keys';

// Shift+Enter cuts where Enter would: a soft line break right after the caret becomes the hard
// one, and a closer that ends at the caret stays on its line
// (`requirements/text-editing/hard-break-seam.md`).

interface Row {
	name: string;
	source: string;
	modes: ('source' | 'live')[];
	/** Where the caret goes: the line's end, or that many ArrowLefts from it. */
	back: number;
	broken: string;
}

const BR = '\\\n';
const ROWS: Row[] = [
	{
		name: 'at a line end before a soft break',
		source: 'one\ntwo\n',
		modes: ['source', 'live'],
		back: 0,
		broken: `one${BR}xtwo\n`
	},
	{
		name: 'at an emphasis’s close',
		source: '*oneo*\ntwo\n',
		modes: ['live'],
		back: 0,
		broken: `*oneo*${BR}xtwo\n`
	},
	{
		name: 'at a link’s close',
		source: '[oneo](u)\ntwo\n',
		modes: ['live'],
		back: 0,
		broken: `[oneo](u)${BR}xtwo\n`
	},
	{
		name: 'at the end of a line ending in two spaces',
		source: 'one  \ntwo\n',
		modes: ['source', 'live'],
		back: 0,
		broken: `one  \nx${BR}two\n`
	},
	{
		name: 'inside an emphasis',
		source: '*oneo*\ntwo\n',
		modes: ['live'],
		back: 2,
		broken: `*on${BR}xeo*\ntwo\n`
	}
];

for (const row of ROWS)
	for (const mode of row.modes)
		test(`Shift+Enter ${row.name} cuts where Enter would, ${mode}`, async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto();
			await editor.setPresentationMode(mode);
			await editor.loadContent(row.source);
			const inText = await pointAtRaw(page, [0], 2);
			await page.mouse.click(inText.x, inText.y);
			await page.keyboard.press(edgeKey('lineEnd'));
			for (let i = 0; i < row.back; i++) await page.keyboard.press('ArrowLeft');
			await page.keyboard.press('Shift+Enter');
			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(row.broken);
		});

/* ---- A break whose line leaves its block ---- */

// Every route that ends a block at the line after a backslash break drops the backslash, so the
// bytes match the same gestures after a soft line break.

interface Shape {
	name: string;
	/** The document with `{B}` where the line break goes. */
	source: string;
	/** The text block holding `cd`, and `d`'s offset in it. */
	path: number[];
	at: number;
}

const PARAGRAPH: Shape = { name: 'a paragraph', source: 'ab{B}cd\n', path: [0], at: 5 };
const SHAPES: Shape[] = [
	PARAGRAPH,
	{ name: 'a list item', source: '- ab{B}  cd\n', path: [0, 0, 0], at: 5 },
	{ name: 'a quote', source: '> ab{B}> cd\n', path: [0, 0], at: 5 },
	{ name: 'a setext heading', source: 'ab{B}cd\n===\n', path: [0], at: 5 },
	{ name: 'a paragraph below another', source: 'x\n\nab{B}cd\n', path: [1], at: 5 }
];

const mod = (key: string) => `ControlOrMeta+${key}`;
type Run = (editor: EditorPage) => Promise<void>;
const keys =
	(...pressed: string[]): Run =>
	async (editor) => {
		for (const key of pressed) await editor.page.keyboard.press(key);
	};
const typed =
	(text: string): Run =>
	(editor) =>
		editor.page.keyboard.type(text);

const GESTURES: { name: string; run: Run; everyShape?: true }[] = [
	{ name: 'Enter', run: keys('Enter'), everyShape: true },
	{ name: 'Enter then Backspace', run: keys('Enter', 'Backspace'), everyShape: true },
	{ name: 'a typed heading opener', run: typed('# '), everyShape: true },
	{ name: 'a typed list opener', run: typed('- ') },
	{ name: 'a typed quote opener', run: typed('> ') },
	{ name: 'a heading level', run: keys(mod('2')) },
	{
		name: 'a pasted heading',
		run: async (editor) => {
			await editor.seedClipboard('# y');
			await editor.paste();
		},
		everyShape: true
	},
	{
		name: 'insertMarkdown',
		run: (editor) => editor.page.evaluate(() => (window as any).__test.insertMarkdown('# y'))
	}
];

/** The bytes after `run` at the start of `cd`, then a typed `x`, in `shape` with `lineBreak`. */
async function bytesAfter(
	editor: EditorPage,
	shape: Shape,
	lineBreak: string,
	ending: string,
	run: Run
): Promise<string> {
	const source = shape.source.replace('{B}', lineBreak).replace(/\n/g, ending);
	await editor.loadContent(source);
	const inText = await pointAtRaw(editor.page, shape.path, shape.at);
	await editor.page.mouse.click(inText.x, inText.y);
	await editor.page.keyboard.press(edgeKey('lineStart'));
	await run(editor);
	await editor.page.keyboard.type('x');
	await editor.bridge.waitForSourceContains('x');
	return (await editor.bridge.getSource()).replace(/\r\n/g, '\n');
}

for (const gesture of GESTURES)
	for (const shape of gesture.everyShape ? SHAPES : [PARAGRAPH])
		for (const mode of ['source', 'live'] as const)
			for (const ending of gesture.everyShape && shape === PARAGRAPH ? ['\n', '\r\n'] : ['\n'])
				test(`${gesture.name} on the line after a hard break in ${shape.name} drops the break, ${mode}${ending === '\n' ? '' : ', CRLF'}`, async ({
					page
				}) => {
					const editor = new EditorPage(page);
					await editor.goto();
					await editor.setPresentationMode(mode);
					const soft = await bytesAfter(editor, shape, '\n', ending, gesture.run);
					const hard = await bytesAfter(editor, shape, BR, ending, gesture.run);
					expect(hard).toBe(soft);
				});

test('Enter, Shift+Enter, Enter at a paragraph’s start leaves what Enter twice does', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto();
	const after = async (...pressed: string[]) => {
		await editor.loadContent('awdo\n');
		const inText = await pointAtRaw(page, [0], 2);
		await page.mouse.click(inText.x, inText.y);
		await keys(edgeKey('lineStart'), ...pressed)(editor);
		await editor.page.keyboard.type('x');
		await editor.bridge.waitForSourceContains('xawdo');
		return editor.bridge.getSource();
	};
	expect(await after('Enter', 'Shift+Enter', 'Enter')).toBe(await after('Enter', 'Enter'));
});

const CONTROLS: { name: string; source: string; at: number; run: Run; broken: string }[] = [
	{
		name: 'a backslash ending the block keeps it through Enter',
		source: `ab${BR}`,
		at: 2,
		run: keys(edgeKey('lineEnd'), 'Enter'),
		broken: `ab${BR}\nx\n`
	},
	{
		name: 'an even run of backslashes is no break, and stays',
		source: `ab\\\\\ncd\n`,
		at: 6,
		run: keys(edgeKey('lineStart'), 'Enter'),
		broken: `ab\\\\\n\nxcd\n`
	},
	{
		name: 'Shift+Enter on the line adds a second break',
		source: `ab${BR}cd\n`,
		at: 5,
		run: keys(edgeKey('lineStart'), 'Shift+Enter'),
		broken: `ab${BR}${BR}xcd\n`
	},
	{
		name: 'removing the line’s text takes the break with it',
		source: `ab${BR}cd\n`,
		at: 5,
		run: keys(edgeKey('lineStart'), extendKey('lineEnd'), 'Backspace'),
		broken: `ab${BR}x\n`
	}
];

for (const row of CONTROLS)
	for (const mode of ['source', 'live'] as const)
		test(`${row.name}, ${mode}`, async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto();
			await editor.setPresentationMode(mode);
			await editor.loadContent(row.source);
			const inText = await pointAtRaw(page, [0], row.at);
			await page.mouse.click(inText.x, inText.y);
			await row.run(editor);
			await page.keyboard.type('x');
			await editor.bridge.waitForSourceEquals(row.broken);
		});

const pasted = GESTURES.find((gesture) => gesture.name === 'a pasted heading')!;
const UNDONE: { name: string; run: Run; dropped: string }[] = [
	{ name: 'Enter', run: keys('Enter'), dropped: 'ab\n\ncd\n' },
	{ name: 'a paste', run: pasted.run, dropped: 'ab\n\n# ycd\n' }
];

for (const row of UNDONE)
	test(`undo puts back the break ${row.name} dropped, and redo drops it again`, async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto();
		const source = `ab${BR}cd\n`;
		await editor.loadContent(source);
		const inText = await pointAtRaw(page, [0], 5);
		await page.mouse.click(inText.x, inText.y);
		await page.keyboard.press(edgeKey('lineStart'));
		await row.run(editor);
		await editor.bridge.waitForSourceEquals(row.dropped);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(source);
		await editor.redo();
		await editor.bridge.waitForSourceEquals(row.dropped);
	});
