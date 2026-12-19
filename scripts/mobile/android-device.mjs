// The Android emulator as the rows see it: adb taps and swipes, screen dumps, Gboard's keys, and
// the harness page over CDP. Every tap and key is a touch on the device; the page connection only
// seeds the document, records input and reads results back. The emulator's adb connection can drop
// mid-run; `dropped()` says whether it did, and `retryOnDrop` runs a row once more when it has.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

export const HARNESS_URL = 'http://localhost:1430/test/editor';
const VIEW_HARNESS = [
	'shell',
	'am',
	'start',
	'-a',
	'android.intent.action.VIEW',
	'-d',
	HARNESS_URL
];
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const centre = (box) => ({ x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 });

// The longest any one adb call or page evaluation may take, far past what a healthy one needs.
const CALL_LIMIT_MS = 60_000;
const OFFLINE = /device offline|device '[^']*' not found|no devices\/emulators found/;

// Runs `attempt` (a row or probe that never rejects); when the device dropped while it ran,
// re-attaches and runs it once more. Returns the last outcome and the drops it met, at most two.
export async function retryOnDrop(attempt, ctx) {
	const drops = [];
	for (;;) {
		if (ctx.device.dropped()) ctx.page = await ctx.device.reattach();
		const outcome = await attempt();
		const drop = ctx.device.dropped();
		if (drop) drops.push(drop);
		if (!drop || drops.length === 2) return { outcome, drops };
		console.log(`the device dropped (${drop}); re-attaching to run it again`);
	}
}

export function createDevice(out) {
	let page = null;
	let drop = null;

	// A call that finds the device offline, or hangs on it, records the drop for `dropped()`.
	function exec(args, options) {
		try {
			return execFileSync('adb', args, { timeout: CALL_LIMIT_MS, ...options });
		} catch (error) {
			if (error.code === 'ETIMEDOUT') drop ??= `adb ${args.join(' ')} hung`;
			else if (OFFLINE.test(String(error.stderr))) drop ??= `adb ${args[0]}: device offline`;
			throw error;
		}
	}
	const adb = (...args) => exec(args, { encoding: 'utf8' });
	const adbBuffer = (...args) => exec(args, { maxBuffer: 64 << 20 });
	const int = (n) => String(Math.round(n));
	const tap = (x, y) => adb('shell', 'input', 'tap', int(x), int(y));
	const swipe = (x1, y1, x2, y2, ms) =>
		adb('shell', 'input', 'swipe', int(x1), int(y1), int(x2), int(y2), String(ms));
	const screenshot = (name) =>
		writeFileSync(path.join(out, `${name}.png`), adbBuffer('exec-out', 'screencap', '-p'));

	// uiautomator can fail to dump a screen that never goes idle, leaving a stale file behind, so
	// each try removes the file first. `--windows` dumps every window, the keyboard's included.
	function dumpXml(name, ...flags) {
		let xml = null;
		for (let i = 0; i < 4 && xml === null; i++) {
			adb('shell', 'rm', '-f', '/sdcard/ui.xml');
			try {
				adb('shell', 'uiautomator', 'dump', ...flags, '/sdcard/ui.xml');
				xml = adb('exec-out', 'cat', '/sdcard/ui.xml');
			} catch {
				// The next pass retries.
			}
		}
		if (xml === null) throw new Error(`uiautomator dump ${flags.join(' ')} failed four times`);
		if (name) writeFileSync(path.join(out, `${name}.xml`), xml);
		return xml;
	}

	function dumpNodes(name, ...flags) {
		return [...dumpXml(name, ...flags).matchAll(/<node [^>]*>/g)].map(([tag]) => {
			const attr = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? '';
			const [x1, y1, x2, y2] = attr('bounds').match(/\d+/g).map(Number);
			return {
				text: attr('text'),
				desc: attr('content-desc'),
				id: attr('resource-id'),
				cls: attr('class'),
				pkg: attr('package'),
				box: { x1, y1, x2, y2 }
			};
		});
	}

	// Chrome's first-run and promo screens, a system app's "isn't responding" dialog (a slow
	// emulator's) and Gboard's microphone prompt (a typing tap that hit its mic key), tapped through.
	const DISMISS = [
		'No thanks',
		'Accept & continue',
		'Use without an account',
		'Got it',
		'Wait',
		'Don’t allow',
		"Don't allow"
	];

	// Chrome exposes each paragraph to accessibility as an EditText holding its text, and builds
	// that tree only once something asks, so the lookup polls. It waits out what moves or covers
	// the page: a prompt, and for a few seconds the network bar above the toolbar.
	async function paragraphBox(text, name) {
		let nodes = [];
		for (let i = 0; i < 30; i++) {
			nodes = dumpNodes(name);
			const dismiss = nodes.find((n) => DISMISS.includes(n.text));
			if (dismiss) tap(centre(dismiss.box).x, centre(dismiss.box).y);
			const banner = nodes.some((n) => n.id === 'com.android.chrome:id/status_text');
			const node = nodes.find(
				(n) =>
					n.pkg === 'com.android.chrome' &&
					n.cls === 'android.widget.EditText' &&
					n.text.trim() === text
			);
			// "Back online" leaves within seconds; "No internet connection" stays, and a tap that lands
			// in the wrong block is retried anyway.
			if (node && !dismiss && (!banner || i >= 8)) {
				if (!underKeyboard(node.box)) return node.box;
				// A touch there would press a key (the mic, at a line's right end), so the keyboard goes.
				await hideKeyboard();
			}
			await sleep(500);
		}
		const page = nodes.some((n) => n.cls === 'android.webkit.WebView');
		throw new Error(
			page
				? `no settled EditText node reading "${text}" in the screen dump`
				: `the screen dump holds no page content, so no node reads "${text}"`
		);
	}

	const imeShown = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));

	// Whether the on-screen keyboard covers any of `box`: its window lies over the page, and a
	// paragraph beneath it still reports a box.
	function underKeyboard(box) {
		if (!imeShown()) return false;
		const keyboard = dumpXml(null, '--windows').match(/<window [^>]*TYPE_INPUT_METHOD[^>]*>/)?.[0];
		const top = keyboard?.match(/ bounds="\[\d+,(\d+)\]/)?.[1];
		return top !== undefined && box.y2 > Number(top);
	}

	// Back closes the keyboard and keeps focus; pressed only while it shows, since otherwise Back
	// would leave the page.
	async function hideKeyboard() {
		if (!imeShown()) return;
		adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
		for (let i = 0; i < 20 && imeShown(); i++) await sleep(250);
		await sleep(500);
	}

	// Gboard's keys by their accessibility labels, from a dump of every window; an empty map when the
	// keyboard isn't on screen, which includes Gboard's hardware mode (no keys, input still connected).
	// Its backspace key is labelled Delete, its Enter key may read Return, and a letter key reads as
	// a capital while Shift is on (at a sentence's start, say), so each letter is keyed by its lowercase.
	function gboardKeys(name) {
		const keys = new Map();
		for (const n of dumpNodes(name, '--windows')) {
			if (!n.pkg.includes('inputmethod')) continue;
			const label =
				n.desc === 'Space'
					? ' '
					: n.desc === 'Delete'
						? 'Backspace'
						: n.desc === 'Return'
							? 'Enter'
							: n.desc;
			if (/^([a-z ]|Backspace|Enter)$/i.test(label))
				keys.set(label.length === 1 ? label.toLowerCase() : label, centre(n.box));
		}
		return keys;
	}

	// The keyboard type Gboard last logged: `SOFT` draws keys, `HARD_QWERTY` (its hardware mode) none.
	const gboardMode = () =>
		adb('logcat', '-d', '-s', 'NormalModeController:I')
			.match(/currentPrimeKeyboardType:\w+/g)
			?.at(-1) ?? 'no keyboard type logged';

	// Why the run can't trust the device since the last attach: adb found it offline, or the page
	// connection closed (a drop takes adb's port forward down with it). Null while it's fine.
	const dropped = () => drop ?? (page?.closed ? 'the page connection closed' : null);

	// Waits up to three minutes for adb to see the device online, kicking a connection stuck offline.
	async function online() {
		for (let i = 0; i < 60; i++) {
			try {
				if (adb('get-state').trim() === 'device') return;
				adb('reconnect', 'offline');
			} catch {
				// Still offline; the next pass asks again.
			}
			await sleep(3000);
		}
		throw new Error('adb saw no device online for three minutes');
	}

	// The two port bridges, both lost with a drop: the harness server into the device, and
	// Chrome's debugging socket out to port 9222.
	function bridge() {
		adb('reverse', 'tcp:1430', 'tcp:1430');
		adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
	}

	async function launch() {
		await online();
		bridge();
		adb(...VIEW_HARNESS, '-n', 'com.android.chrome/com.google.android.apps.chrome.Main');
		return connect();
	}

	// Chrome keeps running through a drop, so the harness tab is still there to connect to.
	async function reattach() {
		await online();
		bridge();
		return connect();
	}

	// Chrome can drop the launch intent while it starts up and show its New Tab page, so the
	// intent is re-sent, and as a last resort the open tab is sent to the harness over CDP.
	async function connect() {
		page?.close();
		drop = null;
		for (let i = 0; i < 90; i++) {
			const targets = await fetch('http://127.0.0.1:9222/json/list')
				.then((res) => res.json())
				.catch(() => []);
			const harness = targets.find((t) => t.type === 'page' && t.url.includes('/test/editor'));
			if (harness) return (page = await openPage(harness.webSocketDebuggerUrl));
			if (i % 15 === 14 && i < 45) {
				try {
					adb(...VIEW_HARNESS, 'com.android.chrome');
				} catch {
					// Chrome may still be starting; a later pass sends it again.
				}
			}
			const other = targets.find((t) => t.type === 'page');
			if (i >= 50 && i % 10 === 0 && other) {
				const tab = await openPage(other.webSocketDebuggerUrl).catch(() => null);
				await tab?.evaluate(`location.href = ${JSON.stringify(HARNESS_URL)}`).catch(() => {});
				tab?.close();
			}
			await sleep(1000);
		}
		screenshot('no-page');
		throw new Error('Chrome never showed the harness page on port 9222');
	}

	return {
		adb,
		tap,
		swipe,
		screenshot,
		dumpNodes,
		paragraphBox,
		imeShown,
		hideKeyboard,
		gboardKeys,
		gboardMode,
		launch,
		reattach,
		dropped
	};
}

// ── Gboard taps ──────────────────────────

// The time a key's events take to arrive and the editor's write to land.
export const SETTLE_MS = 2500;

// One row run's record for the Gboard guard; the runner makes a fresh one for every run.
export const rowRun = (name) => ({ name, retaps: [], slowestMs: 0, lost: null });

// Every touch on Gboard is one of these two, so each goes through the guard below.
export const tapGboard = (ctx, key, { x, y }) => touchGboard(ctx, key, () => ctx.device.tap(x, y));
export const holdGboard = (ctx, key, { x, y }, ms) =>
	touchGboard(ctx, key, () => ctx.device.swipe(x, y, x, y, ms));

// The trusted keydowns and beforeinputs the page has heard; the listener goes in at the first read
// after each page load. Gboard's every key and strip entry fires at least one of the two.
const HEARD = `(() => {
	if (!window.__gboardHeard) {
		const heard = (window.__gboardHeard = { count: 0 });
		for (const type of ['keydown', 'beforeinput'])
			window.addEventListener(type, (e) => e.isTrusted && heard.count++, { capture: true });
	}
	return window.__gboardHeard.count;
})()`;

// A touch the page heard nothing from by the time the device has been read is made once more; a
// touch it heard is never repeated. A second unheard touch in a row run fails the row.
async function touchGboard(ctx, key, touch) {
	const { row } = ctx;
	const before = await ctx.page.evaluate(HEARD);
	for (;;) {
		const started = Date.now();
		touch();
		const ms = await heardWithin(ctx.page, before);
		if (ms !== null) {
			row.slowestMs = Math.max(row.slowestMs, ms);
			return;
		}
		const unheard = { key, ...whyUnheard(ctx.device) };
		const said = `row ${JSON.stringify(row.name)}, key ${JSON.stringify(key)}`;
		// Reading the device takes seconds, and an event that lands meanwhile was still heard.
		if ((await ctx.page.evaluate(HEARD)) > before) {
			const late = Date.now() - started;
			row.slowestMs = Math.max(row.slowestMs, late);
			console.log(`gboard tap heard late: ${said}: after ${late} ms, past ${SETTLE_MS} ms`);
			return;
		}
		const why = `${said}: the page heard nothing in ${SETTLE_MS} ms (slowest heard tap ${row.slowestMs} ms); ${describeUnheard(unheard)}`;
		if (row.retaps.length) {
			row.lost = `the device dropped two Gboard taps in one run: the page heard nothing from ${JSON.stringify(row.retaps[0].key)}, then from ${JSON.stringify(key)}`;
			console.log(`gboard tap lost again: ${why}`);
			throw new Error(row.lost);
		}
		row.retaps.push(unheard);
		console.log(`gboard re-tap: ${why}`);
	}
}

// Milliseconds until the page's count passes `before`, or null when SETTLE_MS goes by first.
async function heardWithin(page, before) {
	const started = Date.now();
	for (;;) {
		const ms = Date.now() - started;
		if ((await page.evaluate(HEARD)) > before) return ms;
		if (ms >= SETTLE_MS) return null;
		await sleep(100);
	}
}

// What the device says about a touch nobody heard: the keyboard's state, the focused window, and
// the input dispatcher's last lines, which name a touch it dropped.
function whyUnheard(device) {
	const read = (what) => {
		try {
			return what();
		} catch (error) {
			return `unread (${String(error?.message ?? error).split('\n')[0]})`;
		}
	};
	return {
		ime: read(() => device.imeShown()),
		keyboard: read(() => device.gboardMode()),
		focus: read(() => device.adb('shell', 'dumpsys', 'window').match(/mCurrentFocus=.*/)?.[0]),
		dispatcher: read(() =>
			device
				.adb('logcat', '-t', '2000', '-s', 'InputDispatcher:V')
				.split('\n')
				.filter((line) => line.includes('InputDispatcher'))
				.slice(-5)
		)
	};
}

const describeUnheard = ({ ime, keyboard, focus, dispatcher }) =>
	`ime shown ${ime}, ${keyboard}, ${focus ?? 'no focused window'}, InputDispatcher: ${
		Array.isArray(dispatcher) ? dispatcher.join(' | ') || 'nothing logged' : dispatcher
	}`;

export function openPage(url) {
	const ws = new WebSocket(url);
	let id = 0;
	let closed = false;
	const pending = new Map();
	ws.onmessage = (msg) => {
		const reply = JSON.parse(msg.data);
		pending.get(reply.id)?.(reply);
		pending.delete(reply.id);
	};
	// Calls in flight when the socket closes fail; left pending, their awaits would never settle,
	// and node exits mid-row (exit 13) once nothing else keeps it running.
	ws.onclose = () => {
		closed = true;
		for (const settle of pending.values()) settle({ error: 'the page connection closed' });
		pending.clear();
	};
	const evaluate = (expression) =>
		new Promise((resolve, reject) => {
			if (closed) return reject(new Error('the page connection closed'));
			const callId = ++id;
			const limit = setTimeout(() => {
				pending.delete(callId);
				reject(new Error(`no reply in ${CALL_LIMIT_MS / 1000} s to ${expression.slice(0, 80)}`));
			}, CALL_LIMIT_MS);
			pending.set(callId, (reply) => {
				clearTimeout(limit);
				const r = reply.result;
				if (reply.error || r?.exceptionDetails)
					reject(new Error(JSON.stringify(reply.error ?? r.exceptionDetails)));
				else resolve(r.result.value);
			});
			ws.send(
				JSON.stringify({
					id: callId,
					method: 'Runtime.evaluate',
					params: { expression, awaitPromise: true, returnByValue: true }
				})
			);
		});
	return new Promise((resolve, reject) => {
		ws.onopen = () =>
			resolve({
				evaluate,
				close: () => ws.close(),
				get closed() {
					return closed;
				}
			});
		ws.onerror = () => reject(new Error(`CDP socket failed: ${url}`));
	});
}
