import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';

// Undo and redo in an editor a peer writes to (`/test/collab`): only the person's own writes go.

type Side = 'a' | 'b';
type Change = { from: number; to: number; insert: string };

const editor = (page: Page, side: Side) => page.getByTestId(`editor-${side}`);
const text = (page: Page, side: Side) =>
	page.evaluate((s) => (window as any).__test.text(s) as string, side);
const peer = (page: Page, side: Side, changes: Change[]) =>
	page.evaluate(([s, c]) => (window as any).__test.peer(s, c), [side, changes] as const);
const loadBoth = (page: Page, source: string) =>
	page.evaluate((s) => (window as any).__test.source(s), source);
/** The host's own call, as a toolbar button makes it. */
const run = (page: Page, side: Side, command: string) =>
	page.evaluate(([s, c]) => (window as any).__test.editor(s).run(c), [side, command] as const);

async function caretAtEnd(page: Page, side: Side, paragraph: string): Promise<void> {
	await clickInPlace(editor(page, side).getByText(paragraph));
	await page.keyboard.press(edgeKey('lineEnd'));
}

/** Both editors hold the same text, and it is `expected`. */
async function inStep(page: Page, expected: string): Promise<void> {
	await expect.poll(() => text(page, 'b')).toBe(expected);
	expect(await text(page, 'a')).toBe(expected);
}

const BASE = '# Notes\n\nAlpha paragraph\n\nBeta paragraph\n';
const BETA_END = BASE.length - 1;

test.describe('an undo beside a peer', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/collab');
	});

	test("takes back the person's letters and leaves the peer's", async ({ page }) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.type('bb');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphbb'));
		await peer(page, 'b', [{ from: BETA_END + 2, to: BETA_END + 2, insert: 'a' }]);
		await peer(page, 'b', [{ from: BETA_END + 3, to: BETA_END + 3, insert: 'a' }]);
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphbbaa'));
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphaa'));
	});

	test("a redo puts the person's letters back around the peer's", async ({ page }) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.type('bb');
		await peer(page, 'b', [{ from: BETA_END + 2, to: BETA_END + 2, insert: 'aa' }]);
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphaa'));
		await peer(page, 'b', [{ from: 2, to: 2, insert: 'c' }]);
		await page.keyboard.press('ControlOrMeta+y');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphbbaa').replace('# ', '# c'));
	});

	test("the host's undo and redo take back only the person's write too", async ({ page }) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.type('bb');
		await peer(page, 'b', [{ from: 0, to: 0, insert: 'P' }]);
		await run(page, 'b', 'history.undo');
		await inStep(page, 'P' + BASE);
		await run(page, 'b', 'history.redo');
		await inStep(page, 'P' + BASE.replace('Beta paragraph', 'Beta paragraphbb'));
	});

	test("a table cell's undo leaves a peer's write in another cell", async ({ page }) => {
		const table = '| one | two |\n| --- | --- |\n| x | y |\n';
		await loadBoth(page, table);
		await clickInPlace(editor(page, 'b').getByText('x', { exact: true }));
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.type('zz');
		await inStep(page, table.replace('| x |', '| xzz |'));
		const y = table.indexOf('y |') + 3;
		await peer(page, 'b', [{ from: y, to: y, insert: 'Q' }]);
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, table.replace('| y |', '| yQ |'));
	});

	test('a burst a peer wrote into goes in one press and comes back in one, caret and all', async ({
		page
	}) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.type('abc');
		await peer(page, 'b', [{ from: BETA_END + 1, to: BETA_END + 1, insert: 'P' }]);
		await page.keyboard.type('de');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphaPbcde'));
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphP'));
		await page.keyboard.press('ControlOrMeta+y');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphaPbcde'));
		await page.keyboard.type('Y');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphaPbcdeY'));
	});

	test("the caret an undo puts back stands after a peer's text written where the step began", async ({
		page
	}) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.type('abc');
		await peer(page, 'b', [{ from: BETA_END + 1, to: BETA_END + 1, insert: 'P' }]);
		await page.keyboard.press('ControlOrMeta+z');
		await page.keyboard.type('X');
		await inStep(page, BASE.replace('Beta paragraph', 'Beta paragraphPX'));
	});

	test("an Enter in a numbered list undoes around a peer's edit of an item below", async ({
		page
	}) => {
		const list = '1. one\n2. two\n3. three\n';
		await loadBoth(page, list);
		await caretAtEnd(page, 'b', 'one');
		await page.keyboard.press('Enter');
		const split = '1. one\n2. \n3. two\n4. three\n';
		await inStep(page, split);
		const end = split.indexOf('three') + 5;
		await peer(page, 'b', [{ from: end, to: end, insert: 'Z' }]);
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, '1. one\n2. two\n3. threeZ\n');
	});
});
