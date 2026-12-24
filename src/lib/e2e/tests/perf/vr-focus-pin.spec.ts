import { test, expect } from '../../fixtures';
import type { Locator, Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { clickInPlace } from '../../click-in-place';
import { gotoPageScroll, settleFrames } from './vr-helpers';

// The block holding focus stays mounted while it's scrolled away, and lets go once a click moves
// focus to another block (requirements/perf/vr-focus-pin.md).

const FAR = 60;
const NEAR = 2;
const words = (i: number) => 'lorem ipsum dolor sit amet '.repeat(1 + (i % 5) * 3) + 'end';

const SHAPES = {
	'the top level': {
		doc: Array.from({ length: 300 }, (_, i) => `Paragraph ${i} ${words(i)}`).join('\n\n') + '\n',
		leaf: (i: number) => [i]
	},
	'a list': {
		doc:
			['Lead paragraph.', ...Array.from({ length: 200 }, (_, i) => `- Item ${i} ${words(i)}`)].join(
				'\n'
			) + '\n',
		leaf: (i: number) => [1, i, 0]
	}
};

const host = (page: Page, path: number[]) =>
	page.locator(`.editor [data-block-path='${JSON.stringify(path)}']`);

const mounted = (page: Page, path: number[]) =>
	host(page, path)
		.count()
		.then((n) => n > 0);

function holdsFocus(page: Page, path: number[]): Promise<boolean> {
	return page.evaluate(
		(path) =>
			document.activeElement?.closest('[data-block-path]')?.getAttribute('data-block-path') ===
			JSON.stringify(path),
		path
	);
}

function scrollToTop(page: Page): Promise<void> {
	return page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		if (root.dataset.scrollMode === 'host') window.scrollTo(0, 0);
		else root.scrollTop = 0;
	});
}

for (const scroll of ['self', 'host'] as const) {
	for (const [name, shape] of Object.entries(SHAPES)) {
		test(`a click back near the top lets go of a far block in ${name}, ${scroll}`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			if (scroll === 'host') await gotoPageScroll(page);
			else await editor.goto();
			await editor.loadContent(shape.doc);
			const far = shape.leaf(FAR);
			const revealed = await page.evaluate(
				(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
				far
			);
			expect(revealed).toBe(true);
			await clickInPlace(host(page, far));
			await expect.poll(() => holdsFocus(page, far)).toBe(true);

			await scrollToTop(page);
			await expect(host(page, shape.leaf(0))).toBeInViewport();
			await settleFrames(page);
			// Kept for focus: without the pin it would be gone by now.
			expect(await mounted(page, far)).toBe(true);
			await expect(host(page, far)).not.toBeInViewport();

			await clickInPlace(host(page, shape.leaf(NEAR)));
			await expect.poll(() => holdsFocus(page, shape.leaf(NEAR))).toBe(true);
			await expect.poll(() => mounted(page, far)).toBe(false);
		});
	}
}

// A write this person didn't make renumbers the far block holding focus: it stays mounted and
// keeps focus, whether the host made the write or relayed another editor's.
const longTable =
	'| a | b |\n| - | - |\n' +
	Array.from({ length: 200 }, (_, i) => `| Row ${i} | Cell ${i} ${words(i)} |`).join('\n') +
	'\n';
const RENUMBERED = {
	'the top level': {
		doc: SHAPES['the top level'].doc,
		reveal: (i: number) => [i],
		label: (i: number) => `Paragraph ${i} `,
		above: 'Paragraph 10 ',
		put: 'Put in above\n\n'
	},
	'a list': {
		doc: SHAPES['a list'].doc,
		reveal: (i: number) => [1, i, 0],
		label: (i: number) => `Item ${i} `,
		above: '- Item 10 ',
		put: '- Put in\n'
	},
	// A cell has no block path of its own: its row is what windows. The second column, since the
	// row measures its first cell.
	'a table cell': {
		doc: `Lead paragraph.\n\n${longTable}`,
		reveal: null,
		label: (i: number) => `Cell ${i} `,
		above: '| Row 10 ',
		put: '| Put | in |\n'
	}
};

const WRITES = {
	'a host’s write': '__test.hostReplace',
	'another editor’s write through applyChanges': '__test.peerWrite'
} as const;

/** Writes `text` at the first `marker` in the document, by the route `via` names. */
async function writeAt(page: Page, via: string, marker: string, text: string): Promise<void> {
	await page.evaluate(
		async ({ via, marker, text }) => {
			const t = (window as any).__test;
			const at = t.getSource().indexOf(marker);
			if (at < 0) throw new Error(`no ${marker} in the document`);
			await (via === '__test.hostReplace'
				? t.hostReplace(at, at, text)
				: t.peerWrite(at, at, text));
		},
		{ via, marker, text }
	);
}

/** Scrolls down a screen at a time until `target` mounts, then brings it into view. */
async function scrollUntilMounted(page: Page, target: Locator): Promise<void> {
	for (let turn = 0; turn < 60 && (await target.count()) === 0; turn++) {
		await page.evaluate(() => {
			const root = document.querySelector('.editor') as HTMLElement;
			if (root.dataset.scrollMode === 'host') window.scrollBy(0, 600);
			else root.scrollTop += 600;
		});
		await settleFrames(page);
	}
	await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await settleFrames(page);
}

/** Whether focus sits inside the element whose text starts with `label`. */
function focusedOn(page: Page, label: string): Promise<boolean> {
	return page.evaluate((label) => {
		const at = document.activeElement;
		if (!at || !at.closest('.editor')) return false;
		for (let el: Element | null = at; el; el = el.parentElement) {
			if ((el.textContent ?? '').trimStart().startsWith(label)) return true;
		}
		return false;
	}, label);
}

for (const scroll of ['self', 'host'] as const) {
	for (const [name, shape] of Object.entries(RENUMBERED)) {
		for (const [by, via] of Object.entries(WRITES)) {
			test(`${by} above renumbers a far focused block in ${name}, ${scroll}: it keeps focus`, async ({
				page
			}) => {
				const editor = new EditorPage(page);
				if (scroll === 'host') await gotoPageScroll(page);
				else await editor.goto();
				await editor.loadContent(shape.doc);
				const target = page.getByText(shape.label(FAR).trim(), { exact: false }).first();
				if (shape.reveal) {
					const path = shape.reveal(FAR);
					expect(
						await page.evaluate(
							(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
							path
						)
					).toBe(true);
				} else {
					await scrollUntilMounted(page, target);
				}
				await clickInPlace(target);
				await expect.poll(() => focusedOn(page, shape.label(FAR))).toBe(true);
				await scrollToTop(page);
				await settleFrames(page);
				expect(await focusedOn(page, shape.label(FAR))).toBe(true);

				await writeAt(page, via, shape.above, shape.put);
				await settleFrames(page);
				await expect
					.poll(() => page.evaluate(() => document.activeElement?.tagName))
					.not.toBe('BODY');
				expect(await focusedOn(page, shape.label(FAR))).toBe(true);
			});
		}
	}
}

// The caret lands in a far block that mounts for it, so the block's id is read in the same turn.
test('an undo lands the caret in a far block; a host’s write above then keeps it focused', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent(RENUMBERED['the top level'].doc);
	const label = 'Paragraph 200 ';
	expect(
		await page.evaluate(() => (window as any).__test.rects.scrollTo([200], { block: 'center' }))
	).toBe(true);
	await clickInPlace(host(page, [200]));
	await page.keyboard.type('q');
	await scrollToTop(page);
	await clickInPlace(host(page, [NEAR]));
	await expect.poll(() => mounted(page, [200])).toBe(false);

	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => focusedOn(page, label)).toBe(true);
	await page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		root.scrollTop -= 2500;
	});
	await settleFrames(page);
	expect(await focusedOn(page, label)).toBe(true);

	await writeAt(page, '__test.hostReplace', 'Paragraph 10 ', 'Put in above\n\n');
	await settleFrames(page);
	expect(await focusedOn(page, label)).toBe(true);
});
