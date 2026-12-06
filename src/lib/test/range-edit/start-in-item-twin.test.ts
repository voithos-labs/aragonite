// @vitest-environment jsdom
// A range that starts on a list item's first block and takes every block in it keeps that item:
// the item stays as its emptied line, as the same range from a paragraph there leaves it, so a key,
// a paste, a break or a removal lands in it. Divider and table starts (no text) and code and math
// starts, each against its paragraph twin, by every gesture, then a letter, at the list's first, a
// middle and its last item, with and without some of the end item's text left, and in an item
// holding a second block.
// Miss-analysis: the twin rows started on text, which keeps its slot; no row started on a block
// with no text in an item, whose coverage counted the item whole and dropped its marker line, and
// none had a second block in that item, where the core counted the item as kept and took the next
// item's marker for its own.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { GESTURES, lettered } from './atom-start';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

const indented = (block: string) => block.replace(/\n/g, '\n  ');
const STARTS: Record<string, string> = {
	divider: '***',
	table: '| a | b |\n| - | - |\n| c | d |',
	code: '```\ncode\n```',
	math: '$$\nx^2\n$$'
};
const TWIN = 'para';

// `@` stands for the start block; the range runs from it to `⟧`.
const SHAPES: Record<string, string> = {
	'a middle item, the next item whole': '- a\n- ⟦@\n- # head⟧\n- last\n',
	'a middle item, some of the next left': '- a\n- ⟦@\n- pla⟧in\n- last\n',
	'the first item': '- ⟦@\n- # h⟧\n- last\n',
	'the last item': '- a\n- ⟦@\n- # h⟧\n',
	'a middle item holding more, the next item whole': '- a\n- ⟦@\n\n  more\n- # head⟧\n- last\n'
};

const twins = new Map<string, string>();

/** The paragraph twin of `marked` lettered after `gesture`: one mount per shape and gesture. */
async function twinOf(marked: string, gesture: (typeof GESTURES)[number]): Promise<string> {
	const key = `${marked}|${gesture}`;
	if (!twins.has(key)) {
		twins.set(key, await lettered(marked.replace('@', TWIN), 'source', gesture));
		await destroyMountedEditors();
	}
	return twins.get(key)!;
}

describe('a range from a list item’s first block answers as from a paragraph there', () => {
	for (const [start, block] of Object.entries(STARTS))
		for (const [shape, marked] of Object.entries(SHAPES))
			for (const gesture of GESTURES)
				it(`${start}, ${shape}, ${gesture}`, async () => {
					const twin = await twinOf(marked, gesture);
					const atom = marked.replace('@', indented(block));
					expect(await lettered(atom, 'source', gesture, start === 'table' ? 3 : undefined)).toBe(
						twin
					);
				});
	it('live mode and CRLF, a divider in a middle item', async () => {
		for (const [mode, eol] of [
			['live', '\n'],
			['source', '\r\n']
		] as const) {
			const marked = SHAPES['a middle item, the next item whole'].replace(/\n/g, eol);
			const twin = await lettered(marked.replace('@', TWIN), mode, 'type');
			await destroyMountedEditors();
			expect(await lettered(marked.replace('@', STARTS.divider), mode, 'type')).toBe(twin);
			await destroyMountedEditors();
		}
	});

	// Shift+Down from a divider lands here. Miss-analysis: every row ended past the next item's first
	// byte, so none met the end stepping back onto the divider and the item going emptied.
	for (const start of ['divider', 'table'])
		for (const gesture of GESTURES)
			it(`${start}, to the next item's first text byte, ${gesture}`, async () => {
				const marked = '- a\n- ⟦@\n- ⟧follow\n- last\n';
				const twin = await twinOf(marked, gesture);
				const atom = marked.replace('@', indented(STARTS[start]));
				expect(await lettered(atom, 'source', gesture, start === 'table' ? 3 : undefined)).toBe(
					twin
				);
			});

	// Miss-analysis: every row ended in text the start could take; none ended in a code block, which
	// takes no joined text and sent Backspace to the item above.
	it.each(['divider', 'code'])(
		'Backspace into a code block in the next item lands on the emptied %s item',
		async (start) => {
			const marked = `- a\n- ⟦${indented(STARTS[start])}\n- \`\`\`\n  co⟧de\n  \`\`\`\n- last\n`;
			const left = await lettered(marked, 'source', 'Delete');
			await destroyMountedEditors();
			expect(await lettered(marked, 'source', 'Backspace')).toBe(left);
		}
	);
});
