// @vitest-environment jsdom
// Line endings pasted at the text start of a block in a container leave each line they blank with
// its markers and no trailing space, the caret's own line too: what that many Enters leave, a
// quote two deep and a quote opening an item's first line included.
// Miss-analysis: the blank-marker rows pasted one ending, which takes another path than two or more,
// so no row read the caret's own line once a blank line came with it.
import { expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { pasted as pastedThenEnter, useClipboardEditors } from './paste-endings';

useClipboardEditors();

const typedAfter = async (marked: string, mode: PresentationMode, clip: string, enters = 0) =>
	(await pastedThenEnter(marked, mode, clip, enters)).typed;

const HOSTS = ['> ‸alpha\n\nAfter\n', '> > ‸alpha\n', '- > ‸alpha\n- after\n'];

for (const marked of HOSTS)
	for (const mode of ['source', 'live'] as PresentationMode[])
		for (const count of [1, 2, 3])
			it(`${count} ending(s) at ${JSON.stringify(marked)}, ${mode}`, async () => {
				expect(await typedAfter(marked, mode, '\n'.repeat(count))).toBe(
					await typedAfter(marked, mode, '', count)
				);
			});

it('three endings at a quote’s text start, spelled', async () => {
	expect(await typedAfter('> ‸alpha\n\nAfter\n', 'source', '\n\n\n')).toBe(
		'>\n>\n>\n> Zalpha\n\nAfter\n'
	);
});
