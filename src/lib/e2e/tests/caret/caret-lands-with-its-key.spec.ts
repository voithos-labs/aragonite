import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { attachIme } from '../../simulation/ime';
import { skipUnlessSupported, type EngineCapability } from '../../browser-engine';

// Requirements: `requirements/caret/caret-lands-with-its-key.md`. Whatever the key, the editor
// writes the caret in the key's own task and frame, in whichever Svelte mode the app was built in.

interface CaretWrite {
	call: string;
	/** Tasks and frames since the gesture's first event. */
	task: number;
	frame: number;
}

interface Row {
	name: string;
	source: string;
	arrive: (editor: EditorPage, page: Page) => Promise<void>;
	gesture: (page: Page) => Promise<void>;
	/** Runs once the caret writes are read, for a gesture whose event ends later. */
	finish?: (page: Page) => Promise<void>;
	expected: string;
	/** What the row's gesture needs from the driver; the row skips where it is missing. */
	needs?: EngineCapability;
}

const SELECTION_WRITES = [
	'addRange',
	'collapse',
	'collapseToEnd',
	'collapseToStart',
	'extend',
	'modify',
	'removeAllRanges',
	'selectAllChildren',
	'setBaseAndExtent',
	'setPosition'
];

/** Counts tasks (a message channel posting to itself) and frames, and records every Selection
 *  write while armed, counted from the gesture's first event. */
async function watchCaretWrites(page: Page): Promise<void> {
	await page.evaluate((methods) => {
		let task = 0;
		let frame = 0;
		const first = { task: 0, frame: 0, seen: false };
		const writes: CaretWrite[] = [];
		let armed = false;
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			task++;
			channel.port2.postMessage(0);
		};
		channel.port2.postMessage(0);
		const onFrame = () => {
			frame++;
			requestAnimationFrame(onFrame);
		};
		requestAnimationFrame(onFrame);
		for (const type of ['keydown', 'compositionstart'])
			document.addEventListener(
				type,
				() => {
					if (!armed || first.seen) return;
					Object.assign(first, { task, frame, seen: true });
				},
				true
			);
		const proto = Selection.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
		for (const call of methods) {
			const original = proto[call];
			proto[call] = function (this: Selection, ...args: unknown[]) {
				if (armed) writes.push({ call, task: task - first.task, frame: frame - first.frame });
				return original.apply(this, args);
			};
		}
		(window as unknown as { __caretWrites: object }).__caretWrites = {
			arm() {
				writes.length = 0;
				first.seen = false;
				armed = true;
			},
			// A write a later task or frame makes has landed once three frames have passed.
			read: () =>
				new Promise<CaretWrite[]>((resolve) => {
					const check = () => {
						if (first.seen && frame - first.frame >= 3) {
							armed = false;
							resolve([...writes]);
						} else requestAnimationFrame(check);
					};
					check();
				})
		};
	}, SELECTION_WRITES);
}

async function caretWritesOf(page: Page, gesture: () => Promise<void>): Promise<CaretWrite[]> {
	await page.evaluate(() => (window as any).__caretWrites.arm());
	await gesture();
	return page.evaluate(() => (window as any).__caretWrites.read());
}

async function selectToDocumentEnd(editor: EditorPage, page: Page): Promise<void> {
	await editor.focusBlockEnd(0);
	await page.keyboard.down('Shift');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.up('Shift');
}

const ROWS: Row[] = [
	{
		name: 'a letter',
		source: 'hello world\n',
		arrive: (editor) => editor.focusBlockEnd(0),
		gesture: (page) => page.keyboard.press('x'),
		expected: 'hello worldx\n'
	},
	{
		name: 'Enter in a paragraph',
		source: 'hello world\n',
		arrive: (editor) => editor.focusBlock(0, 5),
		gesture: (page) => page.keyboard.press('Enter'),
		expected: 'hello\n\n world\n'
	},
	{
		name: 'Backspace joining two paragraphs',
		source: 'hello\n\nworld\n',
		arrive: (editor) => editor.focusBlockStart(1),
		gesture: (page) => page.keyboard.press('Backspace'),
		expected: 'helloworld\n'
	},
	{
		name: 'a letter over a range across blocks',
		source: 'alpha beta\n\ngamma delta\n',
		arrive: selectToDocumentEnd,
		gesture: (page) => page.keyboard.press('z'),
		expected: 'alpha betaz\n'
	},
	{
		name: 'a composition over a range across blocks',
		source: 'alpha beta\n\ngamma delta\n',
		// Only CDP fires a composition's events in one task: the other engines' IME fires them by
		// hand across tasks and writes the selection itself.
		needs: 'cdp',
		arrive: selectToDocumentEnd,
		// `compose` fails when the composed text never shows.
		gesture: async (page) => (await attachIme(page)).compose('か'),
		finish: async (page) => (await attachIme(page)).commit('か'),
		expected: 'alpha betaか\n'
	}
];

test.describe('a key writes its caret in its own task and frame', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	for (const row of ROWS) {
		test(row.name, async ({ page }) => {
			if (row.needs) skipUnlessSupported(page, row.needs);
			await editor.loadContent(row.source);
			await row.arrive(editor, page);
			await watchCaretWrites(page);
			const writes = await caretWritesOf(page, () => row.gesture(page));
			await row.finish?.(page);
			expect(writes.length, 'the gesture writes the caret').toBeGreaterThan(0);
			expect(writes.filter((w) => w.task > 0 || w.frame > 0)).toEqual([]);
			expect(await editor.bridge.getSource()).toBe(row.expected);
		});
	}
});
