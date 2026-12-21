// Evidence rows, not a gate: each gesture's bytes, caret and the host's own branches, every console
// warning, and the task and frame each key's caret write landed in, as JSON lines in
// `SVELTE_HOST_PROBE_OUT` (one per row) for the cell `SVELTE_HOST_CELL` names.
import { appendFileSync } from 'node:fs';
import { test, type Page } from '@playwright/test';

const OUT = process.env.SVELTE_HOST_PROBE_OUT;
const CELL = process.env.SVELTE_HOST_CELL ?? '';
test.skip(!OUT, 'the probe rows run only when SVELTE_HOST_PROBE_OUT names their output');

type Mark = { name: string; task: number; frame: number };
type Hops = { key: string; marks: Mark[]; late: boolean; noWrite?: boolean };

const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta'];
// Past the slow route's 300 ms load, so SvelteKit has made its preload (a fork, when on) before the key.
const HOVER_MS = 450;

// A MessageChannel counts tasks and requestAnimationFrame counts frames from a key's first event,
// and patched Selection writes mark when the caret was written.
function instrument(modifiers: string[]) {
	let task = 0;
	let frame = 0;
	let t0 = 0;
	let f0 = 0;
	const state = { marks: [] as Mark[], armed: false };
	const channel = new MessageChannel();
	channel.port1.onmessage = () => {
		task++;
		channel.port2.postMessage(0);
	};
	channel.port2.postMessage(0);
	const onFrame = () => {
		frame++;
		requestAnimationFrame(onFrame);
	};
	requestAnimationFrame(onFrame);
	const mark = (name: string) => {
		if (state.armed) state.marks.push({ name, task: task - t0, frame: frame - f0 });
	};
	const start = (name: string) => {
		if (!state.armed) return;
		if (state.marks.length === 0) {
			t0 = task;
			f0 = frame;
		}
		mark(name);
	};
	document.addEventListener(
		'keydown',
		(e) => (modifiers.includes(e.key) ? undefined : start('keydown')),
		true
	);
	document.addEventListener('paste', () => start('paste'), true);
	for (const type of ['beforeinput', 'input'])
		document.addEventListener(type, () => mark(type), true);
	const proto = Selection.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
	for (const name of [
		'collapse',
		'setBaseAndExtent',
		'addRange',
		'setPosition',
		'extend',
		'modify',
		'removeAllRanges',
		'selectAllChildren',
		'collapseToStart',
		'collapseToEnd'
	]) {
		const original = proto[name];
		proto[name] = function (this: Selection, ...args: unknown[]) {
			mark(`sel.${name}`);
			return original.apply(this, args);
		};
	}
	// Focusing an editable moves the caret too.
	const focus = HTMLElement.prototype.focus;
	HTMLElement.prototype.focus = function (this: HTMLElement, ...args) {
		mark('sel.focus');
		return focus.apply(this, args);
	};
	(window as unknown as { __hops: unknown }).__hops = {
		mark,
		arm() {
			state.marks = [];
			state.armed = true;
		},
		take() {
			state.armed = false;
			return state.marks;
		}
	};
}

const settle = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<void>((done) =>
				requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))
			)
	);

async function snapshot(page: Page) {
	return page.evaluate(() => {
		const h = (window as any).__host;
		const doc = h.editor?.doc;
		const sel = h.editor?.selection;
		const grown = document.querySelector<HTMLElement>('[data-testid=grown]');
		const blocks = doc?.blocks.length ?? -1;
		const text: string = doc?.text ?? '';
		const grownShouldShow = blocks > h.host.base;
		const domBlocks = [...document.querySelectorAll<HTMLElement>('[data-block-path]')].filter(
			(el) => JSON.parse(el.dataset.blockPath ?? '[]').length === 1
		).length;
		const counts = (window as any).__rendered;
		return {
			domBlocks,
			domCurrent: domBlocks === blocks,
			rendered: counts ? { calls: counts.calls, effective: counts.effective } : null,
			preloads: ((window as any).__preloads ?? []).length,
			forkRenders: ((window as any).__slowRenders ?? []).length,
			source: text,
			caret: sel ? [sel.anchor, sel.head] : null,
			stage: document.querySelector('header')?.getAttribute('data-stage'),
			toggle: !!document.querySelector('[data-testid=toggle]'),
			footnoteDefs: document.querySelectorAll('.footnote-def').length,
			layoutAwait: document.querySelector('[data-testid=layout-await]')?.textContent ?? null,
			pageAwait: document.querySelector('[data-testid=page-await]')?.textContent ?? null,
			grown: grown
				? { blocks: grown.dataset.blocks, len: grown.dataset.len, page: grown.dataset.page }
				: null,
			hostCurrent: h.host.text === text && h.host.blocks === blocks,
			grownPageCurrent:
				!grown ||
				grown.dataset.page === document.querySelector('[data-testid=page-await]')?.textContent,
			grownCurrent:
				!!grown === grownShouldShow &&
				(!grown ||
					(grown.dataset.blocks === String(blocks) && grown.dataset.len === String(text.length)))
		};
	});
}

/** One probe row: load, then every gesture, with `hover` between keys and `hold` across them. */
type Result = {
	steps: Record<string, unknown>[];
	consoleLines: { type: string; name: string | null; text: string }[];
	threw?: string;
};

async function row(
	page: Page,
	name: string,
	opts: { hold?: boolean; hover?: boolean; entangle?: boolean; defer?: boolean },
	{ steps, consoleLines }: Result
) {
	page.on('console', (m) => {
		if (m.type() !== 'warning' && m.type() !== 'error') return;
		const text = m.text();
		const named = /\[svelte\] (\w+)/.exec(text) ?? /https:\/\/svelte\.dev\/e\/(\w+)/.exec(text);
		consoleLines.push({ type: m.type(), name: named?.[1] ?? null, text: text.slice(0, 400) });
	});
	page.on('pageerror', (e) =>
		consoleLines.push({ type: 'pageerror', name: null, text: String(e).slice(0, 400) })
	);
	await page.addInitScript(instrument, MODIFIERS);
	await page.goto('/probe');
	await page.waitForFunction(() => !!(window as any).__host?.editor, null, { timeout: 15000 });
	await settle(page);
	await page.evaluate(() =>
		(window as any).__host.editor.on('edit', () => (window as any).__hops.mark('edit'))
	);
	steps.push({ step: 'load', ...(await snapshot(page)) });
	if (name === 'load') return;
	if (name === 'effect') {
		await page.evaluate(() =>
			(window as any).__host.editor.select(
				(window as any).__host.editor.doc.text.indexOf('Last line here.') + 15
			)
		);
		await page.evaluate(() => ((window as any).__host.host.insert = ' Inserted.'));
		await settle(page);
		steps.push({
			step: 'insert-from-effect',
			warnings: consoleLines.length,
			...(await snapshot(page))
		});
		await page.keyboard.press('Z');
		await settle(page);
		steps.push({ step: 'key-after', warnings: consoleLines.length, ...(await snapshot(page)) });
		await page.evaluate(() => ((window as any).__host.host.control = 1));
		await settle(page);
		steps.push({
			step: 'bare-flush-in-effect',
			warnings: consoleLines.length,
			...(await snapshot(page))
		});
		return;
	}

	if (opts.defer) await page.evaluate(() => ((window as any).__host.defer = true));
	if (opts.hold) {
		// One task, so the held promises and the entangled write land in one batch.
		await page.evaluate((entangle) => {
			(window as any).__host.hold('layout');
			(window as any).__host.hold('page');
			if (entangle) (window as any).__host.entangle();
		}, !!opts.entangle);
		await settle(page);
		steps.push({ step: 'held', ...(await snapshot(page)) });
	}

	let link = 0;
	const press = async (key: string): Promise<Hops> => {
		if (opts.hover) {
			await page.hover(`[data-testid=preload-${++link}]`);
			await page.waitForTimeout(HOVER_MS);
		}
		await page.evaluate(() => (window as any).__hops.arm());
		await page.keyboard.press(key);
		await settle(page);
		const marks: Mark[] = await page.evaluate(() => (window as any).__hops.take());
		return {
			key,
			marks,
			late: lateWrite(marks),
			noWrite: !marks.some((m) => m.name.startsWith('sel.'))
		};
	};
	// Bounded, so a wait that never settles reads as a finding instead of a hung row.
	let selected: unknown = null;
	const select = async (anchor: number, head = anchor) =>
		(selected = await page.evaluate(
			([a, h]) =>
				Promise.race([
					(window as any).__host.editor.select({ anchor: a, head: h }),
					new Promise((done) => setTimeout(() => done('select timed out'), 3000))
				]),
			[anchor, head]
		));
	const at = (text: string, after = 0) =>
		page.evaluate(([t, n]) => (window as any).__host.editor.doc.text.indexOf(t) + n, [
			text,
			after
		] as const);
	const step = async (label: string, keys: Hops[]) => {
		steps.push({ step: label, selected, keys: keys.map(brief), ...(await snapshot(page)) });
		selected = null;
	};

	await select(await at('delta.', 6));
	const word: Hops[] = [];
	for (const key of [' ', 'w', 'o', 'r', 'd']) word.push(await press(key === ' ' ? 'Space' : key));
	await step('type-word', word);
	await select(await at('gamma'));
	await step('enter-middle', [await press('Enter')]);
	await step('merge', [await press('Backspace')]);
	await select(await at('beta'));
	for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
	await step('select-word', []);
	await step('letter-over-range', [await press('X')]);
	await step('undo-1', [await press('Control+z')]);
	await step('undo-2', [await press('Control+z')]);
	await select(await at('Last line here.', 15));
	if (opts.hover) {
		await page.hover(`[data-testid=preload-${++link}]`);
		await page.waitForTimeout(HOVER_MS);
	}
	await page.evaluate(() => (window as any).__hops.arm());
	await page.evaluate(() => {
		const target = document.activeElement as HTMLElement;
		const data = new DataTransfer();
		data.setData('text/plain', 'Pasted one.\n\nPasted two.');
		const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: data });
		target.dispatchEvent(event);
	});
	await settle(page);
	const pasteMarks: Mark[] = await page.evaluate(() => (window as any).__hops.take());
	await step('paste', [
		{
			key: 'paste',
			marks: pasteMarks,
			late: lateWrite(pasteMarks),
			noWrite: !pasteMarks.some((m) => m.name.startsWith('sel.'))
		}
	]);

	if (opts.hold) {
		await page.evaluate(() => {
			(window as any).__host.resolve('layout', 'layout resolved');
			(window as any).__host.resolve('page', 'page resolved');
		});
		await settle(page);
		steps.push({ step: 'resolved', ...(await snapshot(page)) });
	}
}

function lateWrite(marks: Mark[]): boolean {
	return marks.some((m) => m.name.startsWith('sel.') && (m.task > 0 || m.frame > 0));
}

function brief(h: Hops) {
	return {
		key: h.key,
		late: h.late,
		noWrite: h.noWrite,
		marks: h.marks.map((m) => `${m.name}@t${m.task}f${m.frame}`).join(' ')
	};
}

const ROWS = [
	{ name: 'load', opts: {} },
	{ name: 'type', opts: {} },
	{ name: 'pending', opts: { hold: true } },
	{ name: 'preload', opts: { hover: true } },
	{ name: 'effect', opts: {} },
	{ name: 'entangled', opts: { hold: true, entangle: true } },
	{ name: 'deferred', opts: { hold: true, defer: true } }
];
// `SVELTE_HOST_ROWS` (comma-separated) picks rows; the lane's four run by default, and `entangled`
// and `deferred` are hosts whose own writes meet the editor's batch.
const picked = process.env.SVELTE_HOST_ROWS?.split(',') ?? ['load', 'type', 'pending', 'preload'];

for (const { name, opts } of ROWS.filter((r) => picked.includes(r.name))) {
	test(`probe row ${name}`, async ({ page }) => {
		test.setTimeout(120_000);
		const result: Result = { steps: [], consoleLines: [] };
		try {
			await row(page, name, opts, result);
		} catch (error) {
			result.threw = String(error).slice(0, 400);
			const shown = await page.evaluate(() => document.body.innerText.slice(0, 300));
			result.steps.push({ step: 'threw', shown });
		}
		appendFileSync(OUT!, JSON.stringify({ cell: CELL, row: name, ...result }) + '\n');
	});
}
