import { test, expect } from '../../fixtures';
import { PluginsPage, capturedErrors } from './helpers';
import { edgeKey, extendKey } from '../../platform-keys';
import { skipUnlessSupported } from '../../browser-engine';
import { multiClick } from '../../multi-click';
import { pointAtRaw } from '../../text-runs';
import { keylessEdit } from '../../insert-text';
import type { Page } from '@playwright/test';

// The pins harness's `@@ ` and `%% ` types bind keys that run over a selection in both ways a block
// type's command can: on each selected block, or after the removal where typed text lands
// (requirements/plugins/placed-chord-over-range.md).

const SEED = '@@ one\n\nbeta\n\n@@ two\n\ngamma\n';

const undoDepth = (page: Page): Promise<number> =>
	page.evaluate(() => (window as any).__test.undoDepth() as number);

test.describe("a block type's key over a selection", () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins('pins');
	});

	test.afterEach(async () => {
		expect(await capturedErrors(editor.page)).toEqual([]);
	});

	/** The block `from` names: a block type's by its label and index, else a paragraph's text. */
	const blockAt = (from: string) => {
		const [label, nth] = from.split('#');
		return nth === undefined
			? editor.page.getByText(from, { exact: true })
			: editor.page.getByRole('textbox', { name: label }).nth(Number(nth));
	};

	const DOWN = 'Shift+ArrowDown';
	const UP = 'Shift+ArrowUp';

	/** Shift+click in the middle of the block `at` names, a step for `selectFrom`. */
	const shiftClick = (at: string) => () => blockAt(at).click({ modifiers: ['Shift'] });

	/** Clicks the block `from` names, where the key will land, puts the caret two characters before
	 *  its line's end, then extends with `steps`. Shift+ArrowDown lands on a block's first character. */
	async function selectFrom(from: string, steps: (string | (() => Promise<void>))[]) {
		const { page } = editor;
		await blockAt(from).click();
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		for (const step of steps) await (typeof step === 'string' ? page.keyboard.press(step) : step());
		return editor.bridge.getSelection();
	}

	/** The bytes a letter typed over the same selection leaves, the letter taken out and `mark`
	 *  added to the end of the line it landed on: where one run after the removal writes. */
	async function typedTwin(
		source: string,
		select: () => Promise<unknown>,
		mark: string
	): Promise<string> {
		await editor.loadContent(source);
		await select();
		await editor.page.keyboard.type('Q');
		await expect.poll(() => editor.bridge.getSource()).toContain('Q');
		const lines = (await editor.bridge.getSource()).split('\n');
		const at = lines.findIndex((line) => line.includes('Q'));
		lines[at] = lines[at].replace('Q', '') + mark;
		await editor.loadContent(source);
		return lines.join('\n');
	}

	// Each made from a paragraph, so the key lands outside every pin.
	const POSITIONS: [string, string, Parameters<typeof selectFrom>[1], number[]][] = [
		["starting in the type's block", 'beta', [UP, UP], [0]],
		["ending in the type's block", 'beta', [shiftClick('Pin#1')], [2]],
		["covering the type's block", 'gamma', [UP, UP, UP], [1]]
	];

	for (const [name, from, down, focus] of POSITIONS) {
		test(`Mod+Shift+K ${name} marks each pin it covers, keeps the selection, one undo`, async ({
			page
		}) => {
			const selection = await selectFrom(from, down);
			expect(selection!.focus.path).toEqual(focus);
			const before = await editor.bridge.getSource();
			await page.keyboard.press('ControlOrMeta+Shift+K');
			await expect.poll(() => editor.bridge.getSource()).not.toBe(before);
			const after = await editor.bridge.getSource();

			expect(after.split('!')).toHaveLength(2);
			expect(await editor.bridge.getSelection()).toEqual(selection);
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => editor.bridge.getSource()).toBe(SEED);
		});
	}

	test('Mod+Shift+K over the whole document marks both pins, one undo', async ({ page }) => {
		await page.getByText('beta', { exact: true }).click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('ControlOrMeta+Shift+K');
		await expect
			.poll(() => editor.bridge.getSource())
			.toBe('@@ one!\n\nbeta\n\n@@ two!\n\ngamma\n');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => editor.bridge.getSource()).toBe(SEED);
	});

	for (const [key, mark] of [
		['ControlOrMeta+Shift+Enter', '#'],
		['Enter', '=']
	] as const) {
		test(`${key} from inside a pin into the paragraph removes, then runs once in the pin`, async ({
			page
		}) => {
			const select = () => selectFrom('Pin#0', [DOWN, DOWN, extendKey('lineEnd')]);
			const twin = await typedTwin(SEED, select, mark);
			await select();

			await page.keyboard.press(key);

			await expect.poll(() => editor.bridge.getSource()).toBe(twin);
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => editor.bridge.getSource()).toBe(SEED);
		});
	}

	test('Mod+Shift+Enter over a selection inside a pin removes it as typing would, then runs', async ({
		page
	}) => {
		const select = async () => {
			await blockAt('Pin#0').click();
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('Shift+ArrowLeft');
			await page.keyboard.press('Shift+ArrowLeft');
		};
		const twin = await typedTwin(SEED, select, '#');
		await select();

		await page.keyboard.press('ControlOrMeta+Shift+Enter');

		await expect.poll(() => editor.bridge.getSource()).toBe(twin);
	});

	test('Enter over whole blocks under a pin opens a line where they stood and runs nothing', async ({
		page
	}) => {
		await editor.loadContent('@@ one\n\n---\n\n***\n');
		await editor.bridge.setSelection({
			anchor: { path: [1], wholeBlock: true },
			focus: { path: [2], wholeBlock: true }
		} as never);
		await page.keyboard.press('Enter');
		await expect.poll(() => editor.bridge.getSource()).toBe('@@ one\n\n\n');
	});

	test('a refused Enter from inside a pin into the paragraph breaks as with no binding', async ({
		page
	}) => {
		const after = async (marker: string, label: string) => {
			await editor.loadContent(`${marker} one\n\nbeta\n`);
			await selectFrom(`${label}#0`, [DOWN, DOWN, extendKey('lineEnd')]);
			await page.keyboard.press('Enter');
			await expect.poll(() => editor.bridge.getSource()).not.toContain('beta');
			return (await editor.bridge.getSource()).replace(marker, '');
		};
		const bare = await after('~~', 'Plain');
		expect(bare).toContain('\n\n');
		expect(await after('&&', 'Shut')).toBe(bare);
	});

	// A refused key at a caret or over a mouse range in one block does what it does unbound: the
	// shut pin's bytes and caret after the key match the plain pin's, its marker aside.
	const PLACES: [string, (label: string) => Promise<void>][] = [
		[
			'at a caret',
			async (label) => {
				await blockAt(`${label}#0`).click();
				await editor.page.keyboard.press(edgeKey('lineEnd'));
				await editor.page.keyboard.press('ArrowLeft');
				await editor.page.keyboard.press('ArrowLeft');
			}
		],
		// `pha b` in `XX alpha beta`, the marker and its space counted.
		['over a mouse range in the block', () => editor.dragFromTo([0], 5, [0], 10)]
	];
	// Tab is not among them: an install refuses a block type binding it, the page's focus key. A
	// pin's Mod+B writes no bytes, so its rows hold the caret and the selection only.
	for (const [key, writes] of [
		['Enter', true],
		['Shift+Enter', true],
		['ControlOrMeta+b', false]
	] as const)
		for (const [where, place] of PLACES)
			test(`a refused ${key} ${where} does what it does in a plain pin`, async ({ page }) => {
				const after = async (marker: string, label: string) => {
					await editor.loadContent(`${marker} alpha beta\n`);
					await place(label);
					const before = await editor.bridge.getSelection();
					await page.keyboard.press(key);
					await editor.waitForRenderFlush();
					return {
						before,
						bytes: (await editor.bridge.getSource()).replace(marker, ''),
						selection: await editor.bridge.getSelection()
					};
				};
				const bare = await after('~~', 'Plain');
				expect(bare.bytes !== ' alpha beta\n').toBe(writes);
				expect(await after('&&', 'Shut')).toEqual(bare);
			});

	test("a note's Enter from inside it into the paragraph marks the note and removes nothing", async ({
		page
	}) => {
		const source = '%% one\n\nbeta\n';
		await editor.loadContent(source);
		const selection = await selectFrom('Note#0', [DOWN, DOWN, extendKey('lineEnd')]);
		await page.keyboard.press('Enter');
		await expect.poll(() => editor.bridge.getSource()).toBe('%% one!\n\nbeta\n');
		expect(await editor.bridge.getSelection()).toEqual(selection);
	});

	// A line break with no key stands for its key, so the bytes, the selection and the undo depth
	// it leaves are the key's.
	for (const [key, edit] of [
		['Enter', 'insertParagraph'],
		['Shift+Enter', 'insertLineBreak']
	] as const)
		test(`${edit} with no key from inside a note into the paragraph does what ${key} does`, async ({
			page
		}) => {
			const after = async (send: () => Promise<void>) => {
				await editor.loadContent('%% one\n\nbeta\n');
				await selectFrom('Note#0', [DOWN, DOWN, extendKey('lineEnd')]);
				const depth = await undoDepth(page);
				await send();
				await expect.poll(() => editor.bridge.getSource()).not.toBe('%% one\n\nbeta\n');
				return {
					source: await editor.bridge.getSource(),
					selection: await editor.bridge.getSelection(),
					steps: (await undoDepth(page)) - depth
				};
			};
			const byKey = await after(() => page.keyboard.press(key));
			expect(byKey.source).toMatch(/^%% one[!?]\n\nbeta\n$/);
			expect(await after(() => keylessEdit(page, edit))).toEqual(byKey);
		});

	test("Enter from a paragraph into a note splits at the paragraph and leaves the note's Enter", async ({
		page
	}) => {
		const source = 'beta\n\n%% two\n';
		await editor.loadContent(source);
		expect((await selectFrom('beta', [shiftClick('Note#0')]))!.focus.path).toEqual([1]);
		await page.keyboard.press('Enter');
		await expect.poll(() => editor.bridge.getSource()).not.toBe(source);
		expect(await editor.bridge.getSource()).not.toContain('!');
	});
});

test.describe("a block type's key over a finger's word", () => {
	test.use({ hasTouch: true });

	// A double tap holds the word as the editor's own range inside the note, where the note's
	// per-block Enter runs on the block as over a mouse's word, removing nothing.
	test("a note's Enter over a finger's word marks the note as over a mouse's", async ({ page }) => {
		skipUnlessSupported(page, 'touch');
		skipUnlessSupported(page, 'doubleTap');
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('pins');
		const after = async (select: 'finger' | 'mouse') => {
			await editor.loadContent('%% one two\n');
			const point = await pointAtRaw(page, [0], 8);
			if (select === 'mouse') await multiClick(page, point, 2);
			else {
				await page.touchscreen.tap(point.x, point.y);
				await page.touchscreen.tap(point.x, point.y);
				await expect.poll(() => editor.bridge.ownsRange()).toBe(true);
			}
			await page.keyboard.press('Enter');
			await expect.poll(() => editor.bridge.getSource()).not.toBe('%% one two\n');
			return editor.bridge.getSource();
		};
		expect(await after('mouse')).toBe('%% one two!\n');
		expect(await after('finger')).toBe('%% one two!\n');
		expect(await capturedErrors(page)).toEqual([]);
	});

	// Inside one block the range leaves the key to the note's own keymap, and so a break with no key.
	test("insertParagraph with no key over a finger's word marks the note as Enter does", async ({
		page
	}) => {
		skipUnlessSupported(page, 'touch');
		skipUnlessSupported(page, 'doubleTap');
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('pins');
		await editor.loadContent('%% one two\n');
		const point = await pointAtRaw(page, [0], 8);
		await page.touchscreen.tap(point.x, point.y);
		await page.touchscreen.tap(point.x, point.y);
		await expect.poll(() => editor.bridge.ownsRange()).toBe(true);
		await keylessEdit(page, 'insertParagraph');
		await expect.poll(() => editor.bridge.getSource()).toBe('%% one two!\n');
		expect(await capturedErrors(page)).toEqual([]);
	});
});
