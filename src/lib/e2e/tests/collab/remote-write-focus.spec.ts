import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { clickInPlace } from '../../click-in-place';

// A write the person didn't make leaves the focus where they took it, and keeps what they left
// selected (requirements/collab/remote-write-focus.md).

type Side = 'a' | 'b';

const DOC = 'alpha one\n\nbeta two\n\ngamma three\n\n---\n\nlast\n';

const text = (page: Page, side: Side) =>
	page.evaluate((side) => (window as any).__test.text(side) as string, side);

/** The text `side` holds selected, `anchor` first, or null with nothing selected. */
const held = (page: Page, side: Side) =>
	page.evaluate((side) => {
		const editor = (window as any).__test.editor(side);
		const at = editor.selection;
		if (!at || at.empty) return null;
		return { text: editor.doc.text.slice(at.from, at.to), backward: at.head < at.anchor };
	}, side);

const painted = (page: Page) => page.getByTestId('editor-a').locator('.selection-overlay').count();

/** Where the focus is: an editor, the outside field, a field inside A, or the page. */
const focusIn = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		if (!el || el === document.body) return 'the page';
		if (el.closest('.search-bar, [role="search"]')) return "A's find field";
		return el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName;
	});

async function load(page: Page, doc = DOC): Promise<void> {
	await gotoReady(page, '/test/collab');
	await page.evaluate((doc) => (window as any).__test.source(doc), doc);
}

const point = (page: Page, side: Side, word: string, past = 0) =>
	page.evaluate(
		({ side, word, past }) => {
			const editor = (window as any).__test.editor(side);
			const box = editor.view.caretBoxAt(editor.doc.text.indexOf(word) + past);
			return { x: box.left + 1, y: box.top + box.height / 2 };
		},
		{ side, word, past }
	);

async function drag(page: Page, from: [string, number], to: [string, number]): Promise<void> {
	const [start, end] = [await point(page, 'a', ...from), await point(page, 'a', ...to)];
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(end.x, end.y, { steps: 6 });
	await page.mouse.up();
}

/** What the person selects in A before they leave it, and what is held then. */
const HOLDS = {
	forwards: {
		hold: (page: Page) => drag(page, ['pha one', 0], ['ta two', 0]),
		text: 'pha one\n\nbe',
		backward: false
	},
	backwards: {
		hold: (page: Page) => drag(page, ['ta two', 0], ['pha one', 0]),
		text: 'pha one\n\nbe',
		backward: true
	},
	'a divider whole': {
		hold: async (page: Page) => {
			const { x, y } = await point(page, 'a', 'last');
			await page.mouse.click(x, y);
			await page.evaluate(() => {
				const editor = (window as any).__test.editor('a');
				const from = editor.doc.text.indexOf('---');
				return editor.select({ anchor: from, head: from + 3 });
			});
		},
		text: '---',
		backward: false
	}
};

/** Where the person goes from A. */
const PLACES: Record<string, (page: Page) => Promise<unknown>> = {
	'editor-b': async (page) => {
		const { x, y } = await point(page, 'b', 'three');
		await page.mouse.click(x, y);
	},
	'outside-input': (page) => clickInPlace(page.getByTestId('outside-input')),
	'the page': (page) => page.evaluate(() => (document.activeElement as HTMLElement).blur()),
	"A's find field": (page) => page.keyboard.press('ControlOrMeta+f')
};

const peer = (page: Page, from: number, to: number, insert: string) =>
	page.evaluate((change) => (window as any).__test.peer('a', [change]) as undefined, {
		from,
		to,
		insert
	});

const settled = (page: Page) =>
	page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
	);

test('typing in one editor while the other holds a range lands every letter where it is typed', async ({
	page
}) => {
	await load(page);
	await HOLDS.forwards.hold(page);
	await PLACES['editor-b'](page);
	for (const key of 'xyz') {
		await page.keyboard.type(key);
		await expect.poll(() => text(page, 'a')).toContain(key);
	}
	const after = DOC.replace('three', 'xyzthree');
	expect([await text(page, 'a'), await text(page, 'b')]).toEqual([after, after]);
	expect(await held(page, 'a')).toEqual({ text: HOLDS.forwards.text, backward: false });
});

test.describe('a peer’s write into an editor the person left', () => {
	for (const [name, { hold, text: selected, backward }] of Object.entries(HOLDS)) {
		for (const [place, go] of Object.entries(PLACES)) {
			test(`held ${name}, the focus in ${place}: both stay`, async ({ page }) => {
				await load(page);
				await hold(page);
				await expect.poll(() => held(page, 'a')).toEqual({ text: selected, backward });
				await go(page);
				await expect.poll(() => focusIn(page)).toBe(place);
				const caret = () => page.evaluate(() => window.getSelection()?.rangeCount ?? 0);
				const before = [await painted(page), await caret()];
				expect(before[0]).toBeGreaterThan(0);

				await peer(page, 0, 0, 'Peer\n\n');
				await expect.poll(() => text(page, 'a')).toContain('Peer');
				await settled(page);

				expect(await focusIn(page)).toBe(place);
				expect(await held(page, 'a')).toEqual({ text: selected, backward });
				expect([await painted(page), await caret()]).toEqual(before);
			});
		}
	}

	// [the document, the held text's ends, the peer's writes in one task, the held text after]
	const WRITES: Record<
		string,
		[string, [string, number], [string, number], [number, number, string][], string]
	> = {
		'deletes the end of it': [DOC, ['pha', 0], ['ta two', 0], [[11, 14, '']], 'pha one\n\n'],
		'deletes its start, with text before it': [
			DOC,
			['pha', 0],
			['ta two', 0],
			[[0, 4, '']],
			'a one\n\nbe'
		],
		'writes twice in one task': [
			DOC,
			['pha', 0],
			['ta two', 0],
			[
				[0, 0, 'one\n\n'],
				[0, 0, 'two\n\n']
			],
			'pha one\n\nbe'
		],
		'adds an item above it in its list': [
			'1. ant\n2. bee\n3. cow\n',
			['ee', 0],
			['ow', 0],
			[[7, 7, '2. new\n']],
			'ee\n3. c'
		]
	};
	for (const [name, [doc, from, to, writes, after]] of Object.entries(WRITES)) {
		test(`one that ${name}: the rest stays held, and the focus`, async ({ page }) => {
			await load(page, doc);
			await drag(page, from, to);
			await PLACES['outside-input'](page);
			await page.evaluate((writes) => {
				for (const [from, to, insert] of writes)
					(window as any).__test.peer('a', [{ from, to, insert }]);
			}, writes);
			await settled(page);
			expect([await focusIn(page), await held(page, 'a')]).toEqual([
				'outside-input',
				{ text: after, backward: false }
			]);
			expect(await text(page, 'a')).toBe(await text(page, 'b'));
		});
	}

	test('one with a `load` right behind it leaves nothing selected in the new document', async ({
		page
	}) => {
		await load(page);
		await HOLDS.forwards.hold(page);
		await PLACES['outside-input'](page);
		await page.evaluate(() => {
			const { peer, source } = (window as any).__test;
			peer('a', [{ from: 0, to: 0, insert: 'Peer\n\n' }]);
			source('new one\n\nnew two\n\nnew three\n');
		});
		await settled(page);
		expect([await focusIn(page), await held(page, 'a')]).toEqual(['outside-input', null]);
	});

	test('a host’s draft with no caret leaves the focus and the range too', async ({ page }) => {
		await load(page);
		await HOLDS.forwards.hold(page);
		await PLACES['outside-input'](page);
		await page.evaluate(() =>
			(window as any).__test.editor('a').edit().replace({ from: 0, to: 0 }, 'Host ').commit()
		);
		await settled(page);
		expect(await focusIn(page)).toBe('outside-input');
		expect(await held(page, 'a')).toEqual({ text: HOLDS.forwards.text, backward: false });
	});

	test('a letter before a selected picture in its paragraph leaves the focus', async ({ page }) => {
		await load(page, 'see ![cat|80](/test-fixtures/sample.png) here\n\nlast\n');
		await clickInPlace(page.getByTestId('editor-a').locator('[data-image-widget]'));
		const { x, y } = await point(page, 'b', 'last');
		await page.mouse.click(x, y);
		await expect.poll(() => focusIn(page)).toBe('editor-b');
		await peer(page, 0, 0, 'P');
		await settled(page);
		expect(await focusIn(page)).toBe('editor-b');
		await page.keyboard.type('z');
		await expect.poll(() => text(page, 'b')).toContain('zlast');
	});

	for (const [next, block] of [
		['a paragraph', 'gamma three\n'],
		['a code block', '```\ngamma\n```\n'],
		['a divider', '---\n']
	]) {
		test(`one that deletes all of the held text, ${next} next, leaves nothing selected and the focus`, async ({
			page
		}) => {
			await load(page, `alpha one\n\nbeta two\n\n${block}`);
			await HOLDS.forwards.hold(page);
			await PLACES['outside-input'](page);
			await peer(page, 0, 'alpha one\n\nbeta two\n\n'.length, '');
			await expect.poll(() => text(page, 'a')).toBe(block);
			await settled(page);
			// Not `held`, which reads an empty range left behind as nothing too.
			const selection = () => page.evaluate(() => (window as any).__test.editor('a').selection);
			expect([await focusIn(page), await selection()]).toEqual(['outside-input', null]);
		});
	}

	test('a `load` leaves the focus', async ({ page }) => {
		await load(page);
		await HOLDS.forwards.hold(page);
		await PLACES['outside-input'](page);
		await page.evaluate(() => (window as any).__test.editor('a').load('new\n'));
		await settled(page);
		expect(await focusIn(page)).toBe('outside-input');
	});
});

test.describe('coming back to a range a write moved is as coming back to one nobody wrote near', () => {
	/** Holds a range, leaves for the field before A, maybe hears a peer, comes back and types. */
	async function cameBack(page: Page, wrote: boolean, back: () => Promise<unknown>) {
		await load(page);
		await HOLDS.forwards.hold(page);
		await PLACES['outside-input'](page);
		if (wrote) await peer(page, 0, 0, 'Peer\n\n');
		await settled(page);
		await back();
		await page.keyboard.type('Z');
		await expect.poll(() => text(page, 'a')).toContain('Z');
		return (await text(page, 'a')).replace('Peer\n\n', '');
	}
	test('by Tab: the next letter replaces it', async ({ page }) => {
		const back = () => page.keyboard.press('Tab');
		const alone = await cameBack(page, false, back);
		expect(await cameBack(page, true, back)).toBe(alone);
		expect(alone).toBe(DOC.replace('pha one\n\nbe', 'Z'));
	});

	test('by Tab after a peer deleted it all: an arrow moves the caret, as with nothing left there', async ({
		page
	}) => {
		const typed = async (wrote: boolean) => {
			await load(page, (wrote ? 'alpha one\n\nbeta two\n\n' : '') + 'gamma\n');
			if (wrote) await HOLDS.forwards.hold(page);
			await PLACES['outside-input'](page);
			if (wrote) await peer(page, 0, 'alpha one\n\nbeta two\n\n'.length, '');
			await settled(page);
			await page.keyboard.press('Tab');
			await page.keyboard.press('ArrowRight');
			await page.keyboard.type('Z');
			await expect.poll(() => text(page, 'a')).toContain('Z');
			return text(page, 'a');
		};
		expect([await typed(false), await typed(true)]).toEqual(['gZamma\n', 'gZamma\n']);
	});

	test('by a click: the letter lands where the click fell', async ({ page }) => {
		const back = async () => {
			const { x, y } = await point(page, 'a', 'gamma');
			await page.mouse.click(x, y);
		};
		const alone = await cameBack(page, false, back);
		expect(await cameBack(page, true, back)).toBe(alone);
		expect(alone).toBe(DOC.replace('gamma', 'Zgamma'));
	});
});

test.describe('controls', () => {
	test('with the focus in the editor a write keeps the range and the focus in it', async ({
		page
	}) => {
		await load(page);
		await HOLDS.forwards.hold(page);
		await peer(page, 0, 0, 'Peer\n\n');
		await settled(page);
		expect(await focusIn(page)).toBe('editor-a');
		await page.keyboard.type('Z');
		await expect.poll(() => text(page, 'a')).toBe('Peer\n\n' + DOC.replace('pha one\n\nbe', 'Z'));
	});

	test('a draft that names its caret puts it down, with one that names none right behind it', async ({
		page
	}) => {
		await load(page);
		await HOLDS.forwards.hold(page);
		await PLACES['outside-input'](page);
		await page.evaluate(() => {
			const a = (window as any).__test.editor('a');
			void a.edit().replace({ from: 0, to: 0 }, 'one ').commit({ caret: 4 });
			void a.edit().replace({ from: 0, to: 0 }, 'two ').commit();
		});
		await expect.poll(() => focusIn(page)).toBe('editor-a');
		await page.keyboard.type('Z');
		await expect.poll(() => text(page, 'a')).toBe('two one Z' + DOC);
	});

	for (const [name, to] of [
		['a caret alone', 0],
		['a range in one paragraph', 4]
	] as const) {
		test(`${name} left in the editor: the focus stays where the person went`, async ({ page }) => {
			await load(page);
			await drag(page, ['pha one', 0], ['pha one', to]);
			await PLACES['editor-b'](page);
			await peer(page, 0, 0, 'P');
			await settled(page);
			expect(await focusIn(page)).toBe('editor-b');
		});
	}
});
