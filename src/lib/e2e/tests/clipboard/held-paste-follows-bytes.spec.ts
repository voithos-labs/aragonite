import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { gotoReady } from '../../goto-ready';
import { edgeKey, extendKey, isMacOS } from '../../platform-keys';
import { wholeBlockInput } from '../../whole-block-input';
import { TABLE_THEN_FENCE, arriveAtBoundary } from '../selection/gap-caret-fixtures';
import { holdClipboardRead, releaseClipboardRead } from '../../clipboard-arm';
import {
	getCalls,
	gotoWithHook,
	pasteFiles,
	releaseImport,
	setResponses
} from './image-paste-harness';

// A paste whose clipboard arrives late (a host's image import, a menu's clipboard read) lands at
// the place it was made, through a write the host or the person makes meanwhile; only a write
// that replaced bytes at the place loses it.
// Requirements: `requirements/clipboard/held-paste-follows-bytes.md`.

const THREE = 'AB\n\nsecond\n\nthird\n';
const BREAK = 'above\n\n---\n\nbelow\n';

/** Where a paste is made: a range across three paragraphs, a gap caret, a rule focused whole. */
const PLACES: { name: string; doc: string; arrive: (editor: EditorPage) => Promise<void> }[] = [
	{
		name: 'a range across blocks',
		doc: THREE,
		arrive: async (editor) => {
			await editor.focusBlockEnd(0);
			await editor.page.keyboard.press('Shift+ArrowDown');
			await editor.page.keyboard.press('Shift+ArrowDown');
			await editor.page.keyboard.press(extendKey('lineStart'));
			await editor.waitForCrossBlock(true);
		}
	},
	{ name: 'a gap caret', doc: TABLE_THEN_FENCE, arrive: arriveAtBoundary },
	{
		name: 'a block focused whole',
		doc: BREAK,
		arrive: async (editor) => {
			await editor.focusBlockEnd(0);
			await editor.page.keyboard.press('ArrowDown');
			await expect(wholeBlockInput(editor.page.locator('.thematic-break-block'))).toBeFocused();
		}
	}
];

/** `[from, to, text]`: `replaced` at `needle` in `doc` written as `text`. */
const writeAt = (doc: string, needle: string, replaced: string, text: string) => {
	const from = doc.indexOf(needle);
	return [from, from + replaced.length, text] as const;
};

type Write = readonly [number, number, string];

/** The host's write of `text` over bytes `[from, to)`, with `more` changes in the same draft. */
async function hostWrite(editor: EditorPage, write: Write, ...more: Write[]) {
	expect(
		await editor.page.evaluate(([w, m]) => (window as any).__test.hostReplace(...w, ...m), [
			write,
			more
		] as const)
	).toBe(true);
}

/** The bytes an image pasted after `arrive` on `doc` leaves, with `during` run while the import
 *  waits; nothing records writes once it settled. */
async function pastedWhile(
	editor: EditorPage,
	doc: string,
	arrive: (editor: EditorPage) => Promise<void>,
	during: () => Promise<void>,
	answers = true
): Promise<string> {
	const { page } = editor;
	await editor.loadContent(doc);
	if (answers) {
		await page.evaluate(() => (window as any).__test.imagePaste.reset());
		await setResponses(page, [{ markdown: '![[held.png]]', hold: true }]);
	}
	await arrive(editor);
	await pasteFiles(page, [{ name: 'held.png', type: 'image/png' }]);
	await expect.poll(async () => (await getCalls(page)).length).toBe(1);
	await during();
	await releaseImport(page);
	await editor.waitForNoSourceMutation();
	expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
	return editor.bridge.getSource();
}

/** The bytes an image pasted at `place` leaves, with `write` (a needle, the text it replaces and
 *  what replaces it) committed by the host while the import runs. */
function pastedWith(
	editor: EditorPage,
	place: (typeof PLACES)[number],
	write: [string, string, string] | null
): Promise<string> {
	return pastedWhile(editor, place.doc, place.arrive, async () => {
		if (write) await hostWrite(editor, writeAt(place.doc, ...write));
	});
}

/** The bytes the block menu's `item`, picked at the caret `arrive` puts down, leaves when its
 *  clipboard read answers `text` (null: the read is refused) after `during`. */
async function menuPastedWhile(
	editor: EditorPage,
	doc: string,
	arrive: (editor: EditorPage) => Promise<void>,
	item: string,
	text: string | null,
	during: () => Promise<void> = async () => {}
): Promise<string> {
	const { page } = editor;
	await editor.loadContent(doc);
	await arrive(editor);
	await holdClipboardRead(page);
	await editor.openBlockMenuAtSelection();
	await page.getByRole('menuitem', { name: item, exact: true }).click();
	await during();
	if (text === null)
		await page.evaluate(() =>
			(window as any).__releaseClipboardRead(
				Promise.reject(new DOMException('', 'NotAllowedError'))
			)
		);
	else await releaseClipboardRead(page, text);
	await editor.waitForNoSourceMutation();
	expect(await page.evaluate(() => (window as any).__test.recordsWrites())).toBe(false);
	return editor.bridge.getSource();
}

const ALPHA = 'alpha beta\n';
const atOffset = (path: number[], offset: number) => (editor: EditorPage) =>
	editor.focusBlockAtPath(path, offset);

test.describe('a paste waiting on its clipboard', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	for (const place of PLACES) {
		test(`at ${place.name}, lands where it was made after a write above it`, async () => {
			const landed = await pastedWith(editor, place, null);
			expect(landed).toContain('held.png');
			const top = place.doc.slice(0, 2);
			expect(await pastedWith(editor, place, [top, '', 'top\n\n'])).toBe(`top\n\n${landed}`);
		});
	}

	test('over a range across blocks, lands over it after a write below it', async () => {
		const landed = await pastedWith(editor, PLACES[0], null);
		expect(await pastedWith(editor, PLACES[0], ['third', 'third', 'THIRD'])).toBe(
			landed.replace('third', 'THIRD')
		);
	});

	test('over a range across blocks, lands nothing after a write inside it', async () => {
		expect(await pastedWith(editor, PLACES[0], ['second', 'second', 'SECOND'])).toBe(
			'AB\n\nSECOND\n\nthird\n'
		);
	});

	test('at a caret, lands after a write above it in its own paragraph', async () => {
		const host = async () => hostWrite(editor, [0, 0, 'XX']);
		expect(await pastedWhile(editor, ALPHA, atOffset([0], 6), host)).toBe(
			'XXalpha ![[held.png]]beta\n'
		);
	});

	test('at a caret, lands where it was after the person types earlier in the paragraph', async () => {
		const typed = async () => {
			await editor.focusBlockAtPath([0], 2);
			await editor.page.keyboard.type('Q');
		};
		expect(await pastedWhile(editor, ALPHA, atOffset([0], 6), typed)).toBe(
			'alQpha ![[held.png]]beta\n'
		);
	});

	test('at a caret, lands one block lower after the person writes a line above', async () => {
		const typed = async () => {
			await editor.focusBlockEnd(0);
			await editor.page.keyboard.press('Enter');
			await editor.page.keyboard.type('new');
		};
		expect(await pastedWhile(editor, 'top line\n\nalpha beta\n', atOffset([1], 6), typed)).toBe(
			'top line\n\nnew\n\nalpha ![[held.png]]beta\n'
		);
	});

	test('over a selection in one block, replaces it after the person types before it', async () => {
		const select = async () => {
			await editor.focusBlockAtPath([0], 6);
			for (let i = 0; i < 3; i++) await editor.page.keyboard.press('Shift+ArrowRight');
		};
		const typed = async () => {
			await editor.focusBlockAtPath([0], 2);
			await editor.page.keyboard.type('Q');
		};
		expect(await pastedWhile(editor, 'alpha one two\n', select, typed)).toBe(
			'alQpha ![[held.png]] two\n'
		);
	});

	for (const [name, answer] of [
		['throws', { reject: true }],
		['answers null', { markdown: null }]
	] as const) {
		test(`at a caret, a hook that ${name} writes nothing and lets go of the place`, async () => {
			await setResponses(editor.page, [{ ...answer, hold: true }]);
			const doc = await pastedWhile(editor, ALPHA, atOffset([0], 6), async () => {}, false);
			expect(doc).toBe(ALPHA);
		});
	}

	// Mounted for the ledger: Enter in a list item is a structural write, which the probe could
	// not read in jsdom; the place follows the text it stood before.
	test('in a list item, lands at the start of the item Enter opened at its place', async () => {
		const enter = async () => editor.page.keyboard.press('Enter');
		expect(await pastedWhile(editor, '- alpha beta\n', atOffset([0, 0, 0], 6), enter)).toBe(
			'- alpha \n- ![[held.png]]beta\n'
		);
	});

	// A block written or removed exactly at a held boundary keeps the paste: text written there
	// lands in front of it, and a boundary stands while either block beside it does.
	const GAP = PLACES[1];
	const WHOLE = PLACES[2];
	const TABLE_AT = GAP.doc.indexOf('| a');
	const FENCE_AT = GAP.doc.indexOf('```');
	const BOUNDARY_ROWS: [
		string,
		(typeof PLACES)[number],
		[number, number, string],
		(l: string) => string
	][] = [
		[
			'a gap, a block written at the next block',
			GAP,
			[FENCE_AT, FENCE_AT, 'mid\n\n'],
			(l) => l.replace('![[held.png]]', 'mid\n\n![[held.png]]')
		],
		[
			'a gap, a block written at the table’s end',
			GAP,
			[FENCE_AT - 2, FENCE_AT - 2, '\n\nmid'],
			(l) => l.replace('![[held.png]]', 'mid\n\n![[held.png]]')
		],
		[
			'a gap, the next block removed',
			GAP,
			[FENCE_AT, GAP.doc.indexOf('tail'), ''],
			(l) => l.replace('```\ncode\n```\n\n', '')
		],
		[
			'a gap, the block before removed',
			GAP,
			[TABLE_AT, FENCE_AT, ''],
			(l) => l.slice(0, TABLE_AT) + l.slice(l.indexOf('![[held.png]]'))
		],
		[
			'a block focused whole, a block written at its end',
			WHOLE,
			[10, 10, '\n\nmid'],
			(l) => l.replace('---\n\n', '---\n\nmid\n\n')
		],
		[
			'a block focused whole, that block removed',
			WHOLE,
			[7, 12, ''],
			(l) => l.replace('---\n\n', '')
		]
	];
	for (const [name, place, write, expected] of BOUNDARY_ROWS) {
		test(`at ${name}, lands at the boundary`, async () => {
			const landed = await pastedWith(editor, place, null);
			const host = async () => hostWrite(editor, write);
			expect(await pastedWhile(editor, place.doc, place.arrive, host)).toBe(expected(landed));
		});
	}
});

test.describe('the block menu’s Paste waiting on its clipboard read', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test('at a caret, lands in its paragraph after a paragraph written above it', async () => {
		const host = async () => hostWrite(editor, [0, 0, 'top\n\n']);
		// macOS selects the word under a right-click, as Safari does, so the Paste replaces `beta`.
		expect(await menuPastedWhile(editor, ALPHA, atOffset([0], 6), 'Paste', 'PASTED', host)).toBe(
			isMacOS ? 'top\n\nalpha PASTED\n' : 'top\n\nalpha PASTEDbeta\n'
		);
	});

	test('over a selection, replaces it after a write before it', async () => {
		const select = async (e: EditorPage) => {
			await e.focusBlockAtPath([0], 6);
			for (let i = 0; i < 3; i++) await e.page.keyboard.press('Shift+ArrowRight');
		};
		const host = async () => hostWrite(editor, [0, 0, 'XX']);
		expect(await menuPastedWhile(editor, 'alpha one two\n', select, 'Paste', 'PASTED', host)).toBe(
			'XXalpha PASTED two\n'
		);
	});

	for (const [name, text] of [
		['refused', null],
		['empty', '']
	] as const) {
		test(`with its read ${name}, writes nothing`, async ({ page }) => {
			await page.evaluate(() => (window as any).__test.startEditOpCapture());
			expect(await menuPastedWhile(editor, ALPHA, atOffset([0], 6), 'Paste', text)).toBe(ALPHA);
			expect(await page.evaluate(() => (window as any).__test.stopEditOpCapture())).toEqual([]);
		});
	}

	test('Replace with clipboard replaces the block it was picked on after a block written above', async () => {
		const host = async () => hostWrite(editor, [7, 7, 'mid\n\n']);
		expect(
			await menuPastedWhile(editor, BREAK, PLACES[2].arrive, 'Replace with clipboard', 'NEW', host)
		).toBe('above\n\nmid\n\nNEW\n\nbelow\n');
	});

	test('Replace with clipboard writes nothing once its block was removed', async () => {
		const host = async () => hostWrite(editor, [7, 12, '']);
		expect(
			await menuPastedWhile(editor, BREAK, PLACES[2].arrive, 'Replace with clipboard', 'NEW', host)
		).toBe('above\n\nbelow\n');
	});
});

// The caret after a late landing: where the person left it once they acted while the paste waited
// (a key, a click, a host's insert they asked for), after the paste when they did nothing.
test.describe('the caret a paste that waited leaves', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	const caret = () =>
		editor.page.evaluate(() => {
			const s = (window as any).__test.getSelection();
			return s && `${s.focus.path.join()}@${s.focus.offset}`;
		});
	const keys =
		(...presses: string[]) =>
		async () => {
			for (const key of presses) await editor.page.keyboard.press(key);
		};

	const ROWS: [name: string, during: () => () => Promise<void>, bytes: string, at: string][] = [
		['nothing done: after the picture', () => async () => {}, 'alpha ![[held.png]]beta\n', '0@19'],
		[
			'the host’s draft write: after the picture',
			() => async () => hostWrite(editor, [0, 0, 'XX']),
			'XXalpha ![[held.png]]beta\n',
			'0@21'
		],
		[
			'a peer’s write: after the picture',
			() => async () => editor.page.evaluate(() => (window as any).__test.peerWrite(0, 0, 'XX')),
			'XXalpha ![[held.png]]beta\n',
			'0@21'
		],
		[
			'the host’s draft writing before and after it: after the picture',
			() => async () => hostWrite(editor, [0, 1, 'A'], [8, 10, 'TA']),
			'Alpha ![[held.png]]beTA\n',
			'0@19'
		],
		[
			'QQQ typed at it: after the QQQ, in front of the picture',
			() => async () => editor.page.keyboard.type('QQQ'),
			'alpha QQQ![[held.png]]beta\n',
			'0@9'
		],
		[
			'Backspace at it: where Backspace left it',
			() => keys('Backspace'),
			'alpha![[held.png]]beta\n',
			'0@5'
		],
		[
			'Enter at it: at the new paragraph’s start',
			() => keys('Enter'),
			'alpha \n\n![[held.png]]beta\n',
			'1@0'
		],
		[
			'a click earlier and Q: after the Q',
			() => async () => {
				await editor.focusBlockAtPath([0], 2);
				await editor.page.keyboard.type('Q');
			},
			'alQpha ![[held.png]]beta\n',
			'0@3'
		],
		[
			'a click after it and Z: after the Z, past the picture',
			() => async () => {
				await editor.focusBlockAtPath([0], 10);
				await editor.page.keyboard.type('Z');
			},
			'alpha ![[held.png]]betaZ\n',
			'0@24'
		],
		[
			'the host’s insertMarkdown at it: after the insert',
			() => async () => {
				await editor.page.evaluate(() => (window as any).__test.insertMarkdown('Z'));
			},
			'alpha Z![[held.png]]beta\n',
			'0@7'
		]
	];
	for (const [name, during, bytes, at] of ROWS) {
		test(`at a caret, with ${name}`, async () => {
			expect(await pastedWhile(editor, ALPHA, atOffset([0], 6), during())).toBe(bytes);
			expect(await caret()).toBe(at);
		});
	}

	test('at a caret, with a click into another block: the caret stays there', async () => {
		const click = async () => editor.focusBlockAtPath([1], 2);
		expect(await pastedWhile(editor, 'alpha beta\n\nother\n', atOffset([0], 6), click)).toBe(
			'alpha ![[held.png]]beta\n\nother\n'
		);
		expect(await caret()).toBe('1@2');
	});

	test('at a caret, with the person moved to a gap caret: the gap caret stays', async () => {
		const toGap = async () => arriveAtBoundary(editor);
		expect(await pastedWhile(editor, TABLE_THEN_FENCE, atOffset([0], 4), toGap)).toBe(
			TABLE_THEN_FENCE.replace('para', 'para![[held.png]]')
		);
		await editor.bridge.waitForGapCaret({ parentPath: [], index: 2 });
	});

	test('at a gap caret, with a host write elsewhere that clears it: after the picture', async () => {
		const host = async () => hostWrite(editor, [0, 0, 'top\n\n']);
		expect(await pastedWhile(editor, TABLE_THEN_FENCE, arriveAtBoundary, host)).toBe(
			`top\n\n${TABLE_THEN_FENCE.replace('```', '![[held.png]]\n\n```')}`
		);
		expect(await caret()).toBe('3@13');
	});

	test('at a caret, with a click on the page outside the editor: no caret comes back', async () => {
		const away = async () => editor.page.mouse.click(5, 5);
		expect(await pastedWhile(editor, ALPHA, atOffset([0], 6), away)).toBe(
			'alpha ![[held.png]]beta\n'
		);
		expect(await caret()).toBeNull();
	});

	test('at a caret, a refusal moves nothing', async () => {
		const removeAround = async () => {
			await editor.focusBlockAtPath([0], 4);
			for (let i = 0; i < 4; i++) await editor.page.keyboard.press('Shift+ArrowRight');
			await editor.page.keyboard.press('Backspace');
		};
		expect(await pastedWhile(editor, ALPHA, atOffset([0], 6), removeAround)).toBe('alphta\n');
		expect(await caret()).toBe('0@4');
	});
});

// Two pastes waiting at once: neither landing is the person's act, so with nothing done the caret
// ends after the last to land; typed between the two, it stays where it was typed.
test.describe('a picture and the menu’s Paste waiting together', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = await gotoWithHook(page);
	});

	// macOS selects the word under a right-click, as Safari does, so the Paste replaces `beta`.
	const ROWS: [first: 'picture' | 'read', typed: string, bytes: string, at: string][] = isMacOS
		? [
				['picture', '', 'alpha ![[held.png]]PASTED\n', '0@25'],
				['read', '', 'alpha ![[held.png]]PASTED\n', '0@19'],
				['picture', 'Z', 'alpha ![[held.png]]ZPASTED\n', '0@20']
			]
		: [
				['picture', '', 'alpha ![[held.png]]PASTEDbeta\n', '0@25'],
				['read', '', 'alpha PASTED![[held.png]]beta\n', '0@25'],
				['picture', 'Z', 'alpha ![[held.png]]ZPASTEDbeta\n', '0@20']
			];
	for (const [first, typed, bytes, at] of ROWS) {
		const name = `the ${first === 'picture' ? 'picture' : 'menu’s read'} released first`;
		test(`${name}${typed ? `, ${typed} typed between` : ''}: the caret at ${at}`, async ({
			page
		}) => {
			await editor.loadContent(ALPHA);
			await setResponses(page, [{ markdown: '![[held.png]]', hold: true }]);
			await editor.focusBlockAtPath([0], 6);
			await pasteFiles(page, [{ name: 'held.png', type: 'image/png' }]);
			await expect.poll(async () => (await getCalls(page)).length).toBe(1);
			await holdClipboardRead(page);
			await editor.openBlockMenuAtSelection();
			await page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
			const releases = [() => releaseImport(page), () => releaseClipboardRead(page, 'PASTED')];
			if (first === 'read') releases.reverse();
			await releases[0]();
			await editor.waitForNoSourceMutation();
			if (typed) await page.keyboard.type(typed);
			await releases[1]();
			await editor.waitForNoSourceMutation();
			expect(await editor.bridge.getSource()).toBe(bytes);
			const caret = await page.evaluate(() => (window as any).__test.getSelection()?.focus);
			expect(`${caret?.path.join()}@${caret?.offset}`).toBe(at);
		});
	}
});

test('over a range, with focus moved to a field outside the editor: focus stays there', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto('?imagePaste=on&header=on');
	const field = page.getByTestId('outside-title');
	const landed = await pastedWhile(editor, THREE, PLACES[0].arrive, () => field.click());
	expect(landed).toBe('AB![[held.png]]third\n');
	await expect(field).toBeFocused();
});

test('a host’s insert from its own focused button over a range lands the caret after it', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto('?insertToolbar=on');
	await editor.loadContent(THREE);
	await editor.focusBlockEnd(0);
	await page.keyboard.press('Shift+ArrowDown');
	await editor.waitForCrossBlock(true);
	// On the button as Tab leaves it, or a click on a host's button that takes focus.
	await page.getByTestId('insert-code').focus();
	await page.keyboard.press('Enter');
	await editor.waitForNoSourceMutation();
	expect(await editor.bridge.getSource()).toBe('AB\n\n```\n\n```\ncond\n\nthird\n');
	const caret = await page.evaluate(() => (window as any).__test.getSelection());
	expect(caret?.focus).toEqual({ path: [1], offset: 4 });
	await expect(editor.page.locator('.editor [contenteditable]:focus')).toHaveCount(1);
});

test('a picture pasted in one editor lands there while the person types in another', async ({
	page
}) => {
	await gotoReady(page, '/test/multi-editor');
	const [left, right] = [0, 1].map((i) => page.locator('.editor').nth(i));
	await left.locator('[contenteditable]').nth(1).click();
	await page.keyboard.press(edgeKey('lineEnd'));
	await pasteFiles(page, [{ name: 'held.png', type: 'image/png' }]);
	await right.locator('[contenteditable]').nth(1).click();
	await page.keyboard.press(edgeKey('lineEnd'));
	await page.keyboard.type('xy');
	await page.evaluate(() => (window as any).__releaseImport());
	await expect(left).toContainText('held.png');
	await page.keyboard.type('z');
	await expect(right).toContainText('Beta paragraphxyz');
	expect(await page.evaluate(() => (window as any).__recordsWrites())).toEqual([false, false]);
});
