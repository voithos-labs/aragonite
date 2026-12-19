// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseInline } from '#lib/core/inline/index.js';
import { resolveEdgeDeletion } from '#lib/components/blocks/text/construct-edge-delete.js';
import type { DeleteDirection } from '#lib/browser/input.js';

import { screenVisibility } from '#lib/core/inline/visibility.js';
import { makeBlockNode, type BlockKind } from '#lib/core/nodes.js';
import { topLevelStore } from '#lib/test/harness/fixture-grammar.js';

// The bytes a destructive key at a hidden delimiter run produces in live mode: a key must never
// leave a delimiter on screen, and a pair the cut empties must not survive as invisible `****`.

function del(
	display: string,
	caret: number,
	direction: DeleteDirection = 'backward',
	chromePaints = false,
	content = { start: 0, end: display.length }
) {
	return resolveEdgeDeletion({
		display,
		asWritten: (text) => text,
		content,
		caret,
		direction,
		screen: screenVisibility('live', { chromePaints }),
		inlines: parseInline(display, content.start, content.end),
		store: storeOf('paragraph', display)
	});
}

/** The same keypress in a table cell, whose text the caller stores as cell bytes. */
function delInCell(display: string, caret: number, direction: DeleteDirection = 'backward') {
	return resolveEdgeDeletion({
		display,
		asWritten: (text) => text,
		content: { start: 0, end: display.length },
		caret,
		direction,
		screen: screenVisibility('live', { chromePaints: false }),
		inlines: parseInline(display, 0, display.length),
		store: storeOf('tableCell', display)
	});
}

const storeOf = (kind: BlockKind, raw: string) =>
	topLevelStore(makeBlockNode({ kind, leadingTrivia: '', raw }));

// `Some **bold** text`: strong [5,13), `bold` [7,11).
describe('a press past a hidden run takes the content character, never a delimiter', () => {
	const BOLD = 'Some **bold** text';

	it('deletes the last content byte from the far side of the trailing run', () => {
		expect(del(BOLD, 13)).toEqual({ raw: 'Some **bol** text', caret: 10 });
	});

	it('deletes the first content byte from the near side of the leading run', () => {
		expect(del(BOLD, 5, 'forward')).toEqual({
			raw: 'Some **old** text',
			caret: 5
		});
	});

	// Measured: Chromium takes the neighbouring hidden span along with the character, so a key at
	// the content edge belongs here even though the character it deletes is the obvious one.
	it('claims the content edge, where native takes the hidden run with the byte', () => {
		expect(del(BOLD, 11)).toEqual({ raw: 'Some **bol** text', caret: 10 });
		expect(del(BOLD, 7, 'forward')).toEqual({
			raw: 'Some **old** text',
			caret: 7
		});
	});

	// Away from every run the browser is right and keeps the key, grapheme and IME behavior
	// included.
	it('declines where no hidden run touches the cut', () => {
		expect(del(BOLD, 9)).toBeNull();
		expect(del(BOLD, 9, 'forward')).toBeNull();
		expect(del('abc', 2)).toBeNull();
		expect(del('abc', 1, 'forward')).toBeNull();
	});

	// The browser takes the run beside the byte it deletes, not beside the caret, so the last
	// content character at either end is already destructive; each shape was measured in Chromium.
	it.each([
		['strong, first content byte', 'Some **bold** text', 8, 'backward', 'Some **old** text', 7],
		['strong, last content byte', 'Some **bold** text', 10, 'forward', 'Some **bol** text', 10],
		['code, first content byte', 'a `xy` b', 4, 'backward', 'a `y` b', 3],
		['code, last content byte', 'a `xy` b', 4, 'forward', 'a `x` b', 4],
		['link, first content byte', 'zz [text](u) yy', 5, 'backward', 'zz [ext](u) yy', 4],
		['link, last content byte', 'zz [text](u) yy', 7, 'forward', 'zz [tex](u) yy', 7]
	])('claims %s', (_case, display, caret, direction, raw, after) => {
		expect(del(display, caret, direction as DeleteDirection)).toEqual({
			raw,
			caret: after
		});
	});

	// A key it does take beside a run still cuts whole characters: half a surrogate pair is
	// not one, and the browser is not the one deciding.
	it('takes an astral character whole', () => {
		expect(del('**b**👍', 5, 'forward')).toEqual({ raw: '**b**', caret: 5 });
	});

	// Nothing on the content side of the caret: the key belongs to the block merge.
	it('declines with only delimiters between the caret and the block edge', () => {
		expect(del('**bold**', 2)).toBeNull();
		expect(del('**bold**', 6, 'forward')).toBeNull();
	});

	// The block's structural bytes are not content, so no key may reach them.
	it('declines past the content range', () => {
		expect(del('## **b** x', 3, 'backward', false, { start: 3, end: 10 })).toBeNull();
	});
});

// A block whose markers stand over nothing shows them (live-mode.md § 4.1), so no run is hidden.
// Miss-analysis: every case ran on blocks with content, so none asked if a construct was visible.
describe('painted chrome leaves the press to the browser', () => {
	it('declines at both ends of a link with no text', () => {
		expect(del('[](u)', 5, 'backward', true)).toBeNull();
		expect(del('[](u)', 0, 'forward', true)).toBeNull();
	});

	// The block's own prefix is drawn beside the construct's, so the block is content-empty while
	// nothing about the inline nodes says so: that fact is the block's and can only be passed in.
	it('declines where a block prefix paints beside the construct', () => {
		expect(del('# [](u)', 7, 'backward', true, { start: 2, end: 7 })).toBeNull();
	});

	// The same keys while the markers are hidden still belong here: that one fact separates them.
	it('still claims them where the block holds content behind its chrome', () => {
		expect(del('[](u)', 5)).toEqual({ raw: '', caret: 0 });
		expect(del('[](u)', 0, 'forward')).toEqual({ raw: '', caret: 0 });
	});
});

describe('a press that empties a run', () => {
	// A run a chord writes keeps its delimiters, shown, with the caret between them.
	it.each([
		['strong', '**b** tail', 3, '**** tail', 2],
		['emphasis', '*b* tail', 2, '** tail', 1],
		['inlineCode', '`b` tail', 2, '`` tail', 1]
	])('%s leaves its pair with the caret inside', (_kind, display, caret, raw, inside) => {
		expect(del(display as string, caret as number)).toEqual({
			raw,
			caret: inside,
			pair: { start: 0, end: 2 * (inside as number) }
		});
	});

	it('leaves the pair the same way forward', () => {
		expect(del('**b** tail', 2, 'forward')).toMatchObject({ raw: '**** tail', caret: 2 });
	});

	// No chord types into an emptied link again, so its brackets would show for nothing.
	it('takes a link whole with its last character', () => {
		expect(del('[b](u) tail', 2)).toEqual({ raw: ' tail', caret: 0 });
	});

	// `***x***`: emphasis [0,7) around strong [1,6). Both empty at once, and a pair inside a pair
	// shows as one run of stars, so the cut grows outward until nothing encloses nothing.
	it('takes nested runs emptied by one press, innermost outward', () => {
		expect(del('***x***', 4)).toEqual({ raw: '', caret: 0 });
	});

	// Shown, the pair would read as a tilde fence or a divider, so it goes as its text does.
	it.each([
		['~~b~~ tail', 3, ' tail'],
		['**b**', 3, '']
	])('takes the pair of %j where it would change the block', (display, caret, raw) => {
		expect(del(display, caret)).toEqual({ raw, caret: 0 });
	});

	// An empty alt is still an image, so the cut takes the character and stops. No user gesture
	// reaches this: live mode draws an image as a widget, whose branch takes this caret first.
	it('leaves a construct that stays itself when emptied', () => {
		expect(del('![a](u)', 7)).toEqual({ raw: '![](u)', caret: 2 });
	});
});

// `escape` and `hardLineBreak` are hidden runs with no content of their own: the user sees one
// character, and the bytes that produce it have no separate meaning.
describe('an atomic hidden run deletes as one unit', () => {
	it('takes both bytes of an escape from either side', () => {
		expect(del('a \\* b', 4)).toEqual({ raw: 'a  b', caret: 2 });
		expect(del('a \\* b', 2, 'forward')).toEqual({ raw: 'a  b', caret: 2 });
	});

	it('takes a backslash hard break with its line ending', () => {
		expect(del('a\\\nb', 3)).toEqual({ raw: 'ab', caret: 1 });
	});

	it('takes a trailing-space hard break as one unit', () => {
		expect(del('a  \nb', 4)).toEqual({ raw: 'ab', caret: 1 });
	});
});

// An autolink's text is its URL, so a key in it takes one character, as in any word; in the angle
// form the brackets are the hidden runs. `See <https://x.y> here`: brackets at 4 and 16.
describe("an autolink's text deletes a character at a time", () => {
	const ANGLE = 'See <https://x.y> here';

	it('takes the last letter from the caret before the hidden closer, in prose and a cell', () => {
		const one = { raw: 'See <https://x.> here', caret: 15 };
		expect(del(ANGLE, 16)).toEqual(one);
		expect(delInCell(ANGLE, 16)).toEqual(one);
	});

	it('leaves a key with no hidden run beside it to the browser', () => {
		expect(del(ANGLE, 10, 'forward')).toBeNull();
		expect(del(ANGLE, 10)).toBeNull();
		expect(del('See https://x.y here', 15)).toBeNull();
	});

	// `<ab:>` less its colon is `<ab>`, an HTML tag, and no cut reads back as one letter fewer.
	it('takes the autolink whole where every cut would unmake it', () => {
		expect(del('a <ab:> b', 6)).toEqual({ raw: 'a  b', caret: 2 });
	});

	// Only the construct the cut aimed into goes whole; a failed cut elsewhere writes nothing.
	it('leaves an autolink alone when a cut beside another construct fails', () => {
		expect(del('**a *b*** z <https://x.y>', 6)).toEqual({ swallow: true });
	});
});

// `**a *b***` emptied of `b` is `**a **`, whose stars render literally, and the browser's own
// delete wrecks both constructs, so taking nothing is the only answer that hides the markers.
describe('a rewrite the parser would not read back takes nothing', () => {
	it('swallows where dropping the pair would surface its delimiters', () => {
		expect(del('**a *b*** z', 6)).toEqual({ swallow: true });
	});

	// Deleting the space between two bold words leaves `**a****b**`, which renders `a****b`, so
	// the cut widens through the flanking runs and joins the two words into one bold span.
	it('widens the cut through the flanking runs where that reads back', () => {
		expect(del('**a** **b**', 3, 'forward')).toEqual({
			raw: '**ab**',
			caret: 3
		});
	});

	// The same widening on a shape with no safe reading at all still writes nothing: `*b* c**`
	// shows the stars just as `** *b* c**` does.
	it('swallows when neither the cut nor the widened cut reads back', () => {
		expect(del('**a *b* c**', 3)).toEqual({ swallow: true });
	});

	// Writing nothing still consumes the key, so it must not spread past the keys handled here:
	// with no run beside the cut the browser is right and the key is not ours to take.
	it('still declines a press it does not own', () => {
		expect(del('**a *b*** z', 11)).toBeNull();
	});
});

// Only the candidate order keeps the join case from writing a four-star run nothing on screen
// explains, so this suite states the rule itself and fails if that order changes.
describe('no accepted rewrite grows a delimiter run', () => {
	const CORPUS = [
		'Some **bold** text',
		'**b** tail',
		'a \\* b',
		'first line\\\nsecond line',
		'**a *b* c**',
		'**a** **b**',
		'*a* *b*',
		'~~a~~ ~~b~~',
		'`a` `b`',
		'a `xy` b',
		'zz [text](u) yy',
		'***x*** y',
		'x *a* *b* y',
		'a **b** `c` [d](e) f'
	];

	const longestRun = (raw: string, char: string): number =>
		Math.max(0, ...[...raw.matchAll(new RegExp(`\\${char}+`, 'g'))].map((m) => m[0].length));

	it('over every claimed press in the corpus', () => {
		const grown: string[] = [];
		for (const display of CORPUS) {
			for (let caret = 0; caret <= display.length; caret++) {
				for (const direction of ['backward', 'forward'] as const) {
					const answer = del(display, caret, direction);
					// A pair left on screen is the run's own delimiters, which the screen explains.
					if (!answer || 'swallow' in answer || answer.pair) continue;
					for (const char of ['*', '~', '`']) {
						if (longestRun(answer.raw, char) > longestRun(display, char)) {
							grown.push(`${display} @${caret} ${direction} → ${answer.raw}`);
						}
					}
				}
			}
		}
		expect(grown).toEqual([]);
	});
});

// `[](u)` is a link with no content, `![a](u)` a widget with some: a per-kind rule swaps them.
// Miss-analysis: no case told a per-node read from a per-kind one, so `contentModel` passed for it.
describe('the whole-construct branch reads the node, not the kind', () => {
	it('takes a content-empty link whole, though its kind normally encloses content', () => {
		expect(del('A [](u) B', 7)).toEqual({ raw: 'A  B', caret: 2 });
	});

	// This module's own rule, not a gesture a user can make: live mode draws the image as an
	// atomic widget the widget branch takes first. A per-kind `atomic` would delete the picture.
	it('takes one alt character out of an image, whose alt is content', () => {
		expect(del('A ![a](u) B', 9)).toEqual({ raw: 'A ![](u) B', caret: 4 });
	});
});

// A candidate is stored as one prose block, so it is read back as a block before it is written.
// Miss-analysis: cases read results back as inline text, so none saw one reparse as another block.
describe('a candidate that re-reads as another block is not written', () => {
	// `~~[](u)~~a`: the `~~` runs are literal text, so taking the childless link whole pushes them
	// together into `~~~~a`, a tilde fence, which then swallows every block below it.
	it('refuses a cut that abuts two runs into a fence opener', () => {
		expect(del('~~[](u)~~a', 2, 'forward')).toEqual({ swallow: true });
	});

	it('still takes the same construct where the abutted bytes stay one paragraph', () => {
		expect(del('~~[](u)~~ x', 2, 'forward')).toEqual({
			raw: ' x',
			caret: 0
		});
	});

	// A cell's text is stored as cell bytes, so it is read back as a cell; reading it as a block
	// would refuse every cell that starts like a container marker and leave the key to the browser.
	it.each(['- **a** b', '> **a** b', '1. **a** b', '    **a** b'])(
		'rewrites in a cell whose text opens like %j',
		(cell) => {
			expect(delInCell(cell, cell.length - 2)).not.toBeNull();
			expect(delInCell(cell, cell.length - 2)).not.toEqual({ swallow: true });
		}
	);

	it('a block surface still refuses those bytes, since a block is what it installs', () => {
		expect(del('- **a** b', 7)).toBeNull();
	});
});
