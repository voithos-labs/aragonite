// SCRATCH (ci branch only): the A32 stop rows 1 and 3 on the built queue, printed as the order a
// host hears. Run as built, with SVELTE_ASYNC=1, and each again with the pick (c) patch applied.
import { test } from '../../fixtures';
import type { Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';

type Entry = { what: string; t: number; ts?: number };
const SPIN_MS = 1500;
const TRIGGER_MS = 300;
const KEY_AT_MS = 700;

const tagged = (page: Page) => {
	const lines: string[] = [];
	page.on('console', (m) => {
		const t = m.text();
		if (/\[(aragonite|svelte|invariant)/.test(t)) lines.push(t.slice(0, 160));
	});
	page.on('pageerror', (e) => lines.push(`pageerror: ${e.message.slice(0, 160)}`));
	return lines;
};

const show = (row: string, value: unknown) =>
	console.log(`ROW ${row} mode=${process.env.A32_MODE ?? '?'}: ${JSON.stringify(value)}`);

function installLog(page: Page, handleExpr: string) {
	return page.evaluate((expr) => {
		const h = (0, eval)(expr);
		const log: { what: string; t: number; ts?: number }[] = [];
		(window as any).__log = log;
		(window as any).__h = h;
		const note = (what: string, ts?: number) => log.push({ what, t: performance.now(), ts });
		(window as any).__note = note;
		document.addEventListener('keydown', (e) => note(`keydown:${e.key}`, e.timeStamp), true);
		h.on('edit', (e: any) =>
			note(`edit:${e.op}:${e.origin === undefined ? 'local' : 'peer'}`)
		);
		h.on('selection', () => note('selection'));
	}, handleExpr);
}

test('A32 row 1: a landing that scrolls a windowed-out block in, a key queued in the hold', async ({
	page
}) => {
	const lines = tagged(page);
	await gotoReady(page, '/test/collab?paragraphs=300');
	await page.getByTestId('editor-a').getByText('Alpha paragraph').click();
	await page.keyboard.press(edgeKey('lineEnd'));
	await installLog(page, '(window).__test.editor("a")');
	const before: string = await page.evaluate(() => (window as any).__test.text('a'));
	await page.evaluate(
		({ spin, delay }) => {
			const h = (window as any).__h;
			const note = (window as any).__note;
			let fired = false;
			h.on('edit', (e: any) => {
				if (fired || e.origin !== undefined) return;
				fired = true;
				h.applyChanges([{ from: 0, to: 0, insert: 'R' }], { origin: 'P' });
				note('applyChanges returned');
				note('spin start');
				const end = performance.now() + spin;
				while (performance.now() < end) {
					/* hold the main thread */
				}
				note('spin end');
			});
			setTimeout(() => {
				const at = (h.doc.text as string).indexOf('Line 290') + 'Line 290'.length;
				note('draft');
				void h
					.edit()
					.replace({ from: at, to: at }, 'L')
					.commit({ caret: at + 1 })
					.then((r: any) => note(`landed:${r.ok}`));
			}, delay);
		},
		{ spin: SPIN_MS, delay: TRIGGER_MS }
	);
	await page.waitForTimeout(KEY_AT_MS);
	await page.keyboard.press('x');
	await page.waitForTimeout(800);
	const log: Entry[] = await page.evaluate(() => (window as any).__log);
	const text: string = await page.evaluate(() => (window as any).__test.text('a'));
	const at = (p: string) => log.findIndex((e) => e.what.startsWith(p));
	const key = log[at('keydown:x')];
	const xs = (s: string) => s.split('x').length - 1;
	show('1', {
		order: log.map((e) => e.what),
		keyQueuedInSpin:
			key?.ts !== undefined && key.ts > log[at('spin start')].t && key.ts < log[at('spin end')].t,
		keyEditBeforeLanding:
			at('landed:') !== -1 &&
			log.findIndex((e, i) => i > at('keydown:x') && e.what.startsWith('edit:')) < at('landed:') &&
			log.findIndex((e, i) => i > at('keydown:x') && e.what.startsWith('edit:')) !== -1,
		keyWritten: xs(text) === xs(before) + 1,
		line290: text.slice(text.indexOf('Line 290'), text.indexOf('Line 290') + 14),
		head: text.slice(0, 18),
		alpha: text.slice(text.indexOf('Alpha'), text.indexOf('Alpha') + 20),
		console: lines
	});
});

test('A32 row 3: a host reveal into a collapsed body from the edit listener', async ({ page }) => {
	const lines = tagged(page);
	await gotoReady(page, '/test/plugins?seed=details');
	await page.evaluate(() =>
		(window as any).__test.setSource(
			'Top paragraph\n\n<details>\n<summary>Summary</summary>\n\nHidden body text\n\n</details>\n'
		)
	);
	await page.waitForFunction(() =>
		((window as any).__test.getSource() as string).includes('Hidden body')
	);
	await page.getByText('Top paragraph').click();
	const heard = await page.evaluate(async () => {
		const h = (window as any).__test.handle();
		const order: string[] = [];
		h.on('edit', (e: any) => order.push(`edit:${e.op}:${e.origin === undefined ? 'local' : 'peer'}`));
		let fired = false;
		let revealed: Promise<unknown> = Promise.resolve('none');
		h.on('edit', (e: any) => {
			if (fired || e.origin !== undefined) return;
			fired = true;
			h.applyChanges([{ from: 0, to: 0, insert: 'R' }], { origin: 'P' });
			const at = (h.doc.text as string).indexOf('Hidden body');
			revealed = h.view.reveal(at).then((ok: boolean) => {
				order.push(`revealed:${ok}`);
				return ok;
			});
		});
		const at = (h.doc.text as string).indexOf('Top') + 3;
		const r = await h.edit().replace({ from: at, to: at }, 'L').commit({ caret: at + 1 });
		order.push(`landed:${r.ok}`);
		await revealed;
		const text = h.doc.text as string;
		return { order, open: text.includes('<details open'), head: text.slice(0, 16) };
	});
	show('3', { ...heard, console: lines });
});

// No spin: the host's draft from a key handler, the peer change from its `edit` listener, and the
// next key sent straight after, as fast typing sends it.
test('A32 row 1b: no hold on the main thread, the next key straight after', async ({ page }) => {
	const lines = tagged(page);
	await gotoReady(page, '/test/collab?paragraphs=300');
	await page.getByTestId('editor-a').getByText('Alpha paragraph').click();
	await page.keyboard.press(edgeKey('lineEnd'));
	await installLog(page, '(window).__test.editor("a")');
	const before: string = await page.evaluate(() => (window as any).__test.text('a'));
	await page.evaluate(() => {
		const h = (window as any).__h;
		const note = (window as any).__note;
		let fired = false;
		h.on('edit', (e: any) => {
			if (fired || e.origin !== undefined) return;
			fired = true;
			h.applyChanges([{ from: 0, to: 0, insert: 'R' }], { origin: 'P' });
		});
		document.addEventListener('keydown', (e) => {
			if (e.key !== 'F9') return;
			e.preventDefault();
			const at = (h.doc.text as string).indexOf('Line 290') + 'Line 290'.length;
			void h
				.edit()
				.replace({ from: at, to: at }, 'L')
				.commit({ caret: at + 1 })
				.then((r: any) => note(`landed:${r.ok}`));
		});
	});
	const draft = page.keyboard.press('F9');
	await page.keyboard.press(process.env.A32_KEY ?? 'x');
	await draft;
	await page.waitForTimeout(600);
	const log: Entry[] = await page.evaluate(() => (window as any).__log);
	const text: string = await page.evaluate(() => (window as any).__test.text('a'));
	const xs = (s: string) => s.split('x').length - 1;
	show('1b', {
		order: log.map((e) => e.what),
		keyWritten: xs(text) === xs(before) + 1,
		lengthDelta: text.length - before.length,
		line290: text.slice(text.indexOf('Line 290'), text.indexOf('Line 290') + 14),
		alpha: text.slice(text.indexOf('Alpha'), text.indexOf('Alpha') + 20),
		console: lines
	});
});
