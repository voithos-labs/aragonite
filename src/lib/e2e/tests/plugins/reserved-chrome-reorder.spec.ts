import { test, expect } from '../../fixtures';
import { type Locator, type Page } from '@playwright/test';
import { PluginsPage, readContainer } from './helpers';
import { edgeKey } from '../../platform-keys';

// Opaque plugin containers (admonition, <details>, callout) refuse reordering inside them: a drag
// finds nothing to move there and the inner BlockList draws no drag handle on the title row or on
// any body row, while Alt+Arrow in the body moves the whole container among its siblings. A handle
// exists only where something can be reordered, since hover only changes its opacity, so counting
// handles is what the tests read.

// The handle is a direct child of the block-host wrapper, and the `>` combinator keeps a row's own
// handle apart from any nested one.
function ownHandle(page: Page, path: number[]): Locator {
	return page.locator(`[data-block-path='${JSON.stringify(path)}'] > .block-drag-handle`);
}

// Hovering anywhere in the container brings up its own handle once no inner row can be reordered
// (the `:not(:has(.reorder-host:hover))` rule), then a real pointer drags it to a drop target.
async function dragContainerHandle(
	page: Page,
	containerKind: string,
	dstText: string,
	below: boolean
): Promise<void> {
	const host = page.locator(`.block-host[data-block-kind="${containerKind}"]`).first();
	await host.hover();
	// The glyph, not the middle of the full-height strip: that is where a hand goes, and on a tall
	// container the strip's middle is a long way from anything the user can see.
	const hb = await host.locator(':scope > .block-drag-handle svg').boundingBox();
	if (!hb) throw new Error(`no own handle for ${containerKind}`);
	// `.last()`: an HTML container's host reports the raw text of the region it opened, its end
	// included, so `.first()` would pick the container being dragged instead of the block below.
	const db = await page.locator('.block-host', { hasText: dstText }).last().boundingBox();
	if (!db) throw new Error('missing drop-target box');
	await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
	await page.mouse.down();
	await page.mouse.move(db.x + db.width / 2, below ? db.y + db.height - 2 : db.y + 2, {
		steps: 14
	});
	await page.mouse.up();
}

const ADMONITION = ':::tip Pro tip\nBody one\n\nBody two\n:::\n';
// Siblings on both sides, so a reorder aimed at the wrong list changes the container's index,
// where a lone container would hide it. The admonition is block 1, its body one at [1, 1].
const ADMONITION_SIBLINGS = 'TOP\n\n:::tip Pro tip\nBody one\n\nBody two\n:::\n\nTAIL\n';
const DETAILS = '<details open>\n<summary>Summary</summary>\n\nDetails body\n\n</details>\n';

test.describe('opaque containers move whole, never their children', () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins();
	});

	// ── Bug 2: no drag handle on the title row or the body rows ───────────────

	// A note is prose, so it has no handle of its own (its descriptor's `pageRole`); the `<details>`
	// case below keeps one, separating "refuses reordering inside" from "has no handle at all".
	test('an admonition renders no handle on its chrome, its body rows, or itself', async ({
		page
	}) => {
		await editor.loadContent(ADMONITION);
		const admonition = await readContainer(page, 0);
		expect(admonition.kind).toBe('admonitions/admonition');
		expect(admonition.childKinds).toEqual(['directiveOpenerLine', 'paragraph', 'paragraph']);

		await expect(ownHandle(page, [0, 0])).toHaveCount(0); // title chrome
		await expect(ownHandle(page, [0, 1])).toHaveCount(0); // body one
		await expect(ownHandle(page, [0, 2])).toHaveCount(0); // body two
		await expect(ownHandle(page, [0])).toHaveCount(0); // and the note itself: prose
	});

	test('the <details> summary row renders no handle, and the details keeps its own', async ({
		page
	}) => {
		await editor.loadContent(DETAILS);
		const details = await readContainer(page, 0);
		expect(details.kind).toBe('details/details');
		expect(details.childKinds[0]).toBe('details/details.title');

		await expect(ownHandle(page, [0, 0])).toHaveCount(0);
		await expect(ownHandle(page, [0])).toHaveCount(1);
	});

	// ── Bug 1 reversed: a key in the body moves the whole box ─────────────────
	// The body still takes no inner reorder, so the nearest block that can trade places is the box.

	for (const { child, text } of [
		{ child: 1, text: 'Body one' },
		{ child: 2, text: 'Body two' }
	]) {
		test(`Alt+ArrowUp / Alt+ArrowDown in ${text} moves the admonition whole, caret kept`, async ({
			page
		}) => {
			await editor.loadContent(ADMONITION_SIBLINGS); // [0]=TOP, [1]=admonition, [2]=TAIL
			await editor.focusBlockAtPath([1, child], 2);

			await page.keyboard.press('Alt+ArrowUp');
			await editor.bridge.waitForSourceEquals(
				':::tip Pro tip\nBody one\n\nBody two\n:::\n\nTOP\n\nTAIL\n'
			);
			await page.keyboard.press('Alt+ArrowDown');
			await page.keyboard.press('Alt+ArrowDown');
			await editor.bridge.waitForSourceEquals(
				'TOP\n\nTAIL\n\n:::tip Pro tip\nBody one\n\nBody two\n:::\n'
			);
			// The body kept its children, and the caret its place in the text.
			expect((await readContainer(page, 2)).childKinds).toEqual([
				'directiveOpenerLine',
				'paragraph',
				'paragraph'
			]);
			await page.keyboard.type('X');
			await editor.bridge.waitForSourceContains(`${text.slice(0, 2)}X${text.slice(2)}`);
		});
	}

	// The title row moves its box too, as the body does; its other keys are unchanged.
	for (const { name, doc, moved } of [
		{
			name: 'an admonition',
			doc: ADMONITION_SIBLINGS,
			moved: 'TOP\n\nTAIL\n\n:::tip Pro tip\nBody one\n\nBody two\n:::\n'
		},
		{
			name: 'a <details>',
			doc: `TOP\n\n${DETAILS}\nTAIL\n`,
			moved: `TOP\n\nTAIL\n\n${DETAILS}`
		}
	]) {
		test(`Alt+ArrowDown on ${name}'s title row moves it whole, caret kept`, async ({ page }) => {
			await editor.loadContent(doc);
			await editor.focusBlockAtPath([1, 0], 0);
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('Alt+ArrowDown');
			await editor.bridge.waitForSourceEquals(moved);
			await page.keyboard.type('X');
			await editor.bridge.waitForSourceMatches(/(Pro tipX|SummaryX)/);
		});
	}

	test('a declined Alt+Arrow pushes no undo entry the next Ctrl+Z would consume', async ({
		page
	}) => {
		await editor.loadContent(ADMONITION); // the box is the first block: nothing above it

		await editor.focusBlockAtPath([0, 1], 0);
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.type('X'); // a real edit to undo
		await editor.bridge.waitForSourceContains('Body oneX');

		await editor.pressDeclined('Alt+ArrowUp'); // must push no phantom entry

		await editor.undo(); // undoes the typed X, not a phantom reorder
		await editor.bridge.waitForSourceContains('Body one');
		expect(await editor.bridge.getSource()).not.toContain('Body oneX');
	});

	// ── The container itself still reorders at document level ─────────────────

	// `<details>` rather than the admonition: a note has no handle, and this is the half that
	// needs one, since the container is still something its own handle drags.
	test('dragging the details own handle still reorders it past a sibling', async ({ page }) => {
		await editor.loadContent(`${DETAILS}\nTAIL\n`); // [0]=details, [1]=TAIL
		await dragContainerHandle(page, 'details/details', 'TAIL', true);

		await editor.bridge.waitForSourceMatches(/TAIL[\s\S]*<details/);
		expect(await editor.bridge.getBlockCount()).toBe(2); // no drop or duplication
	});
});
