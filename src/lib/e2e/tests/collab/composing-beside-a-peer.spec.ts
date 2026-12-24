import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { clickInPlace } from '../../click-in-place';
import { edgeKey } from '../../platform-keys';
import { skipUnlessSupported } from '../../browser-engine';
import { attachIme, type ImeDriver } from '../../simulation/ime';

// A word composed in editor B while a peer's writes reach B through `applyChanges`, on
// `/test/collab` (requirements/collab/composing-beside-a-peer.md). Composition runs through
// Chromium's CDP driver only.

type Change = { from: number; to: number; insert: string };
type Heard = { peer: boolean; changes: Change[] };

const WORD = 'かん';
const BASE = '# Notes\n\nAlpha paragraph\n\nBeta paragraph\n';
// The composing point: after "Alpha".
const POINT = BASE.indexOf('Alpha') + 'Alpha'.length;

const textOf = (page: Page, side: 'a' | 'b') =>
	page.evaluate((s) => (window as any).__test.text(s) as string, side);
const peer = (page: Page, change: Change) =>
	page.evaluate((c) => (window as any).__test.peer('b', [c]), change);
const heard = (page: Page) => page.evaluate(() => (window as any).__heard as Heard[]);

/** Loads `source` into both editors, records what B's host hears, and puts B's caret `offset`
 *  letters into the line that starts with `line`. */
async function caretIn(page: Page, source: string, line: string, offset: number): Promise<void> {
	await gotoReady(page, '/test/collab');
	await page.evaluate((s) => (window as any).__test.source(s), source);
	await page.evaluate(() => {
		const w = window as any;
		w.__heard = [];
		w.__test
			.editor('b')
			.on('edit', (e: { origin: unknown; changes: Change[] }) =>
				w.__heard.push({ peer: e.origin !== undefined, changes: e.changes })
			);
	});
	await clickInPlace(page.getByTestId('editor-b').getByText(line).first());
	await page.keyboard.press(edgeKey('lineStart'));
	for (let i = 0; i < offset; i++) await page.keyboard.press('ArrowRight');
}

async function composeAround(page: Page, write: () => Promise<unknown>): Promise<ImeDriver> {
	const ime = await attachIme(page);
	await ime.compose('か');
	await write();
	await ime.compose(WORD);
	await ime.commit(WORD);
	return ime;
}

const PLACES = {
	before: { at: BASE.indexOf('Alpha') + 2 },
	at: { at: POINT },
	after: { at: BASE.indexOf('paragraph') + 3 }
};
const INSERTS = ['X', 'XY', 'XXXXX'];

test.beforeEach(({ page }) => skipUnlessSupported(page, 'cdp'));

for (const [where, { at }] of Object.entries(PLACES)) {
	for (const insert of INSERTS) {
		test(`a ${insert.length}-letter peer insert ${where} the word mid-composition`, async ({
			page
		}) => {
			await caretIn(page, BASE, 'Alpha paragraph', 'Alpha'.length);
			await composeAround(page, () => peer(page, { from: at, to: at, insert }));
			const withPeer = BASE.slice(0, at) + insert + BASE.slice(at);
			// At a tie the peer's text goes first; otherwise the word stays at its own point.
			const point = at <= POINT ? POINT + insert.length : POINT;
			const expected = withPeer.slice(0, point) + WORD + withPeer.slice(point);
			await expect.poll(() => textOf(page, 'b')).toBe(expected);
			expect(await textOf(page, 'a')).toBe(expected);
			expect(await heard(page)).toEqual([
				{ peer: true, changes: [{ from: at, to: at, insert }] },
				{ peer: false, changes: [{ from: point, to: point, insert: WORD }] }
			]);
		});
	}
}

test('one undo takes back the word and leaves the peer text', async ({ page }) => {
	await caretIn(page, BASE, 'Alpha paragraph', 'Alpha'.length);
	await composeAround(page, () => peer(page, { from: 9, to: 9, insert: 'XY' }));
	const withPeer = BASE.slice(0, 9) + 'XY' + BASE.slice(9);
	await expect.poll(() => textOf(page, 'b')).toContain(WORD);
	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => textOf(page, 'b')).toBe(withPeer);
});

test('an aborted composition lets the waiting peer text land', async ({ page }) => {
	await caretIn(page, BASE, 'Alpha paragraph', 'Alpha'.length);
	const ime = await attachIme(page);
	await ime.compose('か');
	await peer(page, { from: 9, to: 9, insert: 'XY' });
	expect(await textOf(page, 'b')).toBe(BASE);
	await ime.abort();
	await expect.poll(() => textOf(page, 'b')).toBe(BASE.slice(0, 9) + 'XY' + BASE.slice(9));
});

test('control: a peer write into another block lands at once', async ({ page }) => {
	await caretIn(page, BASE, 'Alpha paragraph', 'Alpha'.length);
	const ime = await attachIme(page);
	await ime.compose('か');
	const at = BASE.indexOf('Beta');
	await peer(page, { from: at, to: at, insert: 'XY' });
	await expect.poll(() => textOf(page, 'b')).toContain('XYBeta');
	await ime.compose(WORD);
	await ime.commit(WORD);
	await expect.poll(() => textOf(page, 'b')).toContain(`Alpha${WORD} paragraph`);
});

// One row per host whose own write maps: a list item (nested), a table cell, a code block.
const HOSTS = [
	{
		name: 'a list item',
		source: '- one item\n- two item\n',
		line: 'two item',
		offset: 3,
		peerAt: 2
	},
	{
		name: 'a table cell',
		source: '| a | b |\n| - | - |\n| one | two |\n',
		line: 'two',
		offset: 3,
		peerAt: 22
	},
	{ name: 'a code block', source: '```\none\ntwo\n```\n', line: 'two', offset: 3, peerAt: 4 }
];

for (const host of HOSTS) {
	test(`in ${host.name}, a peer write earlier in the block waits for the word`, async ({
		page
	}) => {
		await caretIn(page, host.source, host.line, host.offset);
		const point = host.source.indexOf(host.line) + host.offset;
		await composeAround(page, () =>
			peer(page, { from: host.peerAt, to: host.peerAt, insert: 'XY' })
		);
		const withPeer = host.source.slice(0, host.peerAt) + 'XY' + host.source.slice(host.peerAt);
		const moved = point + 2;
		await expect
			.poll(() => textOf(page, 'b'))
			.toBe(withPeer.slice(0, moved) + WORD + withPeer.slice(moved));
	});
}
