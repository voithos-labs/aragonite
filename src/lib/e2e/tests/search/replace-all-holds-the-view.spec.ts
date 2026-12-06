import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { clickInPlace } from '../../click-in-place';
import { findInput, openReplace, replaceInput } from './helpers';

// A bounded editor, so it scrolls inside its own box and the correction runs.
test.use({ viewport: { width: 1000, height: 700 } });

const LONG = 'a much longer replacement phrase that keeps on going '.repeat(5).trim();
const item = (i: number) => `foo item ${i} with a few words`;
const tail = Array.from({ length: 30 }, (_, i) => `Tail paragraph ${i} after the text.`);
const doc = (body: string) => [body, ...tail].join('\n\n') + '\n';
const items = (n: number, line: (i: number) => string, sep: string) =>
	Array.from({ length: n }, (_, i) => line(i)).join(sep);

// Each document's matches all sit in one top-level block, except the flat row's.
const ROWS: { name: string; source: string; scrollTo: number }[] = [
	{ name: 'a quote', source: doc(items(60, (i) => `> ${item(i)}`, '\n>\n')), scrollTo: 1000 },
	{ name: 'a list', source: doc(items(60, (i) => `- ${item(i)}`, '\n')), scrollTo: 1000 },
	{
		name: 'a nested list',
		source: doc('- outer item\n' + items(60, (i) => `  - ${item(i)}`, '\n')),
		scrollTo: 1000
	},
	{
		name: 'a list in a quote',
		source: doc(items(60, (i) => `> - ${item(i)}`, '\n')),
		scrollTo: 1000
	},
	{
		name: 'a list already windowing',
		source: doc(items(300, (i) => `- ${item(i)}`, '\n')),
		scrollTo: 4000
	},
	{ name: 'flat paragraphs', source: doc(items(60, item, '\n\n')), scrollTo: 1000 }
];

const scrollTop = (page: Page) =>
	page.evaluate(() => (document.querySelector('.editor') as HTMLElement).scrollTop);

/** Wheels the editor to `target`, then waits for the scroll to hold still. A wheel, not a scrollTop
 *  write: the find bar's step holds its match until a gesture lets it go. */
async function wheelTo(page: Page, target: number): Promise<void> {
	const box = (await page.locator('.editor').boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await expect
		.poll(
			async () => {
				const delta = target - (await scrollTop(page));
				if (Math.abs(delta) >= 2) await page.mouse.wheel(0, Math.max(-800, Math.min(800, delta)));
				return Math.abs(delta) < 2;
			},
			{ timeout: 15_000 }
		)
		.toBe(true);
	let last = -1;
	await expect
		.poll(async () => {
			const now = await scrollTop(page);
			const still = now === last;
			last = now;
			return still;
		})
		.toBe(true);
}

/** The label and top of the deepest block holding the viewport's top line, or null when a block
 *  edge sits within a few pixels of that line, where which block the editor holds is a coin toss. */
function blockAtTop(page: Page) {
	return page.evaluate(() => {
		const top = document.querySelector('.editor')!.getBoundingClientRect().top;
		const holding = [...document.querySelectorAll('[data-block-path]')].filter((el) => {
			const r = el.getBoundingClientRect();
			return r.top <= top && r.bottom > top;
		});
		const depth = (el: Element) => el.getAttribute('data-block-path')!.length;
		const deepest = holding.sort((a, b) => depth(b) - depth(a))[0];
		const r = deepest?.getBoundingClientRect();
		const label = deepest?.textContent?.match(/(item|paragraph) \d+ /)?.[0];
		if (!r || !label || r.top > top - 3 || r.bottom < top + 3) return null;
		return { label, top: r.top };
	});
}

/** The top of the deepest block whose text holds `label`, or null when it isn't mounted. */
function topOf(page: Page, label: string) {
	return page.evaluate((text) => {
		const holders = [...document.querySelectorAll('[data-block-path]')].filter((el) =>
			el.textContent?.includes(text)
		);
		const depth = (el: Element) => el.getAttribute('data-block-path')!.length;
		const deepest = holders.sort((a, b) => depth(b) - depth(a))[0];
		return deepest ? deepest.getBoundingClientRect().top : null;
	}, label);
}

for (const row of ROWS) {
	test(`Replace All scrolled into ${row.name} keeps the block at the top still`, async ({
		page
	}) => {
		const editor = new EditorPage(page);
		await editor.goto('?presentationMode=live');
		await editor.loadContent(row.source);
		await openReplace(editor);
		await clickInPlace(findInput(page));
		await page.keyboard.type('foo');
		await expect(page.locator('.search-count')).toHaveText(/1\s+of\s+\d+/);
		await replaceInput(page).fill(LONG);

		await wheelTo(page, row.scrollTo);
		let held = await blockAtTop(page);
		if (!held) {
			await wheelTo(page, row.scrollTo + 12);
			held = await blockAtTop(page);
		}
		expect(held).not.toBeNull();

		await clickInPlace(page.getByRole('button', { name: 'All', exact: true }));
		await editor.bridge.waitForSourceNotContains('foo');
		await editor.waitForResizeObserverFlush();
		await editor.waitForRenderFlush();

		const after = await topOf(page, held!.label);
		expect(after, `${held!.label}is still mounted`).not.toBeNull();
		expect(Math.abs(after! - held!.top)).toBeLessThanOrEqual(2);
	});
}
