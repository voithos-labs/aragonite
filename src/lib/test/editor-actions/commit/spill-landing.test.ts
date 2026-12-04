// @vitest-environment jsdom
// Enter before a lazy line ends the paragraph that line continued, so the line leaves its container:
// the next letter still lands at that line's start, as it does when the line carries its `> `.
// Miss-analysis: every Enter row in a container had its next line prefixed, so no structural commit
// ever asked for a caret in a block the container's re-read moved out, and the caret fell to the
// container's first byte.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	pressKeyAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

/** Enter at `offset` of the leaf at `leaf`, then `q` wherever the caret went. */
async function enterThenType(
	source: string,
	leaf: number[],
	offset: number,
	mode: PresentationMode
) {
	const mounted = mountEditor({ source, presentationMode: mode });
	await pressKeyAt(mounted, leaf, offset, { key: 'Enter' });
	await mounted.settle();
	await pressHardwareKey(document.activeElement as HTMLElement, { key: 'q' });
	await mounted.settle();
	return mounted.source();
}

// Each lazy row beside its twin with the line prefixed: the same letter, at the line's start.
const ROWS: [name: string, source: string, leaf: number[], after: string][] = [
	['a quote', '> text\nlazy\n', [0, 0], '> text\n>\nqlazy\n'],
	['a quote, its line prefixed', '> text\n> lazy\n', [0, 0], '> text\n>\n> qlazy\n'],
	['a quote under a heading', '> # h\n> text\nlazy\n', [0, 1], '> # h\n> text\n>\nqlazy\n'],
	['two lazy lines', '> text\nlazy\nmore\n', [0, 0], '> text\n>\nqlazy\nmore\n'],
	[
		'a quote line after the lazy line',
		'> text\nlazy\n> more\n',
		[0, 0],
		'> text\n>\nqlazy\n> more\n'
	],
	[
		'two quotes deep',
		'> > # h\n> > text\n> lazy\n',
		[0, 0, 1],
		'> > # h\n> > text\n> >\n> qlazy\n'
	],
	[
		'two quotes deep, its line prefixed',
		'> > text\n> > lazy\n',
		[0, 0, 0],
		'> > text\n> >\n> > qlazy\n'
	],
	['a quote in a list item', '- > text\n  lazy\n', [0, 0, 0, 0], '- > text\n  >\n  qlazy\n']
];

describe('Enter before a lazy line, then a letter', () => {
	for (const mode of ['source', 'live'] as const) {
		it.each(ROWS)(`%s, ${mode}`, async (_name, source, leaf, after) => {
			expect(await enterThenType(source, leaf, 4, mode)).toBe(after);
		});
	}
});
