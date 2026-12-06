import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { CLOSER_BOUNDARY, LAST_CELL, WINDOWED } from './gap-caret-fixtures';
import { clickInPlace } from '../../click-in-place';

// Arrival at boundaries the root's own flat list does not answer: inside a container, and at
// the join a render window cuts (`requirements/selection/gap-caret-arrival-scopes.md`).
// Root arrival and the exit keys are in `gap-caret-arrival.spec.ts`.

// A nested boundary is addressed in its container's index space; one worked out against the root
// would land the next move at root [1] instead of root [3].
test.describe('gap caret arrival inside a container', () => {
	// alpha, bravo, blockquote[fence], charlie: the end of the quote's child list is boundary 1.
	const NESTED = `alpha\n\nbravo\n\n> \`\`\`\n> code\n> \`\`\`\n\ncharlie\n`;

	test('a scope-end gap is the container’s boundary, not the root’s', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.openDocument(NESTED);
		expect(await editor.bridge.getBlockKind(2)).toBe('blockquote');

		await editor.focusBlockAtPath([2, 0], CLOSER_BOUNDARY);
		await editor.page.keyboard.press('Delete');

		await editor.bridge.waitForGapCaret({ parentPath: [2], index: 1 });

		await editor.page.keyboard.press('Delete');
		await editor.bridge.waitForGapCaret(null);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						document.activeElement?.closest('[data-block-path]')?.getAttribute('data-block-path') ??
						null
				)
			)
			.toBe('[3]');
	});
});

// The unit harness cannot see a windowing flush, so the only proof that the gap renders inside
// a live window is a document long enough to be windowed.
test.describe('gap caret under virtual rendering', () => {
	test('a mid-document boundary puts the caret once revealed', async ({ page }) => {
		const editor = new EditorPage(page);
		await editor.openDocument(WINDOWED);
		expect(await editor.bridge.getBlockKind(100)).toBe('table');
		expect(await editor.bridge.getBlockKind(101)).toBe('fencedCode');
		// A CST read passes with windowing off; the mounted-host count is what proves it is on.
		const mountedRootHosts = await page.evaluate(
			() =>
				[...document.querySelectorAll('[data-block-path]')].filter(
					(el) => JSON.parse(el.getAttribute('data-block-path')!).length === 1
				).length
		);
		expect(mountedRootHosts).toBeLessThan(60);

		await page.evaluate(() => (window as any).__test.rects.scrollTo([100], { block: 'center' }));
		await clickInPlace(page.locator('.table-cell').nth(LAST_CELL));
		await editor.page.keyboard.press('ArrowDown');

		await editor.bridge.waitForGapCaret({ parentPath: [], index: 101 });
		await expect
			.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-gap-caret]')))
			.toBe(true);
	});
});
