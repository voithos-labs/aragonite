import { test, expect } from '../../fixtures';
import type { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { edgeKey, extendKey } from '../../platform-keys';
import { multiClick } from '../../multi-click';
import { textRunRect } from '../../text-runs';

/**
 * A URL pasted over text selected in one block's inline text links that text, wherever inline text
 * lives, in live and source mode; where the link card would refuse the range, the paste is the
 * plain paste it always was (`requirements/clipboard/url-paste-makes-link.md`).
 */

const URL = 'https://x.test/a';

interface Host {
	name: string;
	source: string;
	path: number[];
	after: string;
}

/** Each host selects `world`, the last five characters of its line, by keyboard. */
const HOSTS: Host[] = [
	{ name: 'a paragraph', source: 'hello world\n', path: [0], after: `hello [world](${URL})\n` },
	{ name: 'a heading', source: '# hello world\n', path: [0], after: `# hello [world](${URL})\n` },
	{
		name: 'a list item',
		source: '- hello world\n',
		path: [0, 0, 0],
		after: `- hello [world](${URL})\n`
	},
	{ name: 'a quote', source: '> hello world\n', path: [0, 0], after: `> hello [world](${URL})\n` },
	{
		name: 'a table cell',
		source: '| a | b |\n| - | - |\n| hello world | x |\n',
		path: [0, 1, 0],
		after: `| a | b |\n| - | - |\n| hello [world](${URL}) | x |\n`
	},
	{
		name: 'a callout body',
		source: ':::note\nhello world\n:::\n',
		path: [0, 1],
		after: `:::note\nhello [world](${URL})\n:::\n`
	},
	{
		name: 'a CRLF paragraph',
		source: 'hello world\r\n',
		path: [0],
		after: `hello [world](${URL})\r\n`
	}
];

const escaped = (source: string) => JSON.stringify(source);

async function expectSource(editor: EditorPage, source: string): Promise<void> {
	await expect.poll(async () => escaped(await editor.bridge.getSource())).toBe(escaped(source));
}

/** Selects the last `length` characters of the line raw offset `start` of the block at `path` is on,
 *  by keyboard. */
async function selectLineEnd(
	editor: EditorPage,
	path: number[],
	length: number,
	start = 0
): Promise<void> {
	await editor.focusBlockAtPath(path, start);
	await editor.page.keyboard.press(edgeKey('lineEnd'));
	for (let i = 0; i < length; i++) await editor.page.keyboard.press('Shift+ArrowLeft');
}

for (const mode of ['live', 'source'] as const) {
	test.describe(`a URL pasted over selected text, ${mode} mode`, () => {
		let editor: EditorPage;

		test.beforeEach(async ({ page }) => {
			const plugins = new PluginsPage(page);
			await plugins.gotoPlugins();
			editor = plugins;
			await editor.setPresentationMode(mode);
		});

		for (const host of HOSTS) {
			test(`links the text in ${host.name}; the next letter follows it; one undo`, async ({
				page
			}) => {
				await editor.loadContent(host.source);
				await editor.seedClipboard(URL);
				await selectLineEnd(editor, host.path, 5);
				await editor.paste();
				await expectSource(editor, host.after);
				await page.keyboard.type('Q');
				await expectSource(editor, host.after.replace(`(${URL})`, `(${URL})Q`));
				await editor.undo();
				await editor.undo();
				await expectSource(editor, host.source);
			});
		}

		for (const [clicks, after] of [
			[2, `hello [world](${URL})\n\nnext\n`],
			[3, `[hello world](${URL})\n\nnext\n`]
		] as const) {
			test(`links what ${clicks} clicks select`, async ({ page }) => {
				await editor.loadContent('hello world\n\nnext\n');
				await editor.seedClipboard(URL);
				const word = await textRunRect(page, 'world', { path: [0] });
				const at = { x: word.left + word.width / 2, y: word.top + word.height / 2 };
				await multiClick(page, at, clicks);
				await editor.paste();
				await expectSource(editor, after);
			});
		}

		// A Windows double-click selects the word and the space after it; Playwright's doesn't, so
		// the keys select the space.
		test('a selected trailing space stays outside the link, the next letter after it', async ({
			page
		}) => {
			await editor.loadContent('hello world now\n');
			await editor.seedClipboard(URL);
			await editor.focusBlockAtPath([0], 6);
			for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight');
			await editor.paste();
			await expectSource(editor, `hello [world](${URL}) now\n`);
			await page.keyboard.type('Q');
			await expectSource(editor, `hello [world](${URL}) Qnow\n`);
		});

		test('a selection of spaces alone pastes as before', async ({ page }) => {
			await editor.loadContent('hello world now\n');
			await editor.seedClipboard(URL);
			await editor.focusBlockAtPath([0], 5);
			await page.keyboard.press('Shift+ArrowRight');
			await editor.paste();
			await expectSource(editor, `hello${URL}world now\n`);
		});

		test('holds a soft line break inside the link, as the link card writes it', async () => {
			await editor.loadContent('ab\ncd\n');
			await editor.seedClipboard(URL);
			await editor.focusBlockAtPath([0], 1);
			for (let i = 0; i < 3; i++) await editor.page.keyboard.press('Shift+ArrowRight');
			await editor.paste();
			await expectSource(editor, `a[b\nc](${URL})d\n`);
		});

		test('keeps an escape in the selected text as written', async () => {
			await editor.loadContent('a\\*b c\n');
			await editor.seedClipboard(URL);
			await editor.focusBlockAtPath([0], 0);
			await editor.page.keyboard.press(extendKey('lineEnd'));
			await editor.paste();
			await expectSource(editor, `[a\\*b c](${URL})\n`);
		});

		test('takes the URL off a trailing line break', async () => {
			await editor.loadContent('hello world\n');
			await editor.seedClipboard(`${URL}\n`);
			await selectLineEnd(editor, [0], 5);
			await editor.paste();
			await expectSource(editor, `hello [world](${URL})\n`);
		});

		test("links over the editor's own copy of a URL", async ({ page }) => {
			await editor.loadContent(`hello world\n\n${URL}\n`);
			await selectLineEnd(editor, [1], URL.length);
			await page.keyboard.press('ControlOrMeta+c');
			await editor.waitForClipboardContains(URL);
			await selectLineEnd(editor, [0], 5);
			await editor.paste();
			await expectSource(editor, `hello [world](${URL})\n\n${URL}\n`);
		});

		test('Paste as plain text writes the URL as text', async ({ page }) => {
			await editor.loadContent('hello world\n');
			await editor.seedClipboard(URL);
			await selectLineEnd(editor, [0], 5);
			const box = await page.evaluate(() => {
				const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
				return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
			});
			await page.mouse.click(box.x, box.y, { button: 'right' });
			await page.getByRole('menuitem', { name: 'Paste as plain text' }).click();
			await expectSource(editor, `hello ${URL}\n`);
		});

		// `after` is the plain paste's bytes, as `next` and 0.11.5 write them.
		const DECLINES: {
			name: string;
			source: string;
			path: number[];
			length: number;
			clip: string;
			after: string;
			/** WebKit's bytes, where its selection differs from the other engines'. */
			webkitAfter?: string;
			start?: number;
		}[] = [
			{
				name: 'formatted text',
				source: 'a **bold** c\n',
				path: [0],
				length: 6,
				clip: URL,
				// Six characters from the line's end reach into the bold's text only where its
				// markers show. In live mode WebKit's selection takes the hidden markers too.
				after: mode === 'live' ? `a **${URL}**\n` : `a **bo${URL}\n`,
				webkitAfter: mode === 'live' ? `a ${URL}\n` : `a **bo${URL}\n`
			},
			{
				name: 'a code body',
				source: '```\nhello world\n```\n',
				path: [0],
				length: 5,
				clip: URL,
				after: `\`\`\`\nhello ${URL}\n\`\`\`\n`,
				start: 4
			},
			{
				name: 'a callout title',
				source: ':::note Title\nbody\n:::\n',
				path: [0, 0],
				length: 5,
				clip: URL,
				after: `:::note ${URL}\nbody\n:::\n`
			},
			{
				name: 'more than a URL',
				source: 'hello world\n',
				path: [0],
				length: 5,
				clip: `see ${URL}`,
				after: `hello see ${URL}\n`
			},
			{
				name: 'a blocked scheme',
				source: 'hello world\n',
				path: [0],
				length: 5,
				clip: 'javascript:x',
				after: 'hello javascript:x\n'
			},
			{
				name: 'an empty selection',
				source: 'hello world\n',
				path: [0],
				length: 0,
				clip: URL,
				after: `hello world${URL}\n`
			}
		];
		for (const row of DECLINES) {
			test(`pastes as before over ${row.name}`, async ({ browserName }) => {
				await editor.loadContent(row.source);
				await editor.seedClipboard(row.clip);
				await selectLineEnd(editor, row.path, row.length, row.start);
				await editor.paste();
				const webkit = browserName === 'webkit' && row.webkitAfter;
				await expectSource(editor, webkit || row.after);
			});
		}

		// The bytes `next` and 0.11.5 write: the trimmed URL is the link's decision alone.
		test('over formatted text, a URL with a line break pastes its bytes as before', async () => {
			await editor.loadContent('a **bold** c\n');
			await editor.seedClipboard(`${URL}\n`);
			await editor.focusBlockAtPath([0], 0);
			await editor.page.keyboard.press(extendKey('lineEnd'));
			await editor.paste();
			await expectSource(editor, `${URL}\n\n`);
		});

		test('pastes as before across blocks', async ({ page }) => {
			await editor.loadContent('hello\n\nworld\n');
			await editor.seedClipboard(URL);
			await editor.focusBlockAtPath([0], 3);
			await page.keyboard.press('Shift+ArrowDown');
			await page.keyboard.press('Shift+ArrowDown');
			await editor.paste();
			await expect.poll(() => editor.bridge.getSource()).toContain(URL);
			expect(await editor.bridge.getSource()).not.toContain('](');
		});
	});
}
