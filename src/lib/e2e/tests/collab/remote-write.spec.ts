import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { dispatchPaste } from '../../clipboard-arm';
import { clickInPlace } from '../../click-in-place';

// Two editors kept in step by a host that writes each one's edits into the other with
// `applyChanges` (`/test/collab`), and a third person's writes arriving through the same call.

type Side = 'a' | 'b';
type Change = { from: number; to: number; insert: string };

const editor = (page: Page, side: Side) => page.getByTestId(`editor-${side}`);
const text = (page: Page, side: Side) =>
	page.evaluate((s) => (window as any).__test.text(s) as string, side);
const peer = (page: Page, side: Side, changes: Change[]) =>
	page.evaluate(([s, c]) => (window as any).__test.peer(s, c), [side, changes] as const);
const loadBoth = (page: Page, source: string) =>
	page.evaluate((s) => (window as any).__test.source(s), source);

/** The caret at the end of `paragraph`'s text in `side`. */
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

test.describe('a remote write', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/collab');
	});

	test('typing, Enter and a paste in one editor reach the other', async ({ page }) => {
		await caretAtEnd(page, 'a', 'Alpha paragraph');
		await page.keyboard.type(' one');
		await page.keyboard.press('Enter');
		await page.keyboard.type('two');
		await dispatchPaste(page, { entries: { 'text/plain': ' three' } });
		await inStep(page, '# Notes\n\nAlpha paragraph one\n\ntwo three\n\nBeta paragraph\n');
	});

	test('an undo in one editor reaches the other', async ({ page }) => {
		await caretAtEnd(page, 'a', 'Beta paragraph');
		await page.keyboard.type('!');
		await inStep(page, '# Notes\n\nAlpha paragraph\n\nBeta paragraph!\n');
		await page.keyboard.press('ControlOrMeta+z');
		await inStep(page, BASE);
	});

	test("a whole block written for one letter keeps the other author's caret", async ({ page }) => {
		await caretAtEnd(page, 'b', 'Beta paragraph');
		await page.keyboard.press(edgeKey('lineStart'));
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		const start = BASE.indexOf('Beta');
		await peer(page, 'b', [{ from: start, to: BASE.length, insert: 'XBeta paragraph\n' }]);
		await page.keyboard.type('Q');
		await inStep(page, '# Notes\n\nAlpha paragraph\n\nXBeQta paragraph\n');
	});

	for (const [shape, body, target] of [
		['a table cell', '| a | b |\n| --- | --- |\n| one | two |\n', 'two'],
		['a paragraph inside a list item', '- item one\n\n  nested para\n- item two\n', 'nested para'],
		['a quote inside a list item', '- item\n\n  > quoted line\n- two\n', 'quoted line']
	]) {
		test(`a write before the caret in ${shape} keeps the caret`, async ({ page }) => {
			const source = `# T\n\n${body}`;
			await loadBoth(page, source);
			await inStep(page, source);
			await caretAtEnd(page, 'b', target);
			const at = source.indexOf(target);
			await peer(page, 'b', [{ from: at, to: at, insert: 'X' }]);
			await page.keyboard.type('Q');
			await inStep(page, source.replace(target, `X${target}Q`));
		});
	}

	test('an editor in reading mode takes the writes', async ({ page }) => {
		await page.evaluate(() => (window as any).__test.setMode('b', 'reading'));
		await caretAtEnd(page, 'a', 'Alpha paragraph');
		await page.keyboard.type(' read');
		await inStep(page, '# Notes\n\nAlpha paragraph read\n\nBeta paragraph\n');
	});
});

test.describe('a remote write, a page to itself', () => {
	test('the column a run of Down arrows keeps survives a write in another block', async ({
		page
	}) => {
		await gotoReady(page, '/test/collab');
		const beta = BASE.indexOf('Beta');
		await peer(page, 'a', [{ from: beta, to: beta, insert: 'x\n\n' }]);
		/** Beta's line once the caret went Down from mid-Alpha through the short line and Q was
		 *  typed, with a peer's write in the heading between the two presses where `peerWrites`. */
		async function landing(peerWrites: boolean): Promise<string> {
			await caretAtEnd(page, 'a', 'Alpha paragraph');
			for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
			await page.keyboard.press('ArrowDown');
			if (peerWrites) await peer(page, 'a', [{ from: 7, to: 7, insert: '!' }]);
			await page.keyboard.press('ArrowDown');
			await page.keyboard.type('Q');
			return (await text(page, 'a')).split('\n').find((line) => line.includes('eta'))!;
		}
		const alone = await landing(false);
		expect(alone).not.toBe('QBeta paragraph');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => text(page, 'a')).toContain('\nBeta paragraph\n');
		expect(await landing(true)).toBe(alone);
	});

	test('a write into a block too far down to be drawn lands, and the caret stays', async ({
		page
	}) => {
		await gotoReady(page, '/test/collab?paragraphs=600');
		const target = 'Line 590 paragraph';
		await expect(editor(page, 'b').getByText(target, { exact: true })).toHaveCount(0);
		const before = await text(page, 'b');
		await caretAtEnd(page, 'b', 'Alpha paragraph');
		const at = before.indexOf(target) + 4;
		await peer(page, 'b', [{ from: at, to: at, insert: 'X' }]);
		await page.keyboard.type('Q');
		await inStep(
			page,
			before.replace(target, 'LineX 590 paragraph').replace('Alpha paragraph', 'Alpha paragraphQ')
		);
	});

	test("leaves the view where the reader scrolled, away from their caret's block", async ({
		page
	}) => {
		await gotoReady(page, '/test/collab?paragraphs=200');
		await caretAtEnd(page, 'b', 'Alpha paragraph');
		const scroller = editor(page, 'b').locator('.editor');
		const top = () => scroller.evaluate((el) => el.scrollTop);
		await scroller.evaluate((el) => (el.scrollTop = 900));
		// The heights the scroll brings in correct it once; the row starts from where it settles.
		let settled = -1;
		await expect.poll(async () => settled === (settled = await top())).toBe(true);
		expect(settled).toBeGreaterThan(400);
		const at = (await text(page, 'b')).indexOf('Alpha') + 2;
		await peer(page, 'b', [{ from: at, to: at, insert: 'X' }]);
		await expect.poll(() => text(page, 'b')).toContain('AlXpha paragraph');
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
		expect(await top()).toBe(settled);
	});
});
