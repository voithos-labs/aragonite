import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import type { KeybindingOverride } from '../../../schema/keybinding-overrides';
import type { Page } from '@playwright/test';

// A format no key sent (a script's `execCommand`) runs the command its chord binds, as the key
// does; any other script command over a selection writes nothing and keeps the selection.
// Requirements: e2e/requirements/selection/keyless-format.md.

const DOC = 'hello world\n\nsecond line\n';

const selected = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '');

const script = (page: Page, command: string, value?: string) =>
	page.evaluate(([c, v]) => void document.execCommand(c!, false, v), [command, value]);

/** Elements a browser command leaves behind, which the block's own render never draws. */
const browserElements = (page: Page) =>
	page.evaluate(() =>
		[
			...document.querySelectorAll(
				'.editor [contenteditable] :is(b, i, u, strike, font, ul, a[href="http://x.y"], [style*="color"])'
			)
		].map((n) => n.outerHTML.slice(0, 80))
	);

for (const mode of ['source', 'live'] as const) {
	test.describe(`a format input no key sent: ${mode}`, () => {
		let editor: EditorPage;

		test.beforeEach(async ({ page }) => {
			editor = new EditorPage(page);
			await editor.goto(`?presentationMode=${mode}`);
		});

		const setKeybindings = (overrides: KeybindingOverride[]) =>
			editor.page.evaluate((ov) => (window as any).__test.setKeybindings(ov), overrides);

		/** Loads `source` and selects `hello` by key, from the first block's start. */
		async function selectHello(source = DOC): Promise<void> {
			await editor.loadContent(source);
			await editor.focusBlock(0, 0);
			for (let i = 0; i < 'hello'.length; i++) await editor.page.keyboard.press('Shift+ArrowRight');
			expect(await selected(editor.page)).toBe('hello');
		}

		/** The bytes a gesture leaves over `select`, each from a fresh load. */
		async function bytesAfter(select: () => Promise<void>, gesture: () => Promise<unknown>) {
			await select();
			await gesture();
			await editor.waitForRenderFlush();
			return editor.bridge.getSource();
		}

		for (const [command, chord] of [
			['bold', 'ControlOrMeta+b'],
			['italic', 'ControlOrMeta+i']
		] as const) {
			test(`a script's ${command} over a word writes what its chord writes`, async ({ page }) => {
				const keyed = await bytesAfter(selectHello, () => page.keyboard.press(chord));
				const keyedSelection = await selected(page);
				const scripted = await bytesAfter(selectHello, () => script(page, command));
				expect(keyed).not.toBe(DOC);
				expect(scripted).toBe(keyed);
				expect(await selected(page)).toBe(keyedSelection);
				expect(await browserElements(page)).toEqual([]);
			});
		}

		test("a script's bold over a range across blocks writes what Mod+B writes", async ({
			page,
			browserName
		}) => {
			test.skip(browserName !== 'webkit', 'only WebKit sends a script’s format across blocks');
			const selectAll = async () => {
				await editor.loadContent(DOC);
				await editor.focusBlock(0, 3);
				await page.keyboard.press('ControlOrMeta+a');
				await page.keyboard.press('ControlOrMeta+a');
				await editor.waitForCrossBlock(true);
			};
			const keyed = await bytesAfter(selectAll, () => page.keyboard.press('ControlOrMeta+b'));
			const scripted = await bytesAfter(selectAll, () => script(page, 'bold'));
			expect(keyed).not.toBe(DOC);
			expect(scripted).toBe(keyed);
		});

		for (const command of ['underline', 'strikeThrough']) {
			test(`a script's ${command}, which no chord binds, writes nothing`, async ({ page }) => {
				await selectHello();
				await script(page, command);
				await editor.waitForRenderFlush();
				expect(await editor.bridge.getSource()).toBe(DOC);
				expect(await selected(page)).toBe('hello');
				expect(await browserElements(page)).toEqual([]);
			});
		}

		test("a host's rebinding of Mod+B is what a script's bold runs", async ({ page }) => {
			await setKeybindings([{ chord: 'Mod+B', command: 'format.toggleCode' }]);
			await selectHello();
			await script(page, 'bold');
			await editor.bridge.waitForSourceContains('`hello` world');
		});

		for (const [name, press] of [
			["a script's bold", (page: Page) => script(page, 'bold')],
			['Ctrl+B itself', (page: Page) => page.keyboard.press('ControlOrMeta+b')]
		] as const) {
			test(`with Mod+B unbound, ${name} writes nothing and keeps the selection`, async ({
				page
			}) => {
				await setKeybindings([{ chord: 'Mod+B', command: null }]);
				await selectHello();
				await press(page);
				await editor.waitForRenderFlush();
				expect(await editor.bridge.getSource()).toBe(DOC);
				expect(await selected(page)).toBe('hello');
			});
		}

		test("one undo takes back a script's bold, and the next the typing before it", async ({
			page
		}) => {
			await editor.loadContent(DOC);
			await editor.focusBlockEnd(1);
			await page.keyboard.type('x');
			await editor.bridge.waitForSourceContains('second linex');
			await editor.focusBlock(0, 0);
			for (let i = 0; i < 'hello'.length; i++) await page.keyboard.press('Shift+ArrowRight');
			await script(page, 'bold');
			await editor.bridge.waitForSourceContains('**hello**');
			await editor.undo();
			await editor.bridge.waitForSourceEquals('hello world\n\nsecond linex\n', 3000);
			await editor.undo();
			await editor.bridge.waitForSourceEquals(DOC, 3000);
		});

		for (const [command, value] of [
			['foreColor', '#ff0000'],
			['insertUnorderedList', undefined],
			['createLink', 'http://x.y'],
			['removeFormat', undefined]
		] as const) {
			test(`a script's ${command} writes nothing and keeps the selection`, async ({ page }) => {
				await selectHello();
				await script(page, command, value);
				await editor.waitForRenderFlush();
				expect(await editor.bridge.getSource()).toBe(DOC);
				expect(await selected(page)).toBe('hello');
				expect(await browserElements(page)).toEqual([]);
			});
		}

		test("Ctrl+U, then a script's bold, bolds the word", async ({ page }) => {
			await selectHello();
			await page.keyboard.press('ControlOrMeta+u');
			await editor.waitForRenderFlush();
			await script(page, 'bold');
			await editor.bridge.waitForSourceContains('**hello** world');
		});
	});
}

interface Place {
	name: string;
	source: string;
	/** Draws the selection by key from a caret the focus helper places. */
	select: (editor: EditorPage) => Promise<void>;
	word: string;
	/** The callout's title row is a plugin's block, on the plugins harness. */
	plugins?: true;
}

const shiftSteps = async (editor: EditorPage, key: string, count: number) => {
	for (let i = 0; i < count; i++) await editor.page.keyboard.press(key);
};

const PLACES: Place[] = [
	{
		name: 'a table cell',
		source: '| hello | b |\n| --- | --- |\n| c | d |\n',
		select: async (editor) => {
			await editor.focusBlock(0, 0);
			await shiftSteps(editor, 'Shift+ArrowRight', 5);
		},
		word: 'hello'
	},
	{
		name: 'a paragraph in a quote',
		source: '> hello world\n',
		select: async (editor) => {
			await editor.focusBlockAtPath([0, 0], 0);
			await shiftSteps(editor, 'Shift+ArrowRight', 5);
		},
		word: 'hello'
	},
	{
		name: 'a code block',
		source: '```\nhello world\n```\n',
		select: async (editor) => {
			await editor.focusBlock(0, '```\n'.length);
			await shiftSteps(editor, 'Shift+ArrowRight', 5);
		},
		word: 'hello'
	},
	{
		name: "a callout's title row",
		source: ':::tip hello world\nbody\n:::\n',
		select: async (editor) => {
			await editor.focusBlock(0, ':::tip hello world'.length);
			await shiftSteps(editor, 'Shift+ArrowLeft', 5);
		},
		word: 'world',
		plugins: true
	}
];

// Every block shares one surface, and each reads a script's format the way its own Ctrl+B goes.
for (const mode of ['source', 'live'] as const) {
	for (const place of PLACES) {
		test(`a script's bold in ${place.name} writes what Ctrl+B writes: ${mode}`, async ({
			page
		}) => {
			const editor = place.plugins ? new PluginsPage(page) : new EditorPage(page);
			if (editor instanceof PluginsPage) {
				await editor.gotoPlugins();
				await editor.setPresentationMode(mode);
			} else await editor.goto(`?presentationMode=${mode}`);
			const after = async (gesture: () => Promise<unknown>) => {
				await editor.loadContent(place.source);
				await place.select(editor);
				expect(await selected(page)).toBe(place.word);
				await gesture();
				await editor.waitForRenderFlush();
				return { bytes: await editor.bridge.getSource(), selection: await selected(page) };
			};
			const keyed = await after(() => page.keyboard.press('ControlOrMeta+b'));
			expect(await after(() => script(page, 'bold'))).toEqual(keyed);
			expect(await browserElements(page)).toEqual([]);
		});
	}
}
