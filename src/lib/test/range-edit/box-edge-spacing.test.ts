// @vitest-environment jsdom
// Miss-analysis: no row landed a block past a `:::` box's closing line where the box had a blank
// line over it, or in a box holding nothing; the core's own carets stop at the closing line's start,
// and the only empty boxes the rows drew had children.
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

/** The gap before child `index` of the block at `parentPath`, a title row counted. */
const gapAt = (source: string, parentPath: number[], index: number) =>
	placeOfGap(bytesOf(source), { parentPath, index });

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

describe('a block landed in a `:::` box that holds nothing', () => {
	beforeEach(() => useFixturePlugins([directives]));

	const SPACED = (box: string, ...blocks: string[]) => `${box}\n\n${blocks.join('\n\n')}\n\n:::\n`;
	// [the place, the box, its gap (a title row counted), what the box holds once it landed]
	const LANDINGS: [name: string, box: string, place: number, want: string][] = [
		['slot 0, over the blank line', ':::note T\n\n:::\n', 1, SPACED(':::note T', PICTURE)],
		['slot 0, untitled', ':::note\n\n:::\n', 1, SPACED(':::note', PICTURE)],
		['the one slot of a box with no child', ':::note T\n:::\n', 1, SPACED(':::note T', PICTURE)],
		['the one slot, untitled', ':::note\n:::\n', 1, SPACED(':::note', PICTURE)],
		['the end slot, past the blank line', ':::note T\n\n:::\n', 2, SPACED(':::note T', PICTURE)]
	];
	for (const how of ['paste', 'drop'] as const)
		for (const [name, box, index, want] of LANDINGS)
			it(`${how} at a gap, ${name}`, () => {
				const source = `${box}\n${PICTURE}\n`;
				expect(landed(source, gapAt(source, [0], index)!, how)).toBe(`${want}\n${PICTURE}\n`);
			});

	it('two pictures pasted at slot 0', () => {
		const source = ':::note T\n\n:::\n';
		expect(pasted(source, gapAt(source, [0], 1)!, `${PICTURE}\n\n${PICTURE}`)).toBe(
			SPACED(':::note T', PICTURE, PICTURE)
		);
	});

	it('a paste on its blank line held whole', () => {
		const source = `:::note T\n\n:::\n\n${PICTURE}\n`;
		const at = placeAfterBlock(bytesOf(source), [0, 1])!;
		expect(landed(source, at, 'paste')).toBe(`${SPACED(':::note T', PICTURE)}\n${PICTURE}\n`);
	});

	it('a paste at a caret on an empty line no block holds', () => {
		const gesture = { paste: PICTURE, plain: false, holds: 'text' } as Gesture;
		const out = editRange(
			':::note T\n\n\n:::\n',
			{ from: 10, to: 10 },
			gesture,
			'live',
			checkHost()
		);
		expect(out.source).toBe(SPACED(':::note T', PICTURE));
	});

	it('keeps the document’s own line endings', () => {
		const source = ':::note T\r\n\r\n:::\r\n';
		expect(pasted(source, gapAt(source, [0], 1)!, PICTURE)).toBe(
			`:::note T\r\n\r\n${PICTURE}\r\n\r\n:::\r\n`
		);
	});

	// [the control, the source, the parent, the place, what it leaves]: spacing a block already had.
	const CONTROLS: [name: string, source: string, parent: number[], index: number, want: string][] =
		[
			['a quote holding nothing', '>\n', [0], 0, `> ${PICTURE}\n`],
			['a list item holding nothing', '- \n', [0, 0], 0, `- ${PICTURE}\n`],
			['a top-level gap', 'a\n\nb\n', [], 1, `a\n\n${PICTURE}\n\nb\n`],
			[
				'slot 0 of a box with a child flush under its title',
				':::note T\none\n:::\n',
				[0],
				1,
				`:::note T\n${PICTURE}\n\none\n:::\n`
			],
			[
				'the end slot of a box with a child flush over its close',
				':::note T\none\n:::\n',
				[0],
				2,
				`:::note T\none\n\n${PICTURE}\n:::\n`
			],
			[
				'slot 0 of a spaced box with a child',
				':::note T\n\none\n\n:::\n',
				[0],
				1,
				`:::note T\n\n${PICTURE}\n\none\n\n:::\n`
			]
		];
	for (const [name, source, parent, index, want] of CONTROLS)
		it(`leaves alone ${name}`, () => {
			expect(pasted(source, gapAt(source, parent, index)!, PICTURE)).toBe(want);
		});
});

/** `clip` pasted at `place`. */
function pasted(source: string, place: PastePlace, clip: string): string {
	const { holds, parent } = place as Extract<PastePlace, { parent: unknown }>;
	const gesture = { paste: clip, plain: false, holds, parent } as Gesture;
	return editRange(source, place.range, gesture, 'live', checkHost()).source;
}
