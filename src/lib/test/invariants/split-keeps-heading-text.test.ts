// G1.432: a split never leaves a heading that had text as an empty heading above the cut.
// Miss-analysis: only the release's long run cuts four-character inputs, so no row held a first half
// whose text reads as the heading's closing `#`.
import { describe, expect, it } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { checkSplitKeepsHeadingText } from '#lib/invariants/split-keeps-heading-text.js';

const blocks = (raw: string) => parse(raw).children;

describe('G1.432 a split keeps a heading’s text', () => {
	it('reports an empty heading left above a heading that had text', () => {
		const [heading] = blocks('# **Bold** title\n');
		expect(checkSplitKeepsHeadingText(heading, blocks('# \n'))?.code).toBe(
			'split-keeps-heading-text'
		);
	});

	// [name, the block split, its first half]
	const KEPT: [string, string, string][] = [
		['a first half with text', '# **Bold** title\n', '# **B**\n'],
		['a heading moved down whole', '# **Bold** title\n', '\n'],
		['a heading that had no text', '#\n', '# \n'],
		['a `#` of the text that now closes the heading', '# #a\n', '# #\n'],
		['a paragraph', '**Bold** text\n', '\n']
	];
	for (const [name, before, first] of KEPT)
		it(`passes ${name}`, () => {
			expect(checkSplitKeepsHeadingText(blocks(before)[0], blocks(first))).toBeNull();
		});
});
