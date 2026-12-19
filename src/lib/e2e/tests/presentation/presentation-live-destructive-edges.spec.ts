import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import type { Page } from '@playwright/test';
import {
	clickBlockSettled,
	clickWordSettled,
	enterPresentationMode,
	focusOffset,
	stepTo
} from './helpers';
import { edgeKey, WORD_MODIFIER } from '../../platform-keys';

// What a destructive key takes in live mode, where no delimiter is painted: the content character
// beside it, the pair that character emptied, or an atomic run whole. The source is the reference,
// because a hidden byte and a deleted byte look identical on screen.
// Requirements: e2e/requirements/presentation/presentation-live-destructive-edges.md.

const DOC = [
	'Some **bold** text',
	'',
	'**b** tail',
	'',
	'a \\* b',
	'',
	'first line\\',
	'second line',
	'',
	'**a *b* c**',
	'',
	'**a** **b**',
	'',
	'merge target',
	'',
	'\\*c\\*',
	'',
	'Some **big brave** text'
].join('\n');

const BOLD = 0;
const TINY_BOLD = 1;
const ESCAPE = 2;
const UNSOUND = 4;
const TWO_BOLDS = 5;
const MERGE_TARGET = 6;
const LEADING_ESCAPE = 7;
const TWO_WORD_BOLD = 8;

const enterMode = (page: Page, mode: 'live' | 'source') => enterPresentationMode(page, mode, DOC);

test.describe('live mode: a destructive key at a hidden run takes what the reader sees', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = await enterMode(page, 'live');
	});

	test('Backspace after a bold word’s last character deletes the character', async ({ page }) => {
		await clickWordSettled(ep, page, 'bold');
		await stepTo(ep, page, 'ArrowRight', 11);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('Some **bol** text');

		const block = ep.getBlock(BOLD);
		await expect(block).toHaveText('Some bol text', { useInnerText: true });
		await expect(block.locator('strong')).toHaveText('bol', { useInnerText: true });
	});

	// A chorded delete reports its range on the event at a still-collapsed caret, bypassing the
	// caret-edge handler; the browser alone leaves `Some **big ** text`, where both halves paint.
	test('a word delete inside a construct keeps the bold on the word it left', async ({ page }) => {
		await clickWordSettled(ep, page, 'brave');
		await stepTo(ep, page, 'ArrowRight', 16);

		await page.keyboard.press(`${WORD_MODIFIER}+Backspace`);
		await ep.bridge.waitForSourceContains('Some **big**  text');

		const block = ep.getBlock(TWO_WORD_BOLD);
		await expect(block).toHaveText('Some big text', { useInnerText: true });
		await expect(block.locator('strong')).toHaveText('big', { useInnerText: true });
	});

	// The browser deletes from where the byte is, so the first content character is destructive one
	// key early: left to the browser this key gives `Some **old text`.
	test('Backspace on the first content character keeps the construct', async ({ page }) => {
		await clickWordSettled(ep, page, 'bold');
		await stepTo(ep, page, 'ArrowLeft', 8);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('Some **old** text');
		await expect(ep.getBlock(BOLD).locator('strong')).toHaveText('old', { useInnerText: true });
	});

	// The pair the cut empties stays on screen, so the next letter types back into it.
	test('emptying a bold construct leaves its delimiters showing, in one undo entry', async ({
		page
	}) => {
		await clickBlockSettled(ep, TINY_BOLD);
		await page.keyboard.press(edgeKey('lineEnd'));
		await stepTo(ep, page, 'ArrowLeft', 3);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('\n**** tail');
		await expect(ep.getBlock(TINY_BOLD)).toHaveText('**** tail', { useInnerText: true });

		await ep.undo();
		await ep.bridge.waitForSourceContains('**b** tail');
	});

	// `\*` is one character on screen and two bytes that mean nothing apart.
	test('Backspace beside an escape takes both of its bytes', async ({ page }) => {
		await clickBlockSettled(ep, ESCAPE);
		await page.keyboard.press(edgeKey('lineEnd'));
		await stepTo(ep, page, 'ArrowLeft', 4);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('a  b');
		await ep.bridge.waitForSourceNotContains('a \\');
	});

	// The first reachable offset is visual column 0, so Backspace there merges the block, and the
	// escape's first visible glyph must survive it.
	test('Backspace at the first reachable offset inside a leading escape merges the blocks', async ({
		page
	}) => {
		await clickBlockSettled(ep, LEADING_ESCAPE);
		await page.keyboard.press(edgeKey('lineStart'));
		await ep.waitForRenderFlush();
		expect(await focusOffset(ep)).toBe(1);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('merge target\\*c\\*');
		await expect(ep.getBlock(MERGE_TARGET)).toHaveText('merge target*c*', {
			useInnerText: true
		});
	});

	// A hard break's marker run and its line ending are one thing on screen: the line ends.
	test('Backspace at a hard-broken line’s start takes the break whole', async ({ page }) => {
		await clickWordSettled(ep, page, 'second');
		await page.keyboard.press(edgeKey('lineStart'));
		await ep.waitForRenderFlush();

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('first linesecond line');
		await ep.bridge.waitForSourceNotContains('line\\');
	});
});

// The editor takes whichever reading of the key parses back: between two bold words it joins them;
// before a nested construct no reading parses, and the browser's delete would break both.
test.describe('live mode: the widened cut, and the press with no reading at all', () => {
	test('deleting the space between two bold words joins them', async ({ page }) => {
		const ep = await enterMode(page, 'live');
		await clickBlockSettled(ep, TWO_BOLDS);
		await page.keyboard.press(edgeKey('lineStart'));
		await ep.waitForRenderFlush();
		await stepTo(ep, page, 'ArrowRight', 3);

		await page.keyboard.press('Delete');
		await ep.bridge.waitForSourceContains('**ab**');
		await ep.bridge.waitForSourceNotContains('****');

		const block = ep.getBlock(TWO_BOLDS);
		await expect(block).toHaveText('ab', { useInnerText: true });
		await expect(block.locator('strong')).toHaveText('ab', { useInnerText: true });
	});

	test('Backspace that could only surface delimiters leaves the bytes alone', async ({ page }) => {
		const ep = await enterMode(page, 'live');
		await clickBlockSettled(ep, UNSOUND);
		await page.keyboard.press(edgeKey('lineStart'));
		await ep.waitForRenderFlush();
		await stepTo(ep, page, 'ArrowRight', 3);
		const before = await ep.bridge.getSource();

		await ep.pressDeclined('Backspace');

		expect(await ep.bridge.getSource()).toBe(before);
		await expect(ep.getBlock(UNSOUND)).toHaveText('a b c', { useInnerText: true });
	});
});

// Source paints every delimiter, so the byte the caret is against is the byte the user aimed at.
test.describe('source mode: the same gesture stays byte-literal', () => {
	test('Backspace inside a bold pair deletes the delimiter it is against', async ({ page }) => {
		const ep = await enterMode(page, 'source');
		await clickBlockSettled(ep, TINY_BOLD);
		await page.keyboard.press(edgeKey('lineEnd'));
		await stepTo(ep, page, 'ArrowLeft', 5);

		await page.keyboard.press('Backspace');
		await ep.bridge.waitForSourceContains('**b* tail');
	});
});
