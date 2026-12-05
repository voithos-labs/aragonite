import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { PluginsPage } from '../../plugins/helpers';
import { WORD_MODIFIER, extendKey, isMacOS } from '../../../platform-keys';
import type { EditorSelection, SelectionPoint } from '../../../../selection/primitives';

// A key over a range across blocks does what it does inside one block
// (requirements/selection/keyboard/same-key-as-one-block.md).

const DOC = 'one\n\ntwo words\n\nthree\n';
const at = (block: number, offset: number): SelectionPoint => ({ path: [block], offset });
// The twin: the same lines as one paragraph, where the browser answers a key at a column, since
// where a column lands on the line below depends on the fonts.
const TWIN = 'one\ntwo words\nthree\n';
const LINE_STARTS = [0, 4, 14];
/** Marks a row whose answer is the twin's, measured. */
const AS_TWIN = 'as the twin';
const ON_E = at(0, 2);
const THR_EE = at(2, 3);
const WORD_LEFT = `${WORD_MODIFIER}+Shift+ArrowLeft`;
const WORD_RIGHT = `${WORD_MODIFIER}+Shift+ArrowRight`;
// A word step right stops at the next word's start, or on a Mac at the end of the word it crosses.
const PAST_TWO = at(1, isMacOS ? 3 : 4);

interface Row {
	name: string;
	anchor: SelectionPoint;
	focus: SelectionPoint;
	/** Each Shift key and where the end goes. */
	ends: [string, SelectionPoint | typeof AS_TWIN][];
	/** Each plain key and the document after a typed `x`. */
	carets: [string, string | typeof AS_TWIN][];
}

const ROWS: Row[] = [
	{
		name: 'mid-text `two |words`',
		anchor: ON_E,
		focus: at(1, 4),
		ends: [
			['Shift+ArrowLeft', at(1, 3)],
			['Shift+ArrowRight', at(1, 5)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', AS_TWIN],
			[WORD_LEFT, at(1, 0)],
			[WORD_RIGHT, at(1, 9)]
		],
		carets: [
			['ArrowUp', 'onex\n\ntwo words\n\nthree\n'],
			['ArrowDown', AS_TWIN]
		]
	},
	{
		name: 'a block start `|two`',
		anchor: ON_E,
		focus: at(1, 0),
		ends: [
			['Shift+ArrowRight', at(1, 1)],
			[WORD_RIGHT, PAST_TWO],
			[extendKey('lineEnd'), at(1, 9)]
		],
		carets: [
			['ArrowUp', 'xone\n\ntwo words\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nxthree\n']
		]
	},
	{
		name: 'a block end `words|`',
		anchor: ON_E,
		focus: at(1, 9),
		ends: [
			['Shift+ArrowLeft', at(1, 8)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', at(2, 5)],
			[WORD_LEFT, at(1, 4)]
		],
		carets: []
	},
	{
		name: 'the last block start `|three`',
		anchor: ON_E,
		focus: at(2, 0),
		ends: [
			['Shift+ArrowRight', at(2, 1)],
			['Shift+ArrowDown', at(2, 5)],
			[WORD_RIGHT, at(2, 5)],
			[extendKey('lineEnd'), at(2, 5)]
		],
		carets: [
			['ArrowUp', 'one\n\nxtwo words\n\nthree\n'],
			['ArrowDown', 'one\n\ntwo words\n\nthree\n\nx\n']
		]
	},
	{
		name: 'the document end',
		anchor: ON_E,
		focus: at(2, 5),
		ends: [
			['Shift+ArrowLeft', at(2, 4)],
			['Shift+ArrowUp', AS_TWIN],
			[WORD_LEFT, at(2, 0)]
		],
		carets: [
			['ArrowUp', AS_TWIN],
			['ArrowDown', 'one\n\ntwo words\n\nthree\n\nx\n']
		]
	},
	{
		name: 'upward, `two |words`',
		anchor: THR_EE,
		focus: at(1, 4),
		ends: [
			['Shift+ArrowLeft', at(1, 3)],
			['Shift+ArrowRight', at(1, 5)],
			['Shift+ArrowUp', at(0, 3)],
			['Shift+ArrowDown', AS_TWIN]
		],
		carets: [['ArrowDown', AS_TWIN]]
	},
	{
		name: 'upward to the document start',
		anchor: THR_EE,
		focus: at(0, 0),
		ends: [
			['Shift+ArrowRight', at(0, 1)],
			[WORD_RIGHT, at(0, 3)]
		],
		carets: [
			['ArrowUp', 'xone\n\ntwo words\n\nthree\n'],
			['ArrowDown', 'one\n\nxtwo words\n\nthree\n']
		]
	},
	{
		name: 'upward, on the first line `o|ne`',
		anchor: THR_EE,
		focus: at(0, 1),
		ends: [],
		carets: [['ArrowUp', 'oxne\n\ntwo words\n\nthree\n']]
	}
];

async function select(editor: EditorPage, anchor: SelectionPoint, focus: SelectionPoint) {
	expect(await editor.bridge.setSelection({ anchor, focus })).toBe(true);
}

/** Where `key` puts the end, or the caret, over the twin from the same place, read back as a block
 *  and offset of `DOC`; `DOC` is loaded again after. */
async function twinAnswer(editor: EditorPage, row: Row, key: string): Promise<SelectionPoint> {
	const inTwin = (p: SelectionPoint) => ({ path: [0], offset: LINE_STARTS[p.path[0]] + p.offset });
	await editor.loadContent(TWIN);
	await select(editor, inTwin(row.anchor), inTwin(row.focus));
	const before = JSON.stringify(await editor.bridge.getSelection());
	const xs = await offsetXs(editor, [[0, 0, 19]]);
	const nativeBefore = await nativeSelection(editor);
	await editor.page.keyboard.press(key);
	await expect
		.poll(async () => JSON.stringify(await editor.bridge.getSelection()))
		.not.toBe(before);
	const { offset } = (await editor.bridge.getSelection())!.focus;
	probeTrace = `twin ${key}: before ${before} native ${nativeBefore}; after ${JSON.stringify(await editor.bridge.getSelection())} native ${await nativeSelection(editor)}; twin x ${xs}`;
	await editor.loadContent(DOC);
	probeTrace += `; doc x ${await offsetXs(editor, [
		[0, 0, 3],
		[1, 0, 9],
		[2, 0, 5]
	])}`;
	const block = LINE_STARTS.findLastIndex((start) => start <= offset);
	return at(block, offset - LINE_STARTS[block]);
}

// TEMPORARY macOS probe: the twin's selection and the caret x per offset, dropped before merge.
let probeTrace = '';

function nativeSelection(editor: EditorPage): Promise<string> {
	return editor.page.evaluate(() => {
		const s = getSelection();
		return s ? `${s.anchorOffset}->${s.focusOffset} ${s.type}` : 'none';
	});
}

function offsetXs(editor: EditorPage, spans: [number, number, number][]): Promise<string> {
	return editor.page.evaluate((spans) => {
		const t = (window as any).__test;
		return spans
			.map(([block, from, to]) => {
				const xs: string[] = [];
				for (let i = from; i <= to; i++) {
					const at = (t.rects.rangeRects([block], i, i) as DOMRect[])[0];
					const prev = i > 0 ? (t.rects.rangeRects([block], i - 1, i) as DOMRect[]).at(-1) : null;
					const x = at ? at.left : prev ? prev.right : null;
					const y = at ? at.top : prev ? prev.top : null;
					xs.push(x === null ? `${i}:-` : `${i}:${x.toFixed(1)}/${y!.toFixed(0)}`);
				}
				return `[${block}] ${xs.join(' ')}`;
			})
			.join(' | ');
	}, spans);
}

/** `DOC` with `x` typed at `point`. */
function typedAt(point: SelectionPoint): string {
	const lines = DOC.trimEnd().split('\n\n');
	const line = lines[point.path[0]];
	lines[point.path[0]] = `${line.slice(0, point.offset)}x${line.slice(point.offset)}`;
	return `${lines.join('\n\n')}\n`;
}

test.describe('a key over a range across blocks', () => {
	let editor: EditorPage;
	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.loadContent(DOC);
	});

	for (const row of ROWS) {
		for (const [key, end] of row.ends) {
			test(`end at ${row.name}: ${key} moves it as inside one block`, async ({ page }) => {
				if (end === AS_TWIN) {
					const twin = await twinAnswer(editor, row, key);
					await select(editor, row.anchor, row.focus);
					await page.keyboard.press(key);
					await expect
						.poll(() => editor.bridge.getSelection(), { message: probeTrace })
						.toEqual({ anchor: row.anchor, focus: twin });
					return;
				}
				await select(editor, row.anchor, row.focus);
				await page.keyboard.press(key);
				await expect
					.poll(() => editor.bridge.getSelection())
					.toEqual({ anchor: row.anchor, focus: end } satisfies EditorSelection);
			});
		}
		for (const [key, bytes] of row.carets) {
			test(`end at ${row.name}: ${key} collapses and moves a line`, async ({ page }) => {
				const expected = bytes === AS_TWIN ? typedAt(await twinAnswer(editor, row, key)) : bytes;
				await select(editor, row.anchor, row.focus);
				await page.keyboard.press(key);
				await editor.waitForCrossBlock(false);
				await editor.typeSlowly('x');
				try {
					await editor.bridge.waitForSourceEquals(expected);
				} catch (err) {
					throw new Error(`${probeTrace}\n${(err as Error).message}`, { cause: err });
				}
			});
		}
	}

	// The expected end is where the browser puts it over the same text as one paragraph, whose second
	// line starts at offset 4.
	const LONG = 'word '.repeat(60).trim();
	for (const key of ['Shift+ArrowDown', 'ArrowDown']) {
		test(`${key} from a wrapped block's first line stays in it, on its next line`, async ({
			page
		}) => {
			await editor.loadContent(`one\n${LONG}\nthree\n`);
			await select(editor, ON_E, at(0, 4 + 7));
			await page.keyboard.press(key);
			const twin = (await editor.bridge.getSelection())!.focus.offset - 4;
			expect(twin).toBeGreaterThan(LONG.indexOf(' ', 40));

			await editor.loadContent(`one\n\n${LONG}\n\nthree\n`);
			await select(editor, ON_E, at(1, 7));
			await page.keyboard.press(key);
			await expect
				.poll(async () => (await editor.bridge.getSelection())?.focus)
				.toEqual(at(1, twin));
		});
	}

	test('an end on a rule: Shift+Right takes the rule whole, then reaches the next block', async ({
		page
	}) => {
		await editor.loadContent('one\n\n---\n\nthree\n');
		await select(editor, ON_E, at(1, 0));
		await page.keyboard.press('Shift+ArrowRight');
		await expect
			.poll(() => editor.bridge.getSelection())
			.toEqual({ anchor: ON_E, focus: at(1, 3) });
		await page.keyboard.press('Shift+ArrowRight');
		await expect
			.poll(() => editor.bridge.getSelection())
			.toEqual({ anchor: ON_E, focus: at(2, 0) });
	});

	// A rule's one stop is its start, so from above it stays out of the range and from below it is in.
	test('Shift+ArrowUp onto a rule takes it whole, Shift+ArrowDown onto it leaves it standing', async () => {
		await editor.loadContent('one\n\n---\n\nthree\n');
		expect((await run(at(2, 2), 'Shift+ArrowUp', 2))[1]).toEqual(at(1, 0));
		const [, below] = await run(at(0, 2), 'ArrowDown', 2);
		const ends = await run(at(0, 2), 'Shift+ArrowDown', 3);
		expect(ends.slice(1)).toEqual([at(1, 0), below]);
	});

	for (const key of [extendKey('lineStart'), extendKey('lineEnd')]) {
		test(`a rule held whole stays held after ${key}`, async ({ page }) => {
			await editor.loadContent('one\n\n---\n\nthree\n');
			await editor.holdBlockWhole('.thematic-break-block');
			await page.keyboard.press(key);
			await editor.waitForCrossBlock(true);
			await editor.typeSlowly('m');
			await editor.bridge.waitForSourceEquals('one\n\nm\n\nthree\n');
		});
	}

	test('a range into a code block collapses into its body, never onto the fence', async ({
		page
	}) => {
		await editor.loadContent('one\n\n```\ncode\nmore\n```\n\nthree\n');
		await editor.focusBlock(0, 2);
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('ArrowRight');
		await editor.waitForCrossBlock(false);
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('one\n\n```\nxcode\nmore\n```\n\nthree\n');
	});

	// A focus on a cell steps by cell and row, so plain Down collapses to the range's end as before.
	test('an end on a table row: plain ArrowDown collapses to the end', async ({ page }) => {
		await editor.loadContent('one\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nthree\n');
		await editor.focusBlock(0, 2);
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		await editor.waitForCrossBlock(true);
		await page.keyboard.press('ArrowDown');
		await editor.waitForCrossBlock(false);
		await editor.typeSlowly('x');
		await editor.bridge.waitForSourceEquals('one\n\n| a | bx |\n| - | - |\n| 1 | 2 |\n\nthree\n');
	});

	/** The focus after each press of `key`, from a caret at `start`. */
	async function run(start: SelectionPoint, key: string, presses: number) {
		await editor.focusBlockAtPath(start.path, start.offset);
		const focuses: SelectionPoint[] = [];
		for (let i = 0; i < presses; i++) {
			const before = JSON.stringify(await editor.bridge.getSelection());
			await editor.page.keyboard.press(key);
			await expect
				.poll(async () => JSON.stringify(await editor.bridge.getSelection()))
				.not.toBe(before);
			focuses.push((await editor.bridge.getSelection())!.focus);
		}
		return focuses;
	}

	// The expected result is the caret's own run of vertical keys from the same place.
	// A range's first Shift+ArrowDown on a block's last line goes to the line's end, as the browser's.
	test('a run of Shift+ArrowDown keeps the column past a short line', async () => {
		await editor.loadContent(
			'alpha beta gamma\n\nab\n\nepsilon zeta eta\n\nxi\n\nomicron pi rho\n'
		);
		const caret = await run(at(0, 12), 'ArrowDown', 4);
		await editor.loadContent(
			'alpha beta gamma\n\nab\n\nepsilon zeta eta\n\nxi\n\nomicron pi rho\n'
		);
		expect((await run(at(0, 12), 'Shift+ArrowDown', 5)).slice(1)).toEqual(caret);
	});

	// The selection toolbar sits under a short line's end, over the next line the key aims at.
	test('Shift+ArrowDown from a short line steps onto the next line of its paragraph', async () => {
		const first = 'one long line here\n';
		await editor.loadContent(`${first}ab\nthree long line\n`);
		const [, twin] = await run(at(0, 10), 'Shift+ArrowDown', 2);
		await editor.loadContent(`${first}\nab\nthree long line\n\nlast line here\n`);
		const ends = await run(at(0, 10), 'Shift+ArrowDown', 3);
		expect(ends[2]).toEqual(at(1, twin.offset - first.length));
	});

	// The anchor's line is shorter than the column, so the end folds back into its block at the line's end.
	test('Shift+ArrowUp back into the anchor block, then Shift+ArrowDown, keeps the column', async () => {
		await editor.loadContent('ab\n\nthe middle line\n\nthree long line\n');
		const [middle] = await run(at(2, 12), 'ArrowUp', 1);
		await select(editor, at(0, 1), at(2, 12));
		for (const key of ['Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowDown'])
			await editor.page.keyboard.press(key);
		await expect.poll(async () => (await editor.bridge.getSelection())?.focus).toEqual(middle);
	});

	// Source mode paints the fences, which are lines the caret can reach but no stop of a range's end.
	test('Shift+ArrowDown and Up through a code block keep the column on its body lines', async () => {
		const doc =
			'one long line here\n\n```\ncode line long\nmore line long\n```\n\nthree long line here\n';
		await editor.setPresentationMode('source');
		await editor.loadContent(doc);
		const caretDown = await run(at(0, 14), 'ArrowDown', 2);
		const rangeDown = await run(at(0, 14), 'Shift+ArrowDown', 4);
		expect(rangeDown.slice(1, 3)).toEqual(caretDown);
		expect(rangeDown[3].path).toEqual([2]);

		await editor.loadContent(doc);
		const caretUp = await run(at(2, 14), 'ArrowUp', 2);
		const rangeUp = await run(at(2, 14), 'Shift+ArrowUp', 4);
		expect(rangeUp.slice(1, 3)).toEqual(caretUp);
		expect(rangeUp[3].path).toEqual([0]);
	});

	for (const [name, caret, key, end] of [
		['Shift+Right from the block above', at(0, 3), 'Shift+ArrowRight', at(1, 4)],
		['Shift+Left from the block below', at(2, 0), 'Shift+ArrowLeft', at(1, 13)]
	] as const) {
		test(`a caret's ${name} ends in a code block's body, never on its fence`, async ({ page }) => {
			await editor.loadContent('one\n\n```\ncode\nmore\n```\n\nthree\n');
			await editor.focusBlock(caret.path[0], caret.offset);
			await page.keyboard.press(key);
			await expect.poll(() => editor.bridge.getSelection()).toEqual({ anchor: caret, focus: end });
		});
	}
});

test('a range onto a closed details summary moves through the summary', async ({ page }) => {
	const editor = new PluginsPage(page);
	await editor.gotoPlugins('details');
	await editor.loadContent(
		'one\n\n<details>\n<summary>sum</summary>\n\nbody\n\n</details>\n\nthree\n'
	);
	await editor.focusBlock(0, 2);
	await page.keyboard.press('Shift+ArrowDown');
	await page.keyboard.press('Shift+ArrowDown');
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 0 } });
	await page.keyboard.press('Shift+ArrowRight');
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 1 } });
	await page.keyboard.press(extendKey('lineEnd'));
	await expect
		.poll(() => editor.bridge.getSelection())
		.toEqual({ anchor: ON_E, focus: { path: [1, 0], offset: 3 } });
});
