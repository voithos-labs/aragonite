import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';

// [name, document, caret (path, offset), focus for a range or null, the bytes the paste leaves]
const ROWS: [string, string, [number[], number], [number[], number] | null, string][] = [
	['at the quote text start', '> hello\n>\n> world\n', [[0, 0], 0], null, '> >hello\n>\n> world\n'],
	[
		'over a range across the quote paragraphs',
		'> hello\n>\n> world\n',
		[[0, 0], 0],
		[[0, 1], 2],
		'> >rld\n'
	],
	['on an empty quote line', '> a\n>\n> \n> last\n', [[0, 1], 0], null, '> a\n>\n> >\n>\n> last\n']
];

for (const mode of ['source', 'live'] as const)
	test.describe(`clipboard: a lone quote marker pasted in a quote, ${mode}`, () => {
		for (const [name, doc, [path, offset], focus, left] of ROWS)
			test(`${name} writes the marker`, async ({ page }) => {
				const editor = new EditorPage(page);
				await editor.goto(`?presentationMode=${mode}`);
				await editor.loadContent(doc);
				await editor.seedClipboard('>');
				if (doc.includes('> \n')) await editor.focusBlockAtPath(path, offset);
				else await editor.clickBlockAtPath(path, offset);
				if (focus) await editor.shiftClickBlock(...focus);
				await editor.paste();
				await expect.poll(() => editor.bridge.getSource()).toBe(left);
			});
	});
