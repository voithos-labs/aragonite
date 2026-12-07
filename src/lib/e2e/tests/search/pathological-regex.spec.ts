import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { count, findInput, openFind, overlays, typeQuery } from './helpers';

/**
 * A regex query that must not freeze the editor (`requirements/search/pathological-regex.md`).
 * The only level that exercises the worker: the unit runner has no `Worker` and falls back
 * to a synchronous scan.
 */

// `(a+)+$` over a run of `a` ending in a non-match backtracks exponentially: this length
// takes minutes if the scan runs on the main thread.
const PATHOLOGICAL_QUERY = '(a+)+$';
const FIXTURE = `ready\n\n${'a'.repeat(32)}!\n`;

// Ceiling for typing the query and landing a keystroke: well over the off-thread path's second or
// so and well under one runaway exec, a gap of an order of magnitude.
const MAIN_THREAD_BUDGET_MS = 8000;

test.describe('search: a pathological regex query', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.openDocument(FIXTURE);
		await openFind(editor);
		await page.getByRole('button', { name: 'Regex' }).click();
		await findInput(page).click(); // the toggle took focus off the input
	});

	// One query pays the scan deadline once: the editor stays live while it runs, the overrun reads
	// as a state, and a cheap query after it searches again.
	test('the scan stays off the main thread, ends in a reported state, and recovers', async ({
		page,
		browserName
	}) => {
		const startedAt = Date.now();

		await test.step('the editor keeps accepting input while the scan runs', async () => {
			// Elapsed time is the check: a frozen main thread still lands every keystroke eventually, so
			// only the clock tells a scan that left the main thread from one that did not.
			await typeQuery(editor, PATHOLOGICAL_QUERY);
			await editor.focusBlockEnd(0);
			await editor.typeText('X');
			await editor.bridge.waitForSourceContains('readyX', 3000);

			expect(Date.now() - startedAt).toBeLessThan(MAIN_THREAD_BUDGET_MS);
			await expect(findInput(page)).toHaveValue(PATHOLOGICAL_QUERY);
		});

		await test.step('the scan ends in a reported state and paints nothing', async () => {
			// V8 backtracks until the deadline ends the scan; WebKit's engine gives up and finds no match.
			if (browserName === 'webkit') {
				await expect(count(page)).toHaveText(/^\s*No results\s*$/, { timeout: 8000 });
			} else {
				await expect(count(page)).toHaveText('Regex too slow', { timeout: 8000 });
				await expect(count(page)).toHaveClass(/error/);
			}
			await expect(overlays(page)).toHaveCount(0);
		});

		await test.step('a cheap query after an overrun searches again', async () => {
			await findInput(page).fill('read.');
			await expect(count(page)).toHaveText(/1\s+of\s+1/);
			await expect(overlays(page)).toHaveCount(1);
		});

		// A terminated scan is a state the bar shows, not a rejection that escapes.
	});
});
