import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { clickInPlace } from '../../click-in-place';

// Two editors kept in step on `/test/collab`: a write from the peer or from the other editor leaves
// what B's reader sees, and B's caret, where they were (requirements/collab/reading-beside-a-peer.md).

const b = (page: Page) => page.getByTestId('editor-b');
const textOfB = (page: Page) => page.evaluate(() => (window as any).__test.text('b') as string);
const frames = (page: Page) =>
	page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
	);

/** Where B's last mounted block sits in the viewport. */
const lastTop = (page: Page) =>
	b(page)
		.locator('.editor')
		.evaluate((el) => {
			const hosts = el.querySelectorAll('[data-block-path]');
			return hosts[hosts.length - 1].getBoundingClientRect().top;
		});

async function scrollBToEnd(page: Page): Promise<void> {
	const scroller = b(page).locator('.editor');
	const top = () => scroller.evaluate((el) => el.scrollTop);
	let settled = -1;
	await expect
		.poll(async () => {
			await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
			await frames(page);
			return settled === (settled = await top());
		})
		.toBe(true);
}

const PEER_WRITES = {
	'a letter into the first paragraph': { before: 'Alpha', insert: 'X' },
	'a paragraph above': { before: 'Line 150 ', insert: 'Put in paragraph\n\n' }
};

for (const [name, write] of Object.entries(PEER_WRITES)) {
	test(`at the end of 200 paragraphs, a peer's ${name} leaves the last lines`, async ({ page }) => {
		await gotoReady(page, '/test/collab?paragraphs=200');
		await scrollBToEnd(page);
		const y = await lastTop(page);
		const at = (await textOfB(page)).indexOf(write.before);
		await page.evaluate(
			({ at, insert }) => (window as any).__test.peer('b', [{ from: at, to: at, insert }]),
			{ at, insert: write.insert }
		);
		await expect.poll(() => textOfB(page)).toContain(write.insert);
		await frames(page);
		expect(Math.abs((await lastTop(page)) - y)).toBeLessThanOrEqual(1);
	});
}

test("A's paragraph above B's far caret leaves B's caret mounted and focused", async ({ page }) => {
	await gotoReady(page, '/test/collab?paragraphs=200');
	const caretLine = b(page).getByText('Line 60 paragraph', { exact: true });
	await expect
		.poll(async () => {
			await b(page)
				.locator('.editor')
				.evaluate((el) => (el.scrollTop += 300));
			await frames(page);
			return caretLine.isVisible();
		})
		.toBe(true);
	await clickInPlace(caretLine);
	const focusedInCaretLine = () =>
		page.evaluate(
			() =>
				document.activeElement
					?.closest('[data-block-path]')
					?.textContent?.trim()
					.startsWith('Line 60 ') === true
		);
	await expect.poll(focusedInCaretLine).toBe(true);
	await b(page)
		.locator('.editor')
		.evaluate((el) => (el.scrollTop = 0));
	await frames(page);
	expect(await focusedInCaretLine()).toBe(true);

	// A's own write, which the host relays into B with `applyChanges`.
	const ok = await page.evaluate(async () => {
		const a = (window as any).__test.editor('a');
		const at = a.doc.text.indexOf('Line 10 ');
		return (await a.edit().replace({ from: at, to: at }, 'From A\n\n').commit()).ok;
	});
	expect(ok).toBe(true);
	await expect.poll(() => textOfB(page)).toContain('From A');
	await frames(page);
	expect(await focusedInCaretLine()).toBe(true);
});
