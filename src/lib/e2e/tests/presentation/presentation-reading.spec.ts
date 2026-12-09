import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { clickModeToggle } from '../../mode-switch';
import { skipUnlessSupported } from '../../browser-engine';

// Reading mode on /test/editor: markers hidden by CSS with the DOM intact, the text inert with
// the source stable through the bridge, and selection, copy and navigation still live.
// Requirements: e2e/requirements/presentation/presentation-reading.md.

const DOC = [
	'# Title',
	'',
	'Some **bold** text',
	'',
	'- alpha',
	'- bravo',
	'1. one',
	'- [ ] task',
	'',
	'Visit [example](https://example.com) here',
	'',
	'```js',
	'let x = 1;',
	'```'
].join('\n');

const CODE = 6;

test.describe('reading mode: markers', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
	});

	test('root attribute present only in reading mode', async ({ page }) => {
		await expect(ep.editorContainer).not.toHaveAttribute('data-presentation');
		await clickModeToggle(page, 'reading');
		await clickModeToggle(page, 'reading');
	});

	test('markers hide from paint but their text stays in the DOM', async ({ page }) => {
		const headingMarker = page.locator('.heading-1 .md-marker').first();
		await expect(headingMarker).toBeVisible();
		await clickModeToggle(page, 'reading');
		await expect(headingMarker).toBeHidden();
		// The coordinate-space contract: hidden, never omitted.
		expect(await ep.getBlockText(0)).toBe('# Title');
		expect(await ep.getBlockText(1)).toBe('Some **bold** text');
	});

	test('list markers: ordered stays visible, bullet becomes rendered chrome', async ({ page }) => {
		await clickModeToggle(page, 'reading');
		const ambient = ".md-marker[contenteditable='false']";
		await expect(page.locator(`[data-list-marker='ordered'] ${ambient}`).first()).toBeVisible();
		const bulletAmbient = page.locator(`[data-list-marker='bullet'] ${ambient}`).first();
		await expect(bulletAmbient).toBeHidden();
		const bulletContent = await bulletAmbient.evaluate(
			(el) => getComputedStyle(el.querySelector('.md-marker-box')!, '::before').content
		);
		expect(bulletContent).toContain('•');
		await expect(page.locator(`[data-list-marker='task'] .task-checkbox`).first()).toBeVisible();
	});
});

test.describe('reading mode: inertness', () => {
	let ep: EditorPage;
	let baseline: string;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
		baseline = await ep.bridge.getSource();
		await clickModeToggle(page, 'reading');
	});

	test('typing, Enter, and Delete change nothing', async ({ page }) => {
		await ep.clickBlock(1);
		await page.keyboard.type('XYZ');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Delete');
		await ep.expectSurfaceInert();
		expect(await ep.bridge.getSource()).toBe(baseline);
		expect(await ep.getDomBlockCount()).toBeGreaterThan(0);
	});

	test('Backspace changes nothing', async ({ page }) => {
		skipUnlessSupported(page, 'inertBackspace');
		await ep.clickBlock(1);
		await page.keyboard.press('Backspace');
		await ep.expectSurfaceInert();
		expect(await ep.bridge.getSource()).toBe(baseline);
		expect(await ep.getDomBlockCount()).toBeGreaterThan(0);
	});

	// A code block answers its own clipboard keys, so its reading-mode refusal is its own.
	for (const { name, block, from, to } of [
		{ name: 'a paragraph', block: 1, from: 0, to: 4 },
		{ name: 'a code block', block: CODE, from: '```js\n'.length, to: '```js\nlet x'.length }
	]) {
		test(`paste and cut over ${name} change nothing (cut degrades to copy)`, async ({ page }) => {
			expect(await ep.bridge.getBlockKind(CODE)).toBe('fencedCode');
			await ep.clickBlock(block);
			await ep.seedClipboard('PASTED');
			await ep.paste();
			await ep.dragFromTo([block], from, [block], to);
			await page.keyboard.press('ControlOrMeta+x');
			await ep.expectSurfaceInert();
			expect(await ep.bridge.getSource()).toBe(baseline);
		});
	}

	test('undo is inert against a pre-flip edit', async ({ page }) => {
		await clickModeToggle(page, 'reading'); // back to source
		await ep.clickBlock(1);
		await ep.typeText('EDIT');
		await ep.bridge.waitForSourceContains('EDIT');
		await clickModeToggle(page, 'reading');
		await ep.clickBlock(1);
		await ep.undo();
		await ep.expectSurfaceInert();
		expect(await ep.bridge.getSource()).toContain('EDIT');
	});

	test('task checkbox is visible but inert', async ({ page }) => {
		// force: reading mode drops the checkbox's pointer-events in CSS, and the click must still
		// be attempted to prove the JavaScript check behind it.
		await page.locator('.task-checkbox').first().click({ force: true });
		await ep.expectSurfaceInert();
		expect(await ep.bridge.getSource()).toContain('- [ ] task');
	});

	test('mode flip mid-edit commits the edit before going inert', async ({ page }) => {
		await clickModeToggle(page, 'reading'); // back to source
		await ep.clickBlock(1);
		await ep.typeText('KEPT');
		await clickModeToggle(page, 'reading'); // a mode change counts as a blur: the edit must survive
		await ep.bridge.waitForSourceContains('KEPT');
	});

	test('an open replace row collapses on a flip to reading and returns on flip back', async ({
		page
	}) => {
		await clickModeToggle(page, 'reading'); // back to source
		const replaceInput = page.getByRole('textbox', { name: 'Replace' });
		await page.keyboard.press('ControlOrMeta+h'); // opens the bar, replace row expanded
		await expect(replaceInput).toBeVisible();

		// Reading mode disables replace (it is an edit), so the inert row must not linger.
		await clickModeToggle(page, 'reading');
		await expect(replaceInput).toBeHidden();

		// Switching back restores it: the expanded state was kept, only hidden from view.
		await clickModeToggle(page, 'reading');
		await expect(replaceInput).toBeVisible();
	});
});

test.describe('reading mode: what stays live', () => {
	let ep: EditorPage;

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.openDocument(DOC);
		await clickModeToggle(page, 'reading');
	});

	test('selection + copy yield the rendered text (markers excluded)', async ({ page }) => {
		// Raw "Some **bold** text": endpoints in visible text segments.
		await ep.dragFromTo([1], 0, [1], 11);
		await page.keyboard.press('ControlOrMeta+c');
		await ep.waitForClipboardWrite();
		const copied = await ep.readClipboard();
		expect(copied).toBe('Some bold');
	});

	test('a plain click on a link fires onLinkActivate', async ({ page }) => {
		// Source mode places a caret on a link click; reading mode has no caret, so the plain
		// click activates the link instead, and the harness records the href.
		await page.locator('a.md-link-content').first().click();
		await page.waitForFunction(
			() =>
				((window as unknown as { __linkActivations?: string[] }).__linkActivations ?? []).includes(
					'https://example.com'
				),
			null,
			{ timeout: 5000 }
		);
	});

	test('toggling back to source restores editing', async ({ page }) => {
		await clickModeToggle(page, 'reading');
		await ep.clickBlock(1);
		await ep.typeText('AGAIN');
		await ep.bridge.waitForSourceContains('AGAIN');
	});

	test('round-trip: enter + interact + leave is byte-stable', async ({ page }) => {
		const before = await ep.bridge.getSource();
		await ep.clickBlock(0);
		await page.keyboard.type('zzz');
		await page.keyboard.press('Enter');
		// Back in source mode the blocks are editable, so the inert check stops applying: the last
		// gesture here is a toggle click.
		await clickModeToggle(page, 'reading');
		await ep.waitForNoSourceMutation();
		expect(await ep.bridge.getSource()).toBe(before);
	});
});
