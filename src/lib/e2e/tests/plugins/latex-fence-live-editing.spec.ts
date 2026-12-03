import { test, expect } from '../../fixtures';
import { roundTripStable } from './helpers';
import { BlockMathPage } from './latex-reveal-helpers';
import { edgeKey } from '../../platform-keys';

// The ```math fence's own fence lines under a marker-hiding mode: lines the mode collapses and the
// edit range is kept away from, exactly as for its `$$` sibling.
// Requirements: e2e/requirements/plugins/latex-fence-live-editing.md.

const SOURCE = '```math\nx^2\n```';

test.describe('math fence editing edges (live)', () => {
	let editor: BlockMathPage;

	test.beforeEach(async ({ page }) => {
		editor = new BlockMathPage(page);
		await editor.gotoMathSeed('mathfence');
		await editor.setPresentationMode('live');
	});

	test('the revealed fence lines keep their bytes and paint nothing', async () => {
		await editor.revealFromBefore();
		expect(await editor.sourceText()).toBe(SOURCE);
		expect(await editor.getBlock(1).innerText()).not.toContain('```');
	});

	test('a delete near the leading edge cannot reach the opener', async ({ page }) => {
		await editor.revealFromBefore();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Backspace');
		await expect.poll(() => editor.sourceText()).toMatch(/^```math\n/);
	});

	test('select-all then Backspace empties the body alone', async ({ page }) => {
		await editor.revealFromBefore();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('Backspace');
		await expect.poll(() => editor.sourceText()).toBe('```math\n\n```');

		await editor.getBlock(2).click();
		await editor.bridge.waitForSourceEquals('Before\n\n```math\n\n```\n\nAfter\n');
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');
		expect(await roundTripStable(page)).toBe(true);
	});

	// Real steps take the range past the closing fence line to the paragraph below's start; a range
	// ending on a block the fence can't join stops at the body's end, so the closer stays.
	test('a range that runs out of the body keeps the closing fence line', async ({ page }) => {
		await editor.revealFromBefore();
		await page.keyboard.press(edgeKey('lineStart'));
		const focus = async () => (await editor.bridge.getSelectionPaths())?.focus;
		for (let i = 0; i < 20 && (await focus())?.path[0] !== 2; i++)
			await page.keyboard.press('Shift+ArrowRight');
		expect(await focus()).toEqual({ path: [2], offset: 0 });
		await page.keyboard.press('Backspace');

		await editor.bridge.waitForSourceEquals('Before\n\n```math\n\n```\n\nAfter\n');
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');
		expect(await roundTripStable(page)).toBe(true);
	});
});
