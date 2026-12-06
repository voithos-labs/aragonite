import { test, expect } from '../fixtures';
import { EditorPage } from '../editor-page';
import { insertText } from '../insert-text';
import { attachIme } from '../simulation/ime';
import { edgeKey } from '../platform-keys';
import { wholeBlockInput } from '../whole-block-input';
import { TABLE_THEN_FENCE, arriveAtBoundary } from './selection/gap-caret-fixtures';
import { RULE_DOC, focusTheRule, rule } from './text-editing/whole-block-rule';
import { waitForFirstImageLoaded } from './blocks/image/helpers';
import { isChromium } from '../browser-engine';
import { pointAtRaw } from '../text-runs';
import type { EditorSelection } from '../../selection/primitives';
import type { PresentationMode } from '../../presentation-mode';

// Every element a composition can run in, held to one rule each (requirements/ime-hosts.md). Each
// row compares against the same element with the text typed instead: a composition ends the way
// typing does, whichever element hosts it.

interface Host {
	name: string;
	source: string;
	/** Puts the caret where the composition runs, the way a user gets there. */
	arrive(editor: EditorPage): Promise<void>;
}

const HOSTS: Host[] = [
	{
		name: 'a paragraph',
		source: 'hello\n',
		arrive: (editor) => editor.focusBlockEnd(0)
	},
	{
		name: 'a table cell',
		source: '| H |\n| :- |\n| Left |\n',
		async arrive(editor) {
			await editor.page.locator('.table-cell').nth(1).click();
			await editor.page.keyboard.press(edgeKey('lineEnd'));
		}
	},
	{
		name: 'a code block',
		source: '```\ncode\n```\n',
		arrive: (editor) => editor.focusBlock(0, '```\ncode'.length)
	},
	{
		name: 'the gap caret',
		source: TABLE_THEN_FENCE,
		arrive: arriveAtBoundary
	},
	{
		name: 'a block focused whole',
		source: RULE_DOC,
		async arrive(editor) {
			await focusTheRule(editor);
			await expect(wholeBlockInput(rule(editor))).toBeFocused();
		}
	}
];

/** A rule held whole by a mouse drag across it: focus rests on the editor's hidden input. */
const HELD_RULE: Host = {
	name: 'a block held whole',
	source: RULE_DOC,
	async arrive(editor) {
		await editor.holdBlockWhole('.thematic-break-block');
		await expect(editor.page.locator('.editor > [data-whole-block-input]')).toBeFocused();
	}
};

/** The same rule held inside a list item, where Enter after the text opens the next item. */
const HELD_RULE_IN_ITEM: Host = {
	...HELD_RULE,
	name: 'a block held whole in a list item',
	source: '- one\n\n  ---\n- two\n'
};

/** The document after `enter` puts `か` in at the caret, then Enter, then a typed `Q`. */
async function afterEnter(
	editor: EditorPage,
	host: Host,
	enter: (editor: EditorPage) => Promise<void>
): Promise<string> {
	await editor.loadContent(host.source);
	await host.arrive(editor);
	await enter(editor);
	await editor.page.keyboard.press('Enter');
	await editor.typeSlowly('Q');
	await editor.bridge.waitForSourceContains('Q');
	return editor.bridge.getSource();
}

test.describe('a composition the browser drops, then Enter', () => {
	test.use({ expectWarns: ['composition'] });
	// The CDP composition owns a key pressed inside it, so Chromium drops one only after a `<br>`,
	// which `ime-composition.spec.ts` sets up in a paragraph; the hand-fired IME drops at any key.
	test.skip(({ browserName }) => browserName === 'chromium', 'Chromium drops only after a <br>');

	for (const host of [...HOSTS, HELD_RULE, HELD_RULE_IN_ITEM]) {
		test(`${host.name}: the text is saved once and Enter acts as after typing it`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			await editor.goto();
			const typed = await afterEnter(editor, host, (e) => insertText(e.page, 'か'));
			const ime = await attachIme(page);
			const dropped = await afterEnter(editor, host, () => ime.compose('か'));

			expect(dropped).toBe(typed);
			expect(dropped.split('か')).toHaveLength(2);
		});
	}
});

/** The document after `enter` puts `か` in at the caret, then `key`, then a typed `Q`. */
async function afterKey(
	editor: EditorPage,
	host: Host,
	enter: (editor: EditorPage) => Promise<void>,
	key: string | null
): Promise<string> {
	await editor.loadContent(host.source);
	await host.arrive(editor);
	await enter(editor);
	if (key) await editor.page.keyboard.press(key);
	await editor.typeSlowly('Q');
	await editor.bridge.waitForSourceContains('Q');
	await editor.waitForNoSourceMutation();
	return editor.bridge.getSource();
}

// The gap caret and a block focused whole type into a hidden element, whose composed text becomes
// a new paragraph, so the key that ended the composition is spent there or joins the text.
const PARAGRAPH_HOSTS = HOSTS.filter((host) => /gap caret|focused whole/.test(host.name));

test.describe('a composition the browser drops, then another key', () => {
	test.use({ expectWarns: ['composition'] });
	test.skip(({ browserName }) => browserName === 'chromium', 'Chromium drops only after a <br>');

	for (const host of PARAGRAPH_HOSTS) {
		test(`${host.name}: a typed letter joins the composed text`, async ({ page }) => {
			const editor = new EditorPage(page);
			await editor.goto();
			const typed = await afterKey(editor, host, (e) => insertText(e.page, 'か'), 'x');
			const ime = await attachIme(page);
			const dropped = await afterKey(editor, host, () => ime.compose('か'), 'x');

			expect(dropped).toBe(typed);
		});

		test(`${host.name}: Backspace and an arrow only end it, leaving every block`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			await editor.goto();
			const typed = await afterKey(editor, host, (e) => insertText(e.page, 'か'), null);
			for (const key of ['Backspace', 'ArrowUp']) {
				// A fresh driver each time: the dropped one still counts its composition as open.
				const ime = await attachIme(page);
				expect(await afterKey(editor, host, () => ime.compose('か'), key), key).toBe(typed);
			}
		});
	}
});

// ── The key that opens a composition ────────────────────────────────────────

const IMAGE = '![pic|120x80](/test-fixtures/sample.png)';

/** A click past the image's right edge, which leaves the caret beside it with no text after. */
async function besideTheImage(editor: EditorPage): Promise<void> {
	await waitForFirstImageLoaded(editor.page);
	const box = await editor.page.locator('[data-image-widget]').first().boundingBox();
	if (!box) throw new Error('the image has no box');
	await editor.page.mouse.click(box.x + box.width + 30, box.y + box.height / 2);
}

const OPENED: Host[] = [
	{ name: 'a paragraph, beside an image', source: `${IMAGE}\n`, arrive: besideTheImage },
	...HOSTS.filter((host) => host.name !== 'a paragraph'),
	HELD_RULE,
	{
		name: 'a range across blocks',
		source: 'alpha\n\nbeta\n',
		async arrive(editor) {
			await editor.focusBlock(0, 2);
			await editor.selectAll();
			await editor.selectAll();
			await editor.waitForCrossBlock(true);
		}
	}
];

const TABLE = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n# h\n';
const toRow = (anchor: number[], table: number[]): EditorSelection => ({
	anchor: { path: anchor, offset: 0 },
	focus: { path: table, offset: 2, cellCoordinate: true }
});

/** Ranges that end at a leaf's end, where text written over them stands where a typed key's does;
 *  `click` is a text block the caret goes into first. */
const OVER_A_RANGE: {
	name: string;
	source: string;
	click: number[];
	select: EditorSelection;
	/** The document once the text is in, where a ruling pins it. */
	lands?: string;
}[] = [
	{
		name: 'from a rule in a quote to a table row’s end',
		source: `> above\n>\n> ***\n>\n> body\n\n${TABLE}`,
		click: [0, 0],
		select: toRow([0, 1], [1])
	},
	{
		name: 'from the document’s first block to a table row’s end',
		source: `***\n\nbody\n\n${TABLE}`,
		click: [1],
		select: toRow([0], [2])
	},
	{
		name: 'from a rule to a paragraph’s end before a fence, on the line it emptied',
		source: 'first\n\n***\n\npara\n\n```\ncode\n```\n',
		click: [0],
		select: { anchor: { path: [1], offset: 0 }, focus: { path: [2], offset: 4 } },
		lands: 'first\n\nQ\n\n```\ncode\n```\n'
	},
	{
		name: 'from a rule to an item’s end before the next item',
		source: 'first\n\n***\n\nbody\n\n- one\n- two\n',
		click: [0],
		select: { anchor: { path: [1], offset: 0 }, focus: { path: [3, 0, 0], offset: 3 } }
	},
	{
		name: 'from a rule to a heading’s end before a paragraph, in a paragraph of its own',
		source: 'first\n\n***\n\n# head\n\nlast\n',
		click: [0],
		select: { anchor: { path: [1], offset: 0 }, focus: { path: [2], offset: 6 } },
		lands: 'first\n\nQ\n\nlast\n'
	},
	{
		name: 'from a rule right under a quote’s first line to a heading’s end',
		source: '> above\n> ***\n>\n> # head\n\nlast\n',
		click: [1],
		select: { anchor: { path: [0, 1], offset: 0 }, focus: { path: [0, 2], offset: 6 } },
		lands: '> above\n>\n> Q\n\nlast\n'
	},
	{
		name: 'from a rule to a heading’s end before a fence, at the gap held there',
		source: 'first\n\n***\n\n# head\n\n```\nc\n```\n',
		click: [0],
		select: { anchor: { path: [1], offset: 0 }, focus: { path: [2], offset: 6 } },
		lands: 'first\n\nQ\n\n```\nc\n```\n'
	}
];

/** The document once `text` is in over `row`'s range, typed or composed. */
async function overTheRange(
	editor: EditorPage,
	row: (typeof OVER_A_RANGE)[number],
	mode: PresentationMode,
	write: (editor: EditorPage) => Promise<void>
): Promise<string> {
	await editor.setPresentationMode(mode);
	await editor.loadContent(row.source);
	await editor.focusBlockAtPath(row.click, 0);
	await editor.bridge.setSelection(row.select);
	await editor.waitForCrossBlock(true);
	await write(editor);
	await editor.bridge.waitForSourceContains('Q');
	return editor.bridge.getSource();
}

test.describe('a composition over a range ending at a leaf’s end', () => {
	for (const mode of ['source', 'live'] as const)
		for (const row of OVER_A_RANGE) {
			test(`${mode}: ${row.name}: the text lands where a typed key does, one undo step`, async ({
				page
			}) => {
				test.skip(!isChromium(page), 'only Chromium drives a real IME, over CDP');
				const editor = new EditorPage(page);
				await editor.goto();
				const typed = await overTheRange(editor, row, mode, (e) => e.page.keyboard.type('Q'));
				const ime = await attachIme(page);
				const composed = await overTheRange(editor, row, mode, async () => {
					await ime.compose('Q');
					await ime.commit('Q');
				});
				expect(composed).toBe(typed);
				expect(composed.split('Q').length - 1).toBe(1);
				if (row.lands) expect(composed).toBe(row.lands);
				await editor.undo();
				await editor.waitForNoSourceMutation();
				expect(await editor.bridge.getSource()).toBe(row.source);
				expect(await editor.bridge.getSelection()).toEqual(row.select);
			});
		}
});

// Miss-analysis: the composition rows over a range all held text, where the browser's caret sits;
// a block held whole parked focus on the root, which no IME types into, and wrote nothing.
test.describe('a composition over a block held whole', () => {
	/** The document once `write` puts `Q` over the held rule. */
	async function overTheRule(
		editor: EditorPage,
		write: (editor: EditorPage) => Promise<void>
	): Promise<string> {
		await editor.loadContent(HELD_RULE.source);
		await HELD_RULE.arrive(editor);
		await write(editor);
		await editor.bridge.waitForSourceContains('Q');
		return editor.bridge.getSource();
	}

	test('the text replaces the block where a typed key does, one undo step', async ({ page }) => {
		test.skip(!isChromium(page), 'only Chromium drives a real IME, over CDP');
		const editor = new EditorPage(page);
		await editor.goto();
		const typed = await overTheRule(editor, (e) => e.page.keyboard.type('Q'));
		const ime = await attachIme(page);
		const composed = await overTheRule(editor, async () => {
			await ime.compose('Q');
			await ime.commit('Q');
		});
		expect(composed).toBe(typed);
		expect(composed).toBe('Before\n\nQ\n\nAfter\n');
		await editor.undo();
		await editor.waitForNoSourceMutation();
		expect(await editor.bridge.getSource()).toBe(RULE_DOC);
		await editor.waitForCrossBlock(true);
	});
});

/** Ranges whose focus end has no text, so the browser's caret stays in the text they started in. */
const ONTO_A_RULE: { name: string; source: string; hold(editor: EditorPage): Promise<void> }[] = [
	{
		name: 'a mouse drag from a paragraph onto a rule',
		source: 'alpha\n\n---\n\nomega\n',
		async hold(editor) {
			const from = await pointAtRaw(editor.page, [0], 3);
			const rule = await editor.page.locator('.thematic-break-block').boundingBox();
			if (!rule) throw new Error('the rule has no box');
			await editor.page.mouse.move(from.x, from.y);
			await editor.page.mouse.down();
			await editor.page.mouse.move(rule.x + rule.width / 2, rule.y + rule.height / 2, {
				steps: 8
			});
			await editor.page.mouse.up();
			await editor.waitForCrossBlock(true);
		}
	},
	{
		name: 'Ctrl+A twice with a rule last',
		source: 'alpha\n\n---\n',
		async hold(editor) {
			await editor.focusBlock(0, 2);
			await editor.selectAll();
			await editor.selectAll();
			await editor.waitForCrossBlock(true);
		}
	}
];

// Miss-analysis: no row wrote text over a range ending on a rule, so nothing held these bytes when
// the browser's caret moved out of the rule and into the text the range began in.
test.describe('text over a range ending on a block with no text', () => {
	for (const row of ONTO_A_RULE) {
		test(`${row.name}: a key, a letter with no key and a composition leave the same bytes`, async ({
			page
		}) => {
			test.skip(!isChromium(page), 'only Chromium drives a real IME, over CDP');
			const editor = new EditorPage(page);
			await editor.goto();
			const after = async (write: () => Promise<void>): Promise<string> => {
				await editor.loadContent(row.source);
				await row.hold(editor);
				await write();
				await editor.bridge.waitForSourceContains('q');
				return editor.bridge.getSource();
			};
			const typed = await after(() => page.keyboard.type('q'));
			expect(await after(() => insertText(page, 'q'))).toBe(typed);
			const ime = await attachIme(page);
			const composed = await after(async () => {
				await ime.compose('q');
				await ime.commit('q');
			});
			expect(composed).toBe(typed);
			expect(typed).toBe(row.source.startsWith('alpha\n\n---\n\n') ? 'alpq\n\nomega\n' : 'q\n');
		});
	}
});

// Chromium and WebKit send the key that opens or feeds an IME with code 229 and no composition
// flag, named `Process` on Windows and the letter on macOS.
for (const key of ['q', 'Process']) {
	test.describe(`the key that opens a composition (${key})`, () => {
		for (const host of OPENED) {
			test(`${host.name}: no key handler takes it`, async ({ page }) => {
				const editor = new EditorPage(page);
				await editor.goto();
				await editor.loadContent(host.source);
				await host.arrive(editor);
				const ime = await attachIme(page);

				await ime.openingKey(key);

				await editor.waitForNoSourceMutation();
				expect(await editor.bridge.getSource()).toBe(host.source);
			});
		}
	});
}
