import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';

// Two people side by side, each shown to the other by a plugin over `view.pin`
// (requirements/collab/presence.md).

type Side = 'a' | 'b';
interface Box {
	left: number;
	top: number;
	height: number;
}

const editorAt = (page: Page, side: Side) => page.getByTestId(`editor-${side}`);

const text = (page: Page, side: Side) =>
	page.evaluate((side) => (window as any).__test.text(side) as string, side);

/** The other person's caret as `side` shows it. */
const shownCaret = (page: Page, side: Side): Promise<Box | null> =>
	editorAt(page, side)
		.locator('.presence-caret')
		.evaluate((el: HTMLElement) => {
			if (el.style.visibility === 'hidden') return null;
			const { left, top, height } = el.getBoundingClientRect();
			// The line is drawn centered on its place, a pixel to its left.
			return { left: left + 1, top, height };
		});

/** Where `side` would draw a caret at the byte `past` the start of `word`. */
const placeOf = (page: Page, side: Side, word: string, past = 0): Promise<Box | null> =>
	page.evaluate(
		({ side, word, past }) => {
			const editor = (window as any).__test.editor(side);
			const box = editor.view.caretBoxAt(editor.doc.text.indexOf(word) + past);
			return box && { left: box.left, top: box.top, height: box.height };
		},
		{ side, word, past }
	);

const apart = (a: Box | null, b: Box | null) =>
	a && b
		? Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.height - b.height))
		: Infinity;

const caretStandsAt = (page: Page, side: Side, word: string, past = 0) =>
	expect
		.poll(async () => apart(await shownCaret(page, side), await placeOf(page, side, word, past)))
		.toBeLessThan(0.6);

/** Clicks into `side` just before `word`, plus `past` letters walked with the arrows. */
async function clickAt(page: Page, side: Side, word: string, past = 0): Promise<void> {
	const box = (await placeOf(page, side, word))!;
	await page.mouse.click(box.left + 1, box.top + box.height / 2);
	const head = () =>
		page.evaluate((side) => (window as any).__test.editor(side).selection?.head ?? null, side);
	await expect.poll(head).toBe((await text(page, side)).indexOf(word));
	for (let i = 0; i < past; i++) await page.keyboard.press('ArrowRight');
}

/** The bytes `side` tints for the other person, as the text under each mark, and its color. */
const tints = (page: Page, side: Side) =>
	editorAt(page, side)
		.locator('.decoration-overlay.presence-selection')
		.evaluateAll((marks) =>
			marks.map((mark) => {
				const { left, right, top, height } = mark.getBoundingClientRect();
				return {
					left,
					right,
					top,
					height,
					person: (mark as HTMLElement).style.getPropertyValue('--person'),
					user: mark.getAttribute('data-user')
				};
			})
		);

const nameShown = (page: Page, side: Side) =>
	editorAt(page, side)
		.locator('.presence-name')
		.evaluate((el) => Number(getComputedStyle(el).opacity));

test.beforeEach(async ({ page }) => {
	await gotoReady(page, '/test/collab?people=on');
});

test('the page opens with both people in it, named for a moment, one with words selected', async ({
	page
}) => {
	await expect.poll(() => nameShown(page, 'a')).toBe(1);
	await caretStandsAt(page, 'a', 'something to share', 18);
	await caretStandsAt(page, 'b', 'sun.', 4);
	expect((await tints(page, 'a')).map(({ user }) => user)).toEqual(['theo']);
	await expect.poll(() => nameShown(page, 'b')).toBe(0);
});

test('a person’s caret stands after what they type, in the other editor alone', async ({
	page
}) => {
	await clickAt(page, 'b', 'share');
	await page.keyboard.type('really ');
	await expect.poll(() => text(page, 'a')).toContain('to really share');
	await caretStandsAt(page, 'a', 'share');
	await expect(editorAt(page, 'b').locator('.presence-caret')).toHaveCount(1);
	await caretStandsAt(page, 'b', 'sun.', 4);
});

test('a selection is tinted a line at a time in its person’s color', async ({ page }) => {
	const from = (await placeOf(page, 'b', 'ridge, with'))!;
	const to = (await placeOf(page, 'b', 'stream', 6))!;
	await page.mouse.move(from.left + 1, from.top + 10);
	await page.mouse.down();
	await page.mouse.move(to.left, to.top + 10, { steps: 8 });
	await page.mouse.up();
	await expect.poll(async () => (await tints(page, 'a')).length).toBe(2);
	const [first, second] = await tints(page, 'a');
	expect([first.user, first.person, second.user]).toEqual(['theo', 'var(--person-theo)', 'theo']);
	const start = (await placeOf(page, 'a', 'ridge, with'))!;
	const lineEnd = (await placeOf(page, 'a', 'on the left', 11))!;
	expect(Math.abs(first.left - start.left)).toBeLessThan(1.5);
	expect(Math.abs(first.right - lineEnd.left)).toBeLessThan(1.5);
	await caretStandsAt(page, 'a', 'stream', 6);
	expect(await tints(page, 'b')).toEqual([]);
});

test('typing over a selection leaves the caret after the new letter and no tint', async ({
	page
}) => {
	await clickAt(page, 'b', 'Lunch');
	for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
	await expect.poll(async () => (await tints(page, 'a')).length).toBe(1);
	await page.keyboard.type('T');
	await expect.poll(() => text(page, 'a')).toContain('- T, and');
	await expect.poll(async () => (await tints(page, 'a')).length).toBe(0);
	await caretStandsAt(page, 'a', 'T, and', 1);
});

test('text typed at the end of a selection stays outside it', async ({ page }) => {
	await clickAt(page, 'b', 'Lunch');
	for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
	// All five letters, not the first press's one.
	await caretStandsAt(page, 'a', 'Lunch', 5);
	const width = async () => {
		const [mark] = await tints(page, 'a');
		return mark && Math.round(mark.right - mark.left);
	};
	const before = await width();
	await clickAt(page, 'a', 'Lunch', 5);
	await page.keyboard.type('es');
	await expect.poll(() => text(page, 'b')).toContain('- Lunches, and');
	await caretStandsAt(page, 'a', 'Lunches', 5);
	await expect.poll(width).toBe(before);
});

test('text typed at a resting caret goes before it, and it stays there', async ({ page }) => {
	await clickAt(page, 'b', 'at the top', 10);
	await caretStandsAt(page, 'a', 'at the top', 10);
	await clickAt(page, 'a', 'at the top', 10);
	await page.keyboard.type(' or so');
	await expect.poll(() => text(page, 'b')).toContain('at the top or so');
	await caretStandsAt(page, 'a', 'at the top or so', 16);
});

test('a click and an arrow go through the caret line as if it weren’t there', async ({ page }) => {
	await clickAt(page, 'b', 'beech');
	await caretStandsAt(page, 'a', 'beech');
	const at = (await text(page, 'a')).indexOf('beech');
	const head = () => page.evaluate(() => (window as any).__test.editor('a').selection?.head);
	// The middle of the line itself, two px wide.
	const line = (await shownCaret(page, 'a'))!;
	await page.mouse.click(line.left, line.top + line.height / 2);
	await expect.poll(head).toBe(at);
	const heads: number[] = [];
	for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowRight']) {
		await page.keyboard.press(key);
		heads.push(await head());
	}
	expect(heads).toEqual([at - 1, at, at + 1]);
});

test('an undo leaves both carets on their text', async ({ page }) => {
	await clickAt(page, 'b', 'beech');
	await clickAt(page, 'a', 'through');
	await page.keyboard.type('and ');
	await expect.poll(() => text(page, 'b')).toContain('Up and through');
	await caretStandsAt(page, 'a', 'beech');
	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => text(page, 'b')).toContain('Up through');
	await caretStandsAt(page, 'a', 'beech');
	await caretStandsAt(page, 'b', 'through');
});

test('a name shows while its person writes and while the pointer is near', async ({ page }) => {
	await clickAt(page, 'b', 'beech');
	await expect.poll(() => nameShown(page, 'a')).toBe(0);
	await page.keyboard.type('old ');
	await expect.poll(() => nameShown(page, 'a')).toBe(1);
	await expect(editorAt(page, 'a').locator('.presence-name')).toHaveText('Theo');
	await expect.poll(() => nameShown(page, 'a')).toBe(0);
	const caret = (await shownCaret(page, 'a'))!;
	await page.mouse.move(caret.left + 4, caret.top + 8);
	await expect.poll(() => nameShown(page, 'a')).toBe(1);
	await page.mouse.move(caret.left + 60, caret.top + 8);
	await expect.poll(() => nameShown(page, 'a')).toBe(0);
});

test('a name at the right edge turns inward and widens nothing', async ({ page }) => {
	// At the end of the line's last word, where the name has the least room.
	await clickAt(page, 'b', 'then sun', 4);
	await page.keyboard.type('i');
	await expect.poll(() => nameShown(page, 'a')).toBe(1);
	const caret = (await shownCaret(page, 'a'))!;
	const edges = await editorAt(page, 'a')
		.locator('.presence-name')
		.evaluate((el) => {
			const root = el.closest('.editor')!;
			return {
				name: el.getBoundingClientRect().right,
				width: el.getBoundingClientRect().width,
				editor: root.getBoundingClientRect().right,
				spare: root.scrollWidth - root.clientWidth
			};
		});
	expect(caret.left + edges.width, 'no room on the right').toBeGreaterThan(edges.editor);
	expect(edges.name).toBeLessThan(edges.editor);
	expect(edges.spare).toBe(0);
});

test.describe('a peer writes right at the person’s own caret', () => {
	// [the document with `|` at the caret, what the peer writes there or over it, the caret's byte after]
	const ROWS: Record<string, [string, { insert: string; around?: number }, number]> = {
		'a letter': ['one tw|o\n', { insert: 'X' }, 7],
		'a line break inside a paragraph': ['one tw|o\n', { insert: '\n\n' }, 8],
		'a block above': ['|one two\n', { insert: 'new\n\n' }, 5],
		'an Enter in a numbered list': ['1. an|t\n2. bee\n', { insert: '\n2. ' }, 9],
		'a replacement around it': ['one tw|o three\n', { insert: 'XYZ', around: 2 }, 7],
		// The caret keeps its byte here and the pin's goes on, and both show at the paragraph's end.
		'an Enter at a paragraph’s end': ['one|\n\ntwo\n', { insert: '\n\n' }, 3]
	};
	/** How far a pin at A's caret stands from the caret once the peer's write has landed. */
	async function parted(page: Page, marked: string, write: { insert: string; around?: number }) {
		const at = marked.indexOf('|');
		await page.evaluate(
			async ({ doc, at }) => {
				const { source, editor } = (window as any).__test;
				source(doc);
				await editor('a').select(at);
				const el = document.createElement('div');
				el.dataset.testid = 'own-pin';
				el.style.cssText = 'width: 0; height: var(--editor-pin-height)';
				editor('a').view.pin(el, at);
			},
			{ doc: marked.replace('|', ''), at }
		);
		await page.evaluate(
			({ at, insert, around }) =>
				(window as any).__test.peer('a', [{ from: at - around, to: at + around, insert }]),
			{ at, insert: write.insert, around: write.around ?? 0 }
		);
		await expect.poll(() => text(page, 'b')).toContain(write.insert.trim());
		return () =>
			page.evaluate(() => {
				const caret = (window as any).__test.editor('a').view.caretBox();
				const pin = document.querySelector('[data-testid="own-pin"]')!.getBoundingClientRect();
				return Math.max(Math.abs(caret.left - pin.left), Math.abs(caret.top - pin.top));
			});
	}
	for (const [name, [marked, write, head]] of Object.entries(ROWS)) {
		test(`${name}: a pin there keeps the caret’s own box`, async ({ page }) => {
			const gap = await parted(page, marked, write);
			await expect
				.poll(() => page.evaluate(() => (window as any).__test.editor('a').selection?.head))
				.toBe(head);
			await expect.poll(gap).toBeLessThan(0.6);
		});
	}
});
