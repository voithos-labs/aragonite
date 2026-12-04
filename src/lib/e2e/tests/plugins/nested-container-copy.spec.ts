import { test, expect } from '../../fixtures';
import { PluginsPage } from './helpers';

// A copy from inside a container nested in another writes each head line under the markers around
// it, and none of the container both ends share (`requirements/plugins/nested-container-copy.md`).

const ROWS = [
	{
		name: 'an alert in a quote, from its first body line to below',
		doc: '> > [!TIP]\n> > one\n> > two\n\nbelow\n',
		start: [0, 0, 0],
		end: [1],
		word: 'one',
		copy: '> > [!TIP]\n> > one\n> > two\n\nbe'
	},
	{
		name: 'a details block in a quote, from its summary into its body',
		doc: '> <details open>\n> <summary>Sum</summary>\n>\n> body\n>\n> </details>\n',
		start: [0, 0, 0],
		end: [0, 0, 1],
		startOffset: 1,
		word: 'um',
		copy: '<details open>\n<summary>um</summary>\n\nbo\n</details>'
	}
];

for (const mode of ['live', 'source'] as const)
	test.describe(`a copy from inside a nested container, ${mode}`, () => {
		for (const row of ROWS)
			test(row.name, async ({ page }) => {
				const editor = new PluginsPage(page);
				await editor.gotoPlugins('admonitions');
				await editor.setPresentationMode(mode);
				await editor.loadContent(row.doc);
				await editor.clickBlockAtPath(row.start, row.startOffset ?? 0);
				await editor.shiftClickBlock(row.end, 2);
				await editor.waitForCrossBlock(true);

				await page.keyboard.press('ControlOrMeta+c');
				await editor.waitForClipboardContains(row.word, 5000);
				expect(await editor.readClipboard()).toBe(row.copy);
			});
	});
