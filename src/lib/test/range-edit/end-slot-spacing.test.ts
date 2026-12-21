// @vitest-environment jsdom
// Miss-analysis: no row landed a block past a `:::` box's closing line where the box had a blank
// line over it; the core's own carets stop at the closing line's start, so only a gap or a block
// held whole at the box's end named the byte.
import { beforeEach, describe, expect, it } from 'vitest';
import { parseFixture as parse, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { directives } from '#lib/components/blocks/directive/directives.js';
import {
	documentBytes,
	placeAfterBlock,
	placeOfGap,
	type PastePlace
} from '#lib/selection/range-bytes.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { heldWhileUnchanged } from '#lib/testing/held-while-unchanged.js';
import { editRange, type Gesture } from '#lib/range-edit/edit-range.js';
import { checkHost } from './test-host';

const PICTURE = '![N](n.png)';

function bytesOf(source: string) {
	const doc = parse(source);
	const laid = measured(doc);
	return documentBytes({
		version: () => 0,
		doc: () => doc,
		source: () => source,
		measured: () => laid,
		vouch: () => true,
		hold: heldWhileUnchanged(() => source)
	});
}

/** The place each boundary route names at the end of the box, top-level block 0. */
const ROUTES: [name: string, place: (source: string) => PastePlace | null][] = [
	[
		'a gap at the box’s end slot',
		(source) => {
			const children = bytesOf(source).doc().children[0].children!.length;
			return placeOfGap(bytesOf(source), { parentPath: [0], index: children });
		}
	],
	[
		'a paste on the last child held whole',
		(source) => {
			const children = bytesOf(source).doc().children[0].children!.length;
			return placeAfterBlock(bytesOf(source), [0, children - 1]);
		}
	]
];

/** The picture pasted at `place`, or dropped there as a copy from the paragraph after the box. */
function landed(source: string, place: PastePlace, how: 'paste' | 'drop'): string {
	const { holds, parent } = place as Extract<PastePlace, { parent: unknown }>;
	const held = { holds, parent };
	const at = place.range.from;
	if (how === 'paste') {
		const gesture = { paste: PICTURE, plain: false, ...held } as Gesture;
		return editRange(source, place.range, gesture, 'live', checkHost()).source;
	}
	const from = source.lastIndexOf(PICTURE);
	const gesture = { drop: at, copy: true, ...held } as Gesture;
	const out = editRange(source, { from, to: from + PICTURE.length }, gesture, 'live', checkHost());
	return out.source;
}

describe('a block landed at a `:::` box’s end slot', () => {
	beforeEach(() => useFixturePlugins([directives]));

	// [the box, after the paragraph `![N](n.png)` below it; what the box holds once it landed]
	const BOXES: [name: string, box: string, want: string][] = [
		[
			'keeps the blank line the box had over its closing line',
			':::note T\n\none\n\n---\n\n:::\n',
			':::note T\n\none\n\n---\n\n![N](n.png)\n\n:::\n'
		],
		[
			'stays apart from a box closed flush under its last child, which stays flush',
			':::note T\n\none\n\n---\n:::\n',
			':::note T\n\none\n\n---\n\n![N](n.png)\n:::\n'
		]
	];
	for (const [route, place] of ROUTES)
		for (const how of ['paste', 'drop'] as const)
			for (const [name, box, want] of BOXES)
				it(`${how}, ${route}: ${name}`, () => {
					const source = `${box}\n${PICTURE}\n`;
					const at = place(source)!;
					expect(at.range.from).toBe(box.length);
					expect(landed(source, at, how)).toBe(`${want}\n${PICTURE}\n`);
				});
});
