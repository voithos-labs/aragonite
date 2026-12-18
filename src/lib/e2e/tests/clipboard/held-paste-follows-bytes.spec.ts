import { test, expect } from '../../fixtures';
import type { EditorPage } from '../../editor-page';
import { extendKey } from '../../platform-keys';
import { wholeBlockInput } from '../../whole-block-input';
import { TABLE_THEN_FENCE, arriveAtBoundary } from '../selection/gap-caret-fixtures';
import {
	getCalls,
	gotoWithHook,
	pasteFiles,
	releaseImport,
	setResponses
} from './image-paste-harness';

// A paste whose clipboard arrives late (here a host's image import) lands at the place it was
// made, through a write the host commits meanwhile; only a write inside a held range loses it.
// Requirements: `requirements/clipboard/held-paste-follows-bytes.md`.

const THREE = 'AB\n\nsecond\n\nthird\n';
const BREAK = 'above\n\n---\n\nbelow\n';

/** Where a paste is made: a range across three paragraphs, a gap caret, a rule focused whole. */
const PLACES: { name: string; doc: string; arrive: (editor: EditorPage) => Promise<void> }[] = [
	{
		name: 'a range across blocks',
		doc: THREE,
		arrive: async (editor) => {
			await editor.focusBlockEnd(0);
			await editor.page.keyboard.press('Shift+ArrowDown');
			await editor.page.keyboard.press('Shift+ArrowDown');
			await editor.page.keyboard.press(extendKey('lineStart'));
			await editor.waitForCrossBlock(true);
		}
	},
	{ name: 'a gap caret', doc: TABLE_THEN_FENCE, arrive: arriveAtBoundary },
	{
		name: 'a block focused whole',
		doc: BREAK,
		arrive: async (editor) => {
			await editor.focusBlockEnd(0);
			await editor.page.keyboard.press('ArrowDown');
			await expect(wholeBlockInput(editor.page.locator('.thematic-break-block'))).toBeFocused();
		}
	}
];

/** The bytes an image pasted at `place` leaves, with `write` (a needle, the text it replaces and
 *  what replaces it) committed by the host while the import runs. */
async function pastedWith(
	editor: EditorPage,
	place: (typeof PLACES)[number],
	write: [string, string, string] | null
): Promise<string> {
	const { page } = editor;
	await editor.loadContent(place.doc);
	await page.evaluate(() => (window as any).__test.imagePaste.reset());
	await setResponses(page, [{ markdown: '![[held.png]]', hold: true }]);
	await place.arrive(editor);
	await pasteFiles(page, [{ name: 'held.png', type: 'image/png' }]);
	await expect.poll(async () => (await getCalls(page)).length).toBe(1);
	if (write) {
		const [needle, replaced, text] = write;
		const from = place.doc.indexOf(needle);
		const args = [from, from + replaced.length, text] as const;
		expect(
			await page.evaluate(([f, t, x]) => (window as any).__test.hostReplace(f, t, x), args)
		).toBe(true);
	}
	await releaseImport(page);
	await editor.waitForNoSourceMutation();
	expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
	return editor.bridge.getSource();
}

test.describe('a paste waiting on its clipboard', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	for (const place of PLACES) {
		test(`at ${place.name}, lands where it was made after a write above it`, async () => {
			const landed = await pastedWith(editor, place, null);
			expect(landed).toContain('held.png');
			const top = place.doc.slice(0, 2);
			expect(await pastedWith(editor, place, [top, '', 'top\n\n'])).toBe(`top\n\n${landed}`);
		});
	}

	test('over a range across blocks, lands over it after a write below it', async () => {
		const landed = await pastedWith(editor, PLACES[0], null);
		expect(await pastedWith(editor, PLACES[0], ['third', 'third', 'THIRD'])).toBe(
			landed.replace('third', 'THIRD')
		);
	});

	test('over a range across blocks, lands nothing after a write inside it', async () => {
		expect(await pastedWith(editor, PLACES[0], ['second', 'second', 'SECOND'])).toBe(
			'AB\n\nSECOND\n\nthird\n'
		);
	});
});
