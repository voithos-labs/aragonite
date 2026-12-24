import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { clickInPlace } from '../../click-in-place';
import { edgeKey } from '../../platform-keys';
import { findInput, count } from '../search/helpers';
import { gotoPageScroll, settleFrames } from './vr-helpers';

// A host's write lands in a document the reader is scrolled into, through the call a host makes
// (requirements/perf/vr-unauthored-write.md). Each row reads the block at the top of the view
// before the write and finds it again after.

interface Fixture {
	name: string;
	host: boolean;
	blocks: number;
	windowed: boolean;
}

const FIXTURES: Fixture[] = [
	{ name: 'self, windowed', host: false, blocks: 300, windowed: true },
	{ name: 'self, all mounted', host: false, blocks: 50, windowed: false },
	{ name: 'host, windowed', host: true, blocks: 300, windowed: true },
	{ name: 'host, all mounted', host: true, blocks: 50, windowed: false }
];

// Uneven, so a hold that slips onto a neighbour shows as a jump of that neighbour's height.
const paragraph = (i: number) =>
	`Paragraph ${i} ${'lorem ipsum dolor sit amet '.repeat(1 + (i % 5) * 3)}end`;
const documentOf = (blocks: number) =>
	Array.from({ length: blocks }, (_, i) => paragraph(i)).join('\n\n') + '\n';
const inserted = (n: number) =>
	Array.from({ length: n }, (_, j) => `Inserted ${j} ${'new words '.repeat(1 + (j % 4) * 4)}`).join(
		'\n\n'
	) + '\n\n';

const BLOCKS_ABOVE = 6;
// Far enough down that the find bar's match scrolls the view, short of the document's end.
const MATCH_AT = 0.7;

/** Where a block sits below the top of what the reader sees, by the label it starts with. */
type Line = { index: number; y: number };

async function settle(page: Page): Promise<void> {
	await settleFrames(page);
	// Layout settling: a block put in mounts, then measures a frame after its size watch starts.
	await page.waitForTimeout(150);
	await settleFrames(page);
}

function scrollTo(page: Page, top: number): Promise<void> {
	return page.evaluate((top) => {
		const root = document.querySelector('.editor') as HTMLElement;
		if (root.dataset.scrollMode === 'host') window.scrollTo(0, top);
		else root.scrollTop = top;
	}, top);
}

function scrollTopNow(page: Page): Promise<number> {
	return page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		return root.dataset.scrollMode === 'host' ? window.scrollY : root.scrollTop;
	});
}

/** The view's top and bottom in viewport pixels: the editor's box in self mode, the window's in
 *  host mode. */
function viewBand(page: Page): Promise<{ top: number; bottom: number; height: number }> {
	return page.evaluate(() => {
		const root = document.querySelector('.editor') as HTMLElement;
		if (root.dataset.scrollMode === 'host') {
			return { top: 0, bottom: window.innerHeight, height: document.documentElement.scrollHeight };
		}
		const top = root.getBoundingClientRect().top + root.clientTop;
		return { top, bottom: top + root.clientHeight, height: root.scrollHeight };
	});
}

/** The first top-level block with any of it below the view's top. */
async function topLine(page: Page): Promise<Line> {
	const band = await viewBand(page);
	const line = await page.evaluate((top) => {
		for (const el of document.querySelectorAll<HTMLElement>('.editor [data-block-path]')) {
			const path = JSON.parse(el.dataset.blockPath!) as number[];
			const r = el.getBoundingClientRect();
			if (path.length !== 1 || r.bottom <= top || r.height === 0) continue;
			const label = /^Paragraph (\d+)/.exec(el.textContent ?? '');
			if (label) return { index: Number(label[1]), y: r.top - top };
		}
		return null;
	}, band.top);
	expect(line).not.toBeNull();
	return line!;
}

/** Where the paragraph labelled `index` sits below the view's top now, or null when unmounted. */
async function yOf(page: Page, index: number): Promise<number | null> {
	const band = await viewBand(page);
	return page.evaluate(
		({ index, top }) => {
			for (const el of document.querySelectorAll<HTMLElement>('.editor [data-block-path]')) {
				if (JSON.parse(el.dataset.blockPath!).length !== 1) continue;
				if ((el.textContent ?? '').startsWith(`Paragraph ${index} `)) {
					return el.getBoundingClientRect().top - top;
				}
			}
			return null;
		},
		{ index, top: band.top }
	);
}

// WebKit scrolls by whole pixels, and a removal at the end scrolls twice: the clamp, the correction.
const ROUNDED_PX = 1.5;

async function expectStill(page: Page, line: Line): Promise<void> {
	await settle(page);
	const y = await yOf(page, line.index);
	expect(y, `paragraph ${line.index} was ${line.y}px below the view's top`).not.toBeNull();
	expect(Math.abs(y! - line.y)).toBeLessThanOrEqual(ROUNDED_PX);
}

/** The host's call: replace bytes `from` to `to` of the document with `text`. */
async function hostReplace(page: Page, from: number, to: number, text: string): Promise<void> {
	const ok = await page.evaluate(
		({ from, to, text }) => (window as any).__test.hostReplace(from, to, text),
		{ from, to, text }
	);
	expect(ok).toBe(true);
}

async function startOf(editor: EditorPage, index: number): Promise<number> {
	const at = (await editor.bridge.getSource()).indexOf(`${paragraph(index)}\n`);
	expect(at).toBeGreaterThanOrEqual(0);
	return at;
}

const putParagraphAt = async (editor: EditorPage, index: number) => {
	const at = await startOf(editor, index);
	await hostReplace(editor.page, at, at, inserted(1));
};

// The shape a host relaying another writer's change verbatim sends: the whole block, rewritten.
const putThirtyOver = async (editor: EditorPage, index: number) => {
	const at = await startOf(editor, index);
	await hostReplace(editor.page, at, at + paragraph(index).length, inserted(30) + paragraph(index));
};

/** Another editor's paragraph, through the call a host relaying it makes (`applyChanges`). */
const peerParagraphAt = async (editor: EditorPage, index: number) => {
	const at = await startOf(editor, index);
	await editor.page.evaluate(({ at, text }) => (window as any).__test.peerWrite(at, at, text), {
		at,
		text: inserted(1)
	});
};

/** Scrolled as far down as the page goes, once the heights the scroll brings in have settled. */
async function scrollToEnd(page: Page): Promise<void> {
	for (let turn = 0; turn < 8; turn++) {
		const band = await viewBand(page);
		await scrollTo(page, band.height);
		await settle(page);
		const end = band.height - (band.bottom - band.top);
		if ((await viewBand(page)).height === band.height && (await scrollTopNow(page)) >= end - 1)
			return;
	}
}

/** The document's last paragraph, where it sits below the view's top. */
async function lastLine(page: Page, blocks: number): Promise<Line> {
	const y = await yOf(page, blocks - 1);
	expect(y).not.toBeNull();
	return { index: blocks - 1, y: y! };
}

// A view's height above the middle, so a row can scroll a view further down and back.
async function scrollToMiddle(page: Page): Promise<void> {
	const band = await viewBand(page);
	await scrollTo(page, Math.round(band.height / 2 - (band.bottom - band.top)));
	await settle(page);
}

/** Clicks into the paragraph labelled `index`, which must be on screen. */
async function caretInto(editor: EditorPage, index: number): Promise<void> {
	await clickInPlace(editor.page.locator(`.editor [data-block-path='[${index}]']`));
	await settle(editor.page);
}

/** The find bar's Enter on the paragraph labelled `index`, which holds the match where it lands. */
async function findParagraph(editor: EditorPage, index: number): Promise<void> {
	await caretInto(editor, 1);
	await editor.page.keyboard.press('ControlOrMeta+f');
	await findInput(editor.page).waitFor({ state: 'visible' });
	await editor.page.keyboard.type(`Paragraph ${index} `);
	await expect(count(editor.page)).toHaveText(/1\s+of\s+1/);
	// Firefox scrolls the page back to a field just typed in, after the find has shown its match.
	await settle(editor.page);
	await editor.page.keyboard.press('Enter');
	await settle(editor.page);
}

for (const fixture of FIXTURES) {
	test.describe(`a host's write, ${fixture.name}`, () => {
		let editor: EditorPage;
		let page: Page;

		test.beforeEach(async ({ page: p }) => {
			page = p;
			editor = new EditorPage(page);
			if (fixture.host) await gotoPageScroll(page);
			else await editor.goto();
			await editor.loadContent(documentOf(fixture.blocks));
			await settle(page);
			const windowing = await page.evaluate(() =>
				document.querySelector('.editor')!.getAttribute('data-windowing')
			);
			expect(windowing === 'active').toBe(fixture.windowed);
		});

		test('a paragraph put in above the view leaves the top line where it is', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			await putParagraphAt(editor, line.index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('thirty paragraphs written over a block above the view leave the top line', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			await putThirtyOver(editor, line.index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('at the document’s end, a paragraph put in above leaves the last lines', async () => {
			await scrollToEnd(page);
			const line = await lastLine(page, fixture.blocks);
			await putParagraphAt(editor, (await topLine(page)).index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('at the document’s end, thirty paragraphs written over a block above', async () => {
			await scrollToEnd(page);
			const line = await lastLine(page, fixture.blocks);
			await putThirtyOver(editor, (await topLine(page)).index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('at the document’s end, another editor’s paragraph above leaves the last lines', async () => {
			await scrollToEnd(page);
			const line = await lastLine(page, fixture.blocks);
			await peerParagraphAt(editor, (await topLine(page)).index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('at the document’s end, the block at the top line removed: the last lines stay', async () => {
			await scrollToEnd(page);
			const line = await lastLine(page, fixture.blocks);
			const top = (await topLine(page)).index;
			const at = await startOf(editor, top);
			await hostReplace(page, at, at + `${paragraph(top)}\n\n`.length, '');
			await expectStill(page, line);
		});

		for (const by of ['a host', 'another editor'] as const) {
			test(`at the document’s end, ${by} removing a paragraph above: the last lines stay`, async () => {
				await scrollToEnd(page);
				const line = await lastLine(page, fixture.blocks);
				const gone = (await topLine(page)).index - BLOCKS_ABOVE;
				const at = await startOf(editor, gone);
				const to = at + `${paragraph(gone)}\n\n`.length;
				if (by === 'a host') await hostReplace(page, at, to, '');
				else
					await page.evaluate(({ at, to }) => (window as any).__test.peerWrite(at, to, ''), {
						at,
						to
					});
				await expectStill(page, line);
			});
		}

		test('control: a paragraph put in below the view leaves the top line', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			const band = await viewBand(page);
			const below = await page.evaluate((bottom) => {
				for (const el of document.querySelectorAll<HTMLElement>('.editor [data-block-path]')) {
					if (el.getBoundingClientRect().top > bottom) return JSON.parse(el.dataset.blockPath!)[0];
				}
				return null;
			}, band.bottom);
			expect(below).not.toBeNull();
			await putParagraphAt(editor, below);
			await expectStill(page, line);
		});

		test('a paragraph put in at a block boundary under a pixel below the view’s top', async () => {
			test.skip(
				fixture.host && !fixture.windowed,
				'the browser’s own scroll anchoring holds this page, and it anchors on the sliver above'
			);
			await scrollToMiddle(page);
			const next = (await topLine(page)).index + 1;
			const top = (await scrollTopNow(page)) + (await yOf(page, next))!;
			await scrollTo(page, Math.floor(top));
			await settle(page);
			const y = (await yOf(page, next))!;
			expect(y).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThan(1);
			await putParagraphAt(editor, next);
			await expectStill(page, { index: next, y });
		});

		test('a paragraph put in above a held find match leaves the top line', async () => {
			await findParagraph(editor, Math.round(fixture.blocks * MATCH_AT));
			const line = await topLine(page);
			await putParagraphAt(editor, line.index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('thirty paragraphs written over a block above a held find match', async () => {
			await findParagraph(editor, Math.round(fixture.blocks * MATCH_AT));
			const line = await topLine(page);
			await putThirtyOver(editor, line.index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('a caret below the view doesn’t hold the page against a write above it', async () => {
			await scrollToMiddle(page);
			const band = await viewBand(page);
			const start = await scrollTopNow(page);
			await scrollTo(page, start + band.bottom - band.top);
			await settle(page);
			const caret = (await topLine(page)).index + 2;
			await caretInto(editor, caret);
			await scrollTo(page, start);
			await settle(page);
			expect((await yOf(page, caret))!).toBeGreaterThan(band.bottom - band.top);
			const line = await topLine(page);
			await putParagraphAt(editor, line.index + 2);
			await expectStill(page, line);
		});

		test('a caret below the view, with the page above the editor in view', async () => {
			test.skip(!fixture.host, 'the editor’s own scroll has nothing above its first block');
			const ABOVE_SHOWING = 200;
			await scrollTo(page, ABOVE_SHOWING);
			await settle(page);
			const band = await viewBand(page);
			const caret = await page.evaluate((bottom) => {
				for (const el of document.querySelectorAll<HTMLElement>('.editor [data-block-path]')) {
					if (el.getBoundingClientRect().top > bottom) return JSON.parse(el.dataset.blockPath!)[0];
				}
				return null;
			}, band.bottom);
			await scrollTo(page, ABOVE_SHOWING + (band.bottom - band.top) / 2);
			await settle(page);
			await caretInto(editor, caret);
			await scrollTo(page, ABOVE_SHOWING);
			await settle(page);
			expect((await yOf(page, caret))!).toBeGreaterThan(band.bottom - band.top);
			const line = await topLine(page);
			await putParagraphAt(editor, line.index + 2);
			await expectStill(page, line);
		});

		test('control: a caret on screen, a paragraph put in above the view', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			await caretInto(editor, line.index + 3);
			await putParagraphAt(editor, line.index - BLOCKS_ABOVE);
			await expectStill(page, line);
		});

		test('control: a caret on screen keeps its line when a paragraph goes in above it', async ({
			browserName
		}) => {
			test.skip(
				fixture.host && !fixture.windowed && browserName !== 'chromium',
				'the browser’s own scroll anchoring holds this page, and only Chromium anchors on the caret (#904)'
			);
			await scrollToMiddle(page);
			const line = await topLine(page);
			const caret = line.index + 3;
			await caretInto(editor, caret);
			const caretLine = { index: caret, y: (await yOf(page, caret))! };
			await putParagraphAt(editor, line.index + 2);
			await expectStill(page, caretLine);
			expect((await yOf(page, line.index))! - line.y).toBeLessThan(-10);
		});

		test('control: the author’s own Enter and typing leave the top line', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			await caretInto(editor, line.index + 3);
			await page.keyboard.press(edgeKey('lineEnd'));
			await page.keyboard.press('Enter');
			await page.keyboard.type('typed');
			await expectStill(page, line);
		});

		test('control: undo after a host’s write brings the caret back on screen', async () => {
			await scrollToMiddle(page);
			const line = await topLine(page);
			await caretInto(editor, line.index + 1);
			const before = await editor.bridge.getSource();
			const band = await viewBand(page);
			await scrollTo(page, (await scrollTopNow(page)) + (band.bottom - band.top) * 1.5);
			await settle(page);
			await putParagraphAt(editor, line.index - BLOCKS_ABOVE);
			await settle(page);
			await page.keyboard.press('ControlOrMeta+z');
			await editor.bridge.waitForSourceEquals(before);
			await settle(page);
			const caret = await page.evaluate(() => {
				const r = (window as any).__test.rects.caretRect() as DOMRect | null;
				return r && { top: r.top, bottom: r.bottom };
			});
			expect(caret).not.toBeNull();
			expect(caret!.top).toBeGreaterThanOrEqual(band.top - 1);
			expect(caret!.bottom).toBeLessThanOrEqual(band.bottom + 1);
		});
	});
}

test('reading mode, at the document’s end, another editor’s paragraph above leaves the last lines', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.loadContent(documentOf(300));
	await editor.setPresentationMode('reading');
	await settle(page);
	await scrollToEnd(page);
	const line = await lastLine(page, 300);
	// `edit()` refuses in reading mode; a peer's write still lands.
	await peerParagraphAt(editor, (await topLine(page)).index - BLOCKS_ABOVE);
	await expectStill(page, line);
});

// A container in the middle of a windowed document, so the held block sits in a nested list.
const words = (j: number) => 'lorem ipsum dolor sit amet '.repeat(1 + (j % 5) * 3) + 'end';
const CONTAINERS = {
	blockquote: { marker: '> ', join: '\n>\n', leaf: [] as number[] },
	list: { marker: '- ', join: '\n', leaf: [0] }
};
const CONTAINER_AT = 100;
const containerDocument = (kind: keyof typeof CONTAINERS) => {
	const { marker, join } = CONTAINERS[kind];
	const inner = Array.from({ length: 80 }, (_, j) => `${marker}Inner ${j} ${words(j)}`);
	const blocks = Array.from({ length: 200 }, (_, i) => paragraph(i));
	blocks.splice(CONTAINER_AT, 0, inner.join(join));
	return blocks.join('\n\n') + '\n';
};

/** Where the innermost block starting with `label` sits below the view's top. */
async function nestedYOf(page: Page, label: string): Promise<number | null> {
	const band = await viewBand(page);
	return page.evaluate(
		({ label, top }) => {
			let found: { depth: number; y: number } | null = null;
			for (const el of document.querySelectorAll<HTMLElement>('.editor [data-block-path]')) {
				const depth = JSON.parse(el.dataset.blockPath!).length;
				if (!(el.textContent ?? '').trimStart().startsWith(label)) continue;
				if (!found || depth > found.depth)
					found = { depth, y: el.getBoundingClientRect().top - top };
			}
			return found?.y ?? null;
		},
		{ label, top: band.top }
	);
}

for (const host of [false, true]) {
	for (const kind of Object.keys(CONTAINERS) as (keyof typeof CONTAINERS)[]) {
		test(`a write above a held reveal inside a ${kind}, ${host ? 'host' : 'self'}`, async ({
			page
		}) => {
			const editor = new EditorPage(page);
			if (host) await gotoPageScroll(page);
			else await editor.goto();
			await editor.loadContent(containerDocument(kind));
			await settle(page);
			const { marker, join, leaf } = CONTAINERS[kind];
			const revealed = await page.evaluate(
				(path) => (window as any).__test.rects.scrollTo(path, { block: 'start' }),
				[CONTAINER_AT, 50, ...leaf]
			);
			expect(revealed).toBe(true);
			await settle(page);
			const y = (await nestedYOf(page, 'Inner 50 '))!;
			// Inside the container, six of its blocks above the target.
			const at = (await editor.bridge.getSource()).indexOf(`${marker}Inner 44 `);
			await hostReplace(page, at, at, `${marker}Put in ${words(1)}${join}`);
			await settle(page);
			expect(Math.abs((await nestedYOf(page, 'Inner 50 '))! - y)).toBeLessThanOrEqual(1);
		});
	}
}
