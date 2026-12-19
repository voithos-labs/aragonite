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
// What adb prints when it can't reach the device, quoted as it said it.
const OFFLINE = /device offline|device '[^']*' not found|no devices\/emulators found/;
// adb's stderr stays off the job log, where each offline read of a wait would look like a failure.
const plainAdb = (...args) =>
	execFileSync('adb', args, { encoding: 'utf8', timeout: CALL_LIMIT_MS, stdio: 'pipe' });

const tryAdb = (adb, ...args) => {
	try {
		return adb(...args).trim();
	} catch {
		return null;
	}
};

// Waits up to three minutes for adb to see the device online and Android to say it finished
// booting, kicking a connection stuck offline between reads. Every adb call before the rows starts
// here, `android.sh`'s included.
export async function waitForDevice(adb = plainAdb) {
	for (let i = 0; i < 60; i++) {
		// An offline device can answer with an error instead of a state; either way it gets a kick.
		if (tryAdb(adb, 'get-state') !== 'device') tryAdb(adb, 'reconnect', 'offline');
		else if (tryAdb(adb, 'shell', 'getprop', 'sys.boot_completed') === '1') return;
		await sleep(3000);
	}
	throw new Error('adb saw no booted device online for three minutes');
}

/** Whether Gboard's keys read the same in two dumps running and list every key in `needed`: a
 *  keyboard still sliding in lists its rows at moving spots, and its top rows first. */
export function keysSettled(previous, keys, needed) {
	if (!previous || previous.size !== keys.size || !needed.every((key) => keys.has(key)))
		return false;
	return [...keys].every(([key, at]) => {
		const was = previous.get(key);
		return was?.x === at.x && was.y === at.y;
	});
}

/** Reads Gboard through `read` until two reads agree, at most twelve; gives that read, or `why`
 *  not: the keyboard down twice running, a needed key never listed, or keys that kept moving. */
export function settleKeyboard(read, needed) {
	let previous = null;
	for (let i = 0; i < 12; i++) {
		const keyboard = read();
		if (keysSettled(previous, keyboard.keys, needed)) return keyboard;
		if (keyboard.keys.size === 0 && previous?.size === 0) return { why: 'Gboard showed no keys' };
		previous = keyboard.keys;
	}
	const missing = [...new Set(needed)].filter((key) => !previous.has(key));
	if (missing.length === 0) return { why: "Gboard's keys never held still" };
	return { why: `Gboard listed no ${missing.map((key) => JSON.stringify(key)).join(', ')} key` };
}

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
			const said = String(error.stderr).match(OFFLINE)?.[0];
			if (error.code === 'ETIMEDOUT') drop ??= `adb ${args.join(' ')} hung`;
			else if (said) drop ??= `adb ${args[0]}: ${said}`;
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

	// Gboard's keys by their accessibility labels, from one dump's keyboard nodes; an empty map when
	// the keyboard isn't on screen, which includes Gboard's hardware mode (no keys, input still
	// connected). Its backspace key is labelled Delete, its Enter key may read Return, and a letter
	// key reads as a capital while Shift is on, so each letter is keyed by its lowercase.
	function keysOf(nodes) {
		const keys = new Map();
		for (const n of nodes) {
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

	// Every Gboard tap waits here, for the keys in `needed` as `keysOf` labels them. Each dump takes
	// a second or more, which spaces the reads; the nodes carry the strip too.
	function settledKeyboard(name, needed) {
		return settleKeyboard(() => {
			const nodes = dumpNodes(name, '--windows').filter((n) => n.pkg.includes('inputmethod'));
			return { keys: keysOf(nodes), nodes };
		}, needed);
	}

	// The keyboard type Gboard last logged: `SOFT` draws keys, `HARD_QWERTY` (its hardware mode) none.
	const gboardMode = () =>
		adb('logcat', '-d', '-s', 'NormalModeController:I')
			.match(/currentPrimeKeyboardType:\w+/g)
			?.at(-1) ?? 'no keyboard type logged';

	// Why the run can't trust the device since the last attach: adb found it offline, or the page
	// connection closed (a drop takes adb's port forward down with it). Null while it's fine.
	const dropped = () => drop ?? (page?.closed ? 'the page connection closed' : null);

	// The two port bridges, both lost with a drop: the harness server into the device, and
	// Chrome's debugging socket out to port 9222.
	function bridge() {
		adb('reverse', 'tcp:1430', 'tcp:1430');
		adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
	}

	async function launch() {
		await waitForDevice(adb);
		bridge();
		adb(...VIEW_HARNESS, '-n', 'com.android.chrome/com.google.android.apps.chrome.Main');
		return connect();
	}

	// Chrome keeps running through a drop, so the harness tab is still there to connect to.
	async function reattach() {
		await waitForDevice(adb);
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
		settledKeyboard,
		gboardMode,
		launch,
		reattach,
		dropped
	};
}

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
