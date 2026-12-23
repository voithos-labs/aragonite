import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace, hoverInPlace } from '../../click-in-place';
import { EditorPage } from '../../editor-page';
import { pointAtRaw } from '../../text-runs';
import { openImageField } from '../blocks/image/helpers';

// A card or menu open over part of the document keeps that part while another editor writes
// elsewhere, and closes or refuses only once a write lands inside it (`/test/collab`).

const editorB = (page: Page) => page.getByTestId('editor-b');
const text = (page: Page) => page.evaluate(() => (window as any).__test.text('b') as string);
const peer = (page: Page, at: number, insert: string) =>
	page.evaluate(([a, i]) => (window as any).__test.peer('b', [{ from: a, to: a, insert: i }]), [
		at,
		insert
	] as const);
const URL_FIELD = '[data-link-card] input[aria-label="Link URL"]';

/** Both editors hold `source`, the second in live mode where `live`. */
async function begin(page: Page, source: string, live = false): Promise<void> {
	await page.evaluate((s) => (window as any).__test.source(s), source);
	if (live) await page.evaluate(() => (window as any).__test.setMode('b', 'live'));
	await expect.poll(() => text(page)).toBe(source);
}

/** The block menu open over `block` by a right-click. */
async function rightClick(page: Page, block: string): Promise<void> {
	await editorB(page).locator(`[data-block-path="[${block}]"]`).click({ button: 'right' });
	await expect(page.getByRole('menu').first()).toBeVisible();
}

test.describe('a card or menu over part of the document', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/collab');
	});

	test('the link card saves into its own link after a block is written above it', async ({
		page
	}) => {
		const source = '# T\n\nx [one](https://a.test/)\n\nx [two](https://b.test/)\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('two', { exact: true }));
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://b.test/');
		await peer(page, source.indexOf('x [one]'), 'x [three](https://c.test/)\n\n');
		await expect.poll(() => text(page)).toContain('three');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://b.test/');
		await page.locator(URL_FIELD).fill('https://new.test/');
		await page.keyboard.press('Enter');
		await expect
			.poll(() => text(page))
			.toBe(
				'# T\n\nx [three](https://c.test/)\n\nx [one](https://a.test/)\n\nx [two](https://new.test/)\n'
			);
	});

	test('a new link card keeps its half-typed address through writes beside its text', async ({
		page
	}) => {
		const source = '# T\n\nalpha beta gamma\n\nother\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('alpha beta gamma', { exact: true }));
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeFocused();
		await page.keyboard.type('https://half');
		await peer(page, source.indexOf('other'), 'X');
		await peer(page, source.indexOf('alpha'), 'Y');
		await peer(page, 0, 'Z\n\n');
		await expect.poll(() => text(page)).toContain('Xother');
		await expect(page.locator(URL_FIELD)).toHaveValue('https://half');
		await page.keyboard.type('.test/');
		await page.keyboard.press('Enter');
		await expect
			.poll(() => text(page))
			.toBe('Z\n\n# T\n\nYalpha [beta](https://half.test/) gamma\n\nXother\n');
	});

	test('a new link card closes when a write lands inside its text', async ({ page }) => {
		const source = '# T\n\nalpha beta gamma\n';
		await begin(page, source, true);
		await clickInPlace(editorB(page).getByText('alpha beta gamma', { exact: true }));
		await page.keyboard.press(edgeKey('lineStart'));
		for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
		for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeVisible();
		await peer(page, source.indexOf('beta') + 2, 'Q');
		await expect(page.locator(URL_FIELD)).toHaveCount(0);
		expect(await text(page)).toBe('# T\n\nalpha beQta gamma\n');
	});

	test("a block's menu removes its own block after a block is written above it", async ({
		page
	}) => {
		const source = '# T\n\nalpha\n\n```\ncode\n```\n\nbeta\n';
		await begin(page, source);
		await rightClick(page, '2');
		await peer(page, source.indexOf('alpha'), '```\nnew\n```\n\n');
		await expect.poll(() => text(page)).toContain('new');
		await page.getByRole('menuitem', { name: 'Remove code block' }).click();
		await expect.poll(() => text(page)).toBe('# T\n\n```\nnew\n```\n\nalpha\n\nbeta\n');
	});

	test("a paragraph's Move up moves its own paragraph after a block is written above it", async ({
		page
	}) => {
		const source = '# T\n\nalpha\n\nbeta\n\ngamma\n';
		await begin(page, source);
		await rightClick(page, '3');
		await peer(page, source.indexOf('alpha'), 'new\n\n');
		await expect.poll(() => text(page)).toContain('new');
		await page.getByRole('menuitem', { name: 'Move up' }).click();
		await expect.poll(() => text(page)).toBe('# T\n\nnew\n\nalpha\n\ngamma\n\nbeta\n');
	});

	test("a block's menu writes nothing once a write lands inside its block", async ({ page }) => {
		const source = '# T\n\nalpha\n\n```\ncode\n```\n\nbeta\n';
		await begin(page, source);
		await rightClick(page, '2');
		await peer(page, source.indexOf('code'), 'more ');
		await expect.poll(() => text(page)).toContain('more code');
		await page.getByRole('menuitem', { name: 'Remove code block' }).click();
		await expect(page.getByRole('menu')).toHaveCount(0);
		expect(await text(page)).toBe('# T\n\nalpha\n\n```\nmore code\n```\n\nbeta\n');
	});

	test("a table cell's menu deletes its own row after a row is written above it", async ({
		page
	}) => {
		const source = '# T\n\n| h | k |\n| --- | --- |\n| r1 | a |\n| r2 | b |\n';
		await begin(page, source);
		await editorB(page).getByText('r2', { exact: true }).click({ button: 'right' });
		await expect(page.getByRole('menu', { name: 'Table actions' })).toBeVisible();
		await peer(page, source.indexOf('| r1'), '| new | x |\n');
		await expect.poll(() => text(page)).toContain('new');
		await page.getByRole('menuitem', { name: 'Delete row' }).click();
		await expect
			.poll(() => text(page))
			.toBe('# T\n\n| h | k |\n| --- | --- |\n| new | x |\n| r1 | a |\n');
	});

	test("a table cell's menu closes once a write lands inside its cell", async ({ page }) => {
		const source = '# T\n\n| h | k |\n| --- | --- |\n| r1 | a |\n| r2 | b |\n';
		await begin(page, source);
		await editorB(page).getByText('r2', { exact: true }).click({ button: 'right' });
		await expect(page.getByRole('menu', { name: 'Table actions' })).toBeVisible();
		await peer(page, source.indexOf('r2') + 1, 'Q');
		await expect(page.getByRole('menu', { name: 'Table actions' })).toHaveCount(0);
		expect(await text(page)).toBe(source.replace('r2', 'rQ2'));
	});

	test("a table cell's menu deletes its own row after an undo while it is open", async ({
		page
	}) => {
		const source = '# T\n\n| h | k |\n| --- | --- |\n| r1 | a |\n| r2 | b |\n';
		await begin(page, source);
		await editorB(page).getByText('r1', { exact: true }).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Row', exact: true }).hover();
		await page.getByRole('menuitem', { name: 'Insert row above' }).click();
		await expect.poll(() => text(page)).toContain('|  |  |');
		await editorB(page).getByText('r2', { exact: true }).click({ button: 'right' });
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => text(page)).toBe(source);
		await page.getByRole('menuitem', { name: 'Delete row' }).click();
		await expect.poll(() => text(page)).toBe('# T\n\n| h | k |\n| --- | --- |\n| r1 | a |\n');
	});
});

// The editor route lists a plugin whose one row, Upper, writes its captured text upper-cased.
// The picture's alt and the link card's fields hold text the document doesn't have yet.
test.describe('a half-typed field over part of the document', () => {
	const PICTURE = '![cat|80](/test-fixtures/sample.png)';

	async function openAlt(page: Page, nth = 0): Promise<void> {
		await clickInPlace(editorB(page).locator('[data-image-widget]').nth(nth));
		await (await openImageField(page)).press(edgeKey('lineEnd'));
	}
	async function openLink(page: Page): Promise<void> {
		await clickInPlace(editorB(page).getByText('two', { exact: true }));
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.locator(URL_FIELD)).toBeFocused();
		await page.keyboard.press(edgeKey('lineEnd'));
	}

	/** Each field's construct, with where the person's text goes (`^`) and the peer's inside it (`~`). */
	const FIELDS = {
		"a picture's alt": { open: openAlt, held: '![c~at^|80](/test-fixtures/sample.png)' },
		"a link's address": { open: openLink, held: '[two](b.~test^)' }
	};
	// The mark the peer writes at, and what they write.
	const WRITES: Record<string, { at: string; insert: string }> = {
		'a block above it': { at: '<', insert: 'PEER' },
		'text before it in its paragraph': { at: '{', insert: 'PEER ' },
		'text right at its start': { at: '}', insert: 'PEER' },
		'text inside the same field': { at: '~', insert: 'PEER' }
	};
	const BOXES = {
		'': { before: '<top\n\n{see }', block: '\n\n' },
		' in a quote': { before: '<> top\n>\n> {see }', block: '\n>\n' }
	};
	/** `marked` with `fill` written at its marks, every other mark taken out. */
	const filled = (marked: string, fill: Record<string, string>) =>
		marked.replace(/[<{}~^]/g, (mark) => fill[mark] ?? '');

	for (const [field, { open, held }] of Object.entries(FIELDS))
		for (const [where, { at, insert }] of Object.entries(WRITES))
			for (const [box, { before, block }] of Object.entries(BOXES))
				test(`${field}${box} and ${where}: both texts stand, and an undo takes only the person's`, async ({
					page
				}) => {
					await gotoReady(page, '/test/collab');
					const marked = `${before}${held} here\n`;
					const theirs = at === '<' ? (box && '> ') + insert + block : insert;
					await begin(page, filled(marked, {}), true);
					await open(page);
					await page.keyboard.type('MI');
					await peer(page, filled(marked.slice(0, marked.indexOf(at)), {}).length, theirs);
					await expect.poll(() => text(page)).toBe(filled(marked, { [at]: theirs }));
					// The field is still the one being typed in.
					await page.keyboard.type('NE');
					await page.keyboard.press('Enter');
					await expect.poll(() => text(page)).toBe(filled(marked, { [at]: theirs, '^': 'MINE' }));
					expect(await page.evaluate(() => (window as any).__test.text('a'))).toBe(
						await text(page)
					);
					await page.keyboard.press('ControlOrMeta+z');
					await expect.poll(() => text(page)).toBe(filled(marked, { [at]: theirs }));
				});

	test('a picture deleted under its half-typed alt leaves the picture now in its place alone', async ({
		page
	}) => {
		await gotoReady(page, '/test/collab');
		const next = PICTURE.replace('cat', 'dog');
		await begin(page, `${PICTURE}\n\n${next}\n\nlast\n`, true);
		await openAlt(page);
		await page.keyboard.type('MINE');
		await page.evaluate(
			(to) => (window as any).__test.peer('b', [{ from: 0, to, insert: '' }]),
			PICTURE.length + 2
		);
		await expect(page.locator('.md-image-properties')).toHaveCount(0);
		await clickInPlace(editorB(page).getByText('last', { exact: true }));
		await page.keyboard.type('Z');
		await expect.poll(() => text(page)).toContain('Z');
		expect((await text(page)).replace('Z', '')).toBe(`${next}\n\nlast\n`);
	});
});

test.describe("a formula's source, half typed", () => {
	// [the document with `^` where the caret stands and `~` where the peer writes, what they write]
	const ROWS: Record<string, [string, string]> = {
		'a letter above it': ['t~op\n\n$$\nx^\n$$\n\nlast\n', 'PEER'],
		'a block above it': ['~top\n\n$$\nx^\n$$\n\nlast\n', 'PEER\n\n'],
		'a letter below it': ['top\n\n$$\nx^\n$$\n\nla~st\n', 'PEER'],
		'a letter in the same quote': ['> t~op\n>\n> $$\n> x^\n> $$\n\nlast\n', 'PEER'],
		'a block in the same quote': ['> ~top\n>\n> $$\n> x^\n> $$\n\nlast\n', 'PEER\n>\n> ']
	};
	for (const [where, [marked, insert]] of Object.entries(ROWS))
		test(`and ${where}: the text and the caret stay, and an undo takes only the person's`, async ({
			page
		}) => {
			const filled = (theirs: string, mine: string) =>
				marked.replace('~', theirs).replace('^', mine);
			await gotoReady(page, '/test/collab?math=on');
			await begin(page, filled('', ''), true);
			await clickInPlace(editorB(page).locator('.math-block-render'));
			const source = editorB(page).locator('.math-block-source');
			await expect(source).toBeFocused();
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.type('+ab');
			await page.keyboard.press('ArrowLeft');
			await peer(page, marked.replace('^', '').indexOf('~'), insert);
			await expect.poll(() => text(page)).toBe(filled(insert, ''));
			await page.keyboard.type('NEW');
			await expect(source).toHaveText(/x\+aNEWb/);
			await clickInPlace(editorB(page).locator('.paragraph-block').last());
			await expect.poll(() => text(page)).toBe(filled(insert, '+aNEWb'));
			const other = () => page.evaluate(() => (window as any).__test.text('a'));
			expect(await other()).toBe(filled(insert, '+aNEWb'));
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => text(page)).toBe(filled(insert, ''));
			expect(await other()).toBe(filled(insert, ''));
		});
});

test.describe("a plugin's rows over a range", () => {
	const SOURCE = 'abc def ghi\n\nnext\n';

	/** `def` selected and the menu open over it, a write landed at `at`, then Upper picked. */
	async function upperAfter(page: Page, at: number, insert: string): Promise<EditorPage> {
		const editor = new EditorPage(page);
		await editor.openDocument(SOURCE, '?actions=on');
		await editor.focusBlock(0, 4);
		for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
		const point = await pointAtRaw(page, [0], 5);
		await page.mouse.click(point.x, point.y, { button: 'right' });
		const upper = page.getByRole('menuitem', { name: 'Upper' });
		await expect(upper).toBeVisible();
		await page.evaluate(([a, i]) => (window as any).__test.peerWrite(a, a, i), [
			at,
			insert
		] as const);
		await editor.bridge.waitForSourceContains(insert);
		await upper.click();
		await expect(page.getByRole('menu')).toHaveCount(0);
		return editor;
	}

	test("a plugin's row writes over its own text after a write before it", async ({ page }) => {
		const editor = await upperAfter(page, 0, 'XYZ ');
		await editor.bridge.waitForSourceContains('XYZ abc DEF ghi');
	});

	test("a plugin's row writes nothing once a write lands inside its text", async ({ page }) => {
		const editor = await upperAfter(page, 5, 'Q');
		// A key typed after the pick lands after the row's write, if it made one.
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.type('!');
		await editor.bridge.waitForSourceContains('!');
		expect(await editor.bridge.getSource()).toBe('abc dQef ghi!\n\nnext\n');
	});
});

// A list's item moves inside the list, which the write above shifts down.
const DRAGS = [
	{
		row: 'a top-level block',
		source: '```\nA\n```\n\n```\nB\n```\n\n```\nC\n```\n',
		unit: '.block-host',
		lands: /NEW[\s\S]*B[\s\S]*C[\s\S]*A/
	},
	{
		row: "a list's item",
		source: '# T\n\n- A\n- B\n- C\n',
		unit: '.list-item-block',
		lands: /- B\n- C\n- A/
	}
];

for (const { row, source, unit, lands } of DRAGS) {
	test(`a block dragged by its handle moves itself after a block is written above it: ${row}`, async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.openDocument(source);
		const block = (text: string) => page.locator(unit, { hasText: text }).first();
		await hoverInPlace(block('A'));
		const grip = (await block('A').locator('.block-drag-handle').first().boundingBox())!;
		await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
		await page.mouse.down();
		await page.mouse.move(grip.x + grip.width / 2, grip.y + 30, { steps: 4 });
		await page.evaluate(() => (window as any).__test.peerWrite(0, 0, '```\nNEW\n```\n\n'));
		await editor.bridge.waitForSourceContains('NEW');
		const below = (await block('C').boundingBox())!;
		await page.mouse.move(below.x + below.width / 2, below.y + below.height - 2, { steps: 10 });
		await page.mouse.up();
		await editor.bridge.waitForSourceMatches(lands);
	});
}
