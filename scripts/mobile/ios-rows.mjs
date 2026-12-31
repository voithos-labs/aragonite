// The iOS Simulator rows, keyed by the scenario each one runs in
// `src/lib/e2e/requirements/mobile/ios.md`; the probes are reported and judge nothing. Taps are
// native (`nativeWebTap`), keys are taps on the on-screen keyboard's `XCUIElementTypeKey`s.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { distinguishable, shape } from './judge.mjs';

const WORD = 'hello';
const SHORT = 'alpha beta\n\ngamma delta\n\nepsilon zeta\n';
const LONG = `${SHORT}\n${Array.from({ length: 24 }, (_, i) => `filler line ${i + 1}`).join('\n\n')}\n`;
const RANGE = { anchor: { path: [0], offset: 2 }, focus: { path: [1], offset: 5 } };
// The first paragraph below the range: a finger's toolbar sits above the range, and the
// Simulator's screen ends a few paragraphs further down.
const BELOW_RANGE = 3;
// Two body rows, since a table's last body row can't be deleted.
const TABLE =
	'lead line\n\n| apple | berry |\n| --- | --- |\n| cherry | damson |\n| elder | fig |\n';
// A table of contents a dozen headings long, most of a phone's screen, on the page with plugins.
const HEADINGS = Array.from({ length: 12 }, (_, i) => `## Heading number ${i + 1}`);
const OUTLINE = `alpha beta gamma\n\n[[toc]]\n\n${HEADINGS.join('\n\n')}\n`;
// A carousel under a lead line, on the page with plugins in live mode, which draws it; filler below
// gives the page something to scroll.
const PICTURES = [
	['first', 'mountain-500x350'],
	['second', 'shot-500x300'],
	['third', 'photo-600x400']
].map(([alt, file]) => `![${alt}](/test-fixtures/photos/${file}.png)`);
const FILLER = Array.from({ length: 24 }, (_, i) => `filler line ${i + 1}`).join('\n\n');
const CAROUSEL = `lead line\n\n:::carousel Trip\n\n${PICTURES.join('\n\n')}\n\n:::\n\n${FILLER}\n`;
// A plugin's wrap whose copy is its words, on its plugin page: `beta` shows, the closing side holds
// the other versions. The range runs from before it into the next block.
const SET = '<alt>beta</alt><!--1 / quiet / silent -->';
const SETS = `alpha ${SET} gamma\n\ndelta epsilon\n\n${FILLER}\n`;
const SET_RANGE = { anchor: { path: [0], offset: 6 }, focus: { path: [1], offset: 5 } };
const SET_WORDS = 'beta gamma\n\ndelta';
// The touch moves that make a swipe: the page hears about twenty of one, and four at most of a jump.
const SWIPE_MOVES = 8;
// Past a block's top edge by more than a line and well short of its middle.
const PAST_EDGE = 40;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Rows ──────────────────────────

export const rows = {
	'types a word through the on-screen keyboard': async (ctx) => {
		await ctx.fresh(ctx.url, SHORT);
		const real = await record(ctx, 'keyboard', (typed) => tapKeys(ctx, 0, typed));
		const control = await record(ctx, 'send-keys', (typed) => sendKeys(ctx, 1, typed));
		const reasons = [];
		if (real.error) reasons.push(real.error.split('\n')[0]);
		else if (real.actual !== real.expected)
			reasons.push(`expected ${JSON.stringify(real.expected)}, got ${JSON.stringify(real.actual)}`);
		if (shape(real.recording).untrusted > 0)
			reasons.push('untrusted events in the keyboard typing');
		if (!distinguishable(real.recording, control.recording))
			reasons.push('the keyboard and sendKeys recordings cannot be told apart');
		return { reasons, evidence: { real: summary(real), control: summary(control) } };
	},

	"a long press makes the editor's range": async (ctx) => {
		await ctx.fresh(ctx.url, SHORT);
		const pressed = await pressWord(ctx, 0, 'takeover');
		if (pressed.reasons) return pressed;
		return { reasons: ownedWordReasons(pressed.after, 0, pressed.menu), evidence: pressed };
	},

	'a long press beside a range across blocks ends it': async (ctx) => {
		await ctx.fresh(ctx.url, LONG);
		await setRange(ctx);
		const pressed = await pressWord(ctx, BELOW_RANGE, 'press-beside');
		if (pressed.reasons) return pressed;
		const reasons = ownedWordReasons(pressed.after, BELOW_RANGE, pressed.menu);
		return { reasons, evidence: pressed };
	},

	"a range across blocks shows only the editor's handles": async (ctx) => {
		await ctx.fresh(ctx.url, SHORT);
		await ctx.run(`window.__test.setSelection(${JSON.stringify(RANGE)}); return true`);
		await sleep(1200);
		await ctx.screenshot('range-handles').catch(() => {});
		const after = await ctx.run(SNAPSHOT);
		const reasons = [];
		if (!after.nativeCollapsed) reasons.push('a native range stands beside the painted one');
		if (after.handles.length !== 2) reasons.push(`${after.handles.length} editor handle(s), not 2`);
		return { reasons, evidence: { after } };
	},

	'the end handle drags a long-pressed word into the next block': async (ctx) => {
		await ctx.fresh(ctx.url, SHORT);
		const pressed = await pressWord(ctx, 0, 'end-press');
		if (pressed.reasons) return pressed;
		const handle = await ctx.run(HANDLE_BOX);
		await ctx.screenshot('end-handle').catch(() => {});
		if (!handle)
			return {
				reasons: ['no editor handle at the end of the long-pressed word'],
				evidence: pressed
			};
		// Mapped again, since the keyboard a caret brings up can scroll the page.
		const at = await webToNative(ctx, 0);
		const next = await webBox(ctx, 1);
		const from = at(handle.x, handle.y);
		const to = at(handle.x + next.left + 40 - handle.pointX, handle.y + next.mid - handle.pointY);
		await mobile(ctx, 'dragFromToForDuration', {
			duration: 0.3,
			fromX: from.x,
			fromY: from.y,
			toX: to.x,
			toY: to.y
		});
		await sleep(1200);
		await ctx.screenshot('end-crossed').catch(() => {});
		const after = await ctx.run(SNAPSHOT);
		const reasons = [];
		if (after.editor?.focus.path[0] !== 1)
			reasons.push(`the drag left ${JSON.stringify(after.editor)}`);
		if (!after.nativeCollapsed) reasons.push('a native range stands beside the painted one');
		return { reasons, evidence: { handle, after } };
	},

	'a swipe steps a carousel, and a swipe up from its picture scrolls the page': async (ctx) => {
		await ctx.fresh(ctx.url.replace('/test/editor', '/test/plugins?seed=carousel'), CAROUSEL);
		await ctx.run("window.__test.setPresentationMode('live'); return true");
		await ctx.run(COUNT_MOVES);
		await sleep(1000);
		const at = await webToNative(ctx, 0);
		if (!at) return { reasons: ['no native element for the line above the carousel'] };
		const before = await ctx.run(CAROUSEL_STATE);
		await ctx.screenshot('carousel-before').catch(() => {});
		const drag = async (fromX, fromY, toX, toY) => {
			const [from, to] = [at(fromX, fromY), at(toX, toY)];
			await mobile(ctx, 'dragFromToForDuration', {
				duration: 0.1,
				fromX: from.x,
				fromY: from.y,
				toX: to.x,
				toY: to.y
			});
			await sleep(1500);
			return ctx.run('const moves = window.__moves; window.__moves = 0; return moves');
		};
		// A stalled Simulator sends a whole drag as one jump, which moves nothing and no finger makes.
		const swipe = async (...points) => {
			for (let i = 0; i < 3; i++) if ((await drag(...points)) >= SWIPE_MOVES) return;
			jumps.push('the Simulator sent a swipe as one jump, three times over');
		};
		const jumps = [];
		const { left, width, mid } = before;
		// Well past half the strip, short of which Safari snaps it back; the drag's first 40 px scroll nothing.
		await swipe(left + width * 0.8, mid, left + width * 0.05, mid);
		const sideways = await ctx.run(CAROUSEL_STATE);
		await ctx.screenshot('carousel-swiped').catch(() => {});
		await swipe(left + width / 2, mid, left + width / 2, mid - 160);
		const up = await ctx.run(CAROUSEL_STATE);
		await ctx.screenshot('carousel-page-swiped').catch(() => {});
		return {
			reasons: [...jumps, ...carouselReasons(before, sideways, up)],
			evidence: { before, sideways, up }
		};
	},

	"a long press in a table cell makes the editor's range": async (ctx) => {
		await ctx.fresh(ctx.url, TABLE);
		const at = await webToNative(ctx, 0);
		if (!at) return { reasons: ['no native element for the line above the table'] };
		const apple = await ctx.run(cellPoint(0, 0));
		await holdAt(ctx, at(apple.x, apple.y));
		await ctx.screenshot('cells-press').catch(() => {});
		const after = await ctx.run(SNAPSHOT);
		const menu = await safariMenu(ctx);
		return { reasons: ownedWordReasons(after, 1, menu, [1, 0, 0]), evidence: { after, menu } };
	},

	'the cell menu button deletes a row': async (ctx) => {
		await ctx.fresh(ctx.url, TABLE);
		await ctx.click(
			await ctx.find('css selector', '[role="table"] [data-table-row-idx="1"] > [role="cell"]')
		);
		await sleep(1200);
		const button = await ctx.tryFind('css selector', '.table-cell-menu');
		await ctx.screenshot('cell-button').catch(() => {});
		if (!button) return { reasons: ['no cell menu button after a tap in a cell'] };
		await ctx.click(button);
		await sleep(1000);
		await ctx.screenshot('cell-button-menu').catch(() => {});
		const tagged =
			await ctx.run(`const item = [...document.querySelectorAll('.md-menu-item')].find((i) => i.textContent.trim() === 'Delete row');
			item?.setAttribute('data-row-probe', 'delete-row');
			return item ? (item.disabled ? 'disabled' : 'enabled') : null;`);
		if (!tagged) return { reasons: ['the button opened no menu with Delete row'] };
		if (tagged === 'disabled') return { reasons: ['the menu shows Delete row disabled'] };
		await ctx.click(await ctx.find('css selector', '[data-row-probe="delete-row"]'));
		await sleep(1000);
		const after = await ctx.source();
		const deleted = !after.includes('cherry') && after.includes('elder');
		const reasons = deleted ? [] : [`Delete row left ${JSON.stringify(after)}`];
		return { reasons, evidence: { after } };
	},

	'the end handle joins a tall outline a line past its edge': async (ctx) => {
		await ctx.fresh(`${ctx.url.replace('/test/editor', '/test/plugins')}?seed=toc`, OUTLINE);
		const pressed = await pressWord(ctx, 0, 'outline-press');
		if (pressed.reasons) return pressed;
		const handle = await ctx.run(HANDLE_BOX);
		if (!handle)
			return {
				reasons: ['no editor handle at the end of the long-pressed word'],
				evidence: pressed
			};
		const at = await webToNative(ctx, 0);
		const top = await ctx.run(
			`return document.querySelector("[data-block-path='[1]']").getBoundingClientRect().top`
		);
		const from = at(handle.x, handle.y);
		const to = at(handle.x, handle.y + top + PAST_EDGE - handle.pointY);
		await mobile(ctx, 'dragFromToForDuration', {
			duration: 0.3,
			fromX: from.x,
			fromY: from.y,
			toX: to.x,
			toY: to.y
		});
		await sleep(1200);
		await ctx.screenshot('outline-joined').catch(() => {});
		const after = await ctx.run(SNAPSHOT);
		const reasons =
			after.editor?.focus.path[0] === 1
				? []
				: [`a drag a line into the outline left ${JSON.stringify(after.editor)}`];
		return { reasons, evidence: { handle, after } };
	},

	"the toolbar's copy fills the pasteboard": async (ctx) => {
		await ctx.fresh(ctx.url, SHORT);
		// A fresh Simulator boots per job and no other row copies "gamma", so a read before the copy
		// stands in for setting the pasteboard, which has hung inside the Simulator.
		const before = await readPasteboard(ctx, PASTEBOARD_CALL_CAP);
		if (before.value === 'gamma')
			return { reasons: ['the pasteboard held "gamma" before the copy'], evidence: { before } };
		const pressed = await pressWord(ctx, 1, 'toolbar-copy');
		if (pressed.reasons) return pressed;
		const copy = await ctx.tryFind('css selector', '[data-testid="toolbar-copy"]');
		if (!copy) return { reasons: ['the toolbar showed no Copy'], evidence: pressed };
		await ctx.run(COPY_RECORDERS);
		await ctx.click(copy);
		const reads = await pollPasteboard(ctx, 'gamma', PASTEBOARD_DEADLINE);
		const page = await ctx.run('return window.__copyLog');
		const reasons = reads.at(-1)?.value === 'gamma' ? [] : [copyVerdict(reads, page)];
		return { reasons, evidence: { pressed, before, reads, page } };
	},

	"the toolbar's cut and paste keep every version of a plugin's wrap": async (ctx) => {
		const cut = await cutSet(ctx);
		if (cut.reasons) return cut;
		const reads = await pollPasteboard(ctx, SET_WORDS, PASTEBOARD_DEADLINE);
		const reasons = [];
		if (reads.at(-1)?.value !== SET_WORDS)
			reasons.push(`the pasteboard never held the words: ${callTimes(reads)}`);
		const pressed = await pressWord(ctx, 3, 'wrap-paste');
		if (pressed.reasons) return pressed;
		const paste = await ctx.tryFind('css selector', '[data-testid="toolbar-paste"]');
		if (!paste) return { reasons: ['the toolbar showed no Paste'], evidence: pressed };
		await ctx.click(paste);
		await sleep(1500);
		await allowPaste(ctx);
		const text = await ctx.source();
		if (!text.includes(`${SET} gamma\n\ndelta`))
			reasons.push(`Paste left ${JSON.stringify(text.slice(0, 200))}`);
		return { reasons, evidence: { reads, text: text.slice(0, 200) } };
	}
};

// ── Probes ──────────────────────────

export const probes = {
	// Whether the first tap misses because of something the drag handles do on hover: the same
	// first tap with the handles off, for comparison with the row's.
	'first tap with the drag handles off': async (ctx) => {
		await ctx.fresh(`${ctx.url}?dragHandles=false`, SHORT);
		const log = await logEvents(ctx, async () => ctx.click(await ctx.editable(0)));
		return {
			keyboard: await keyboardShown(ctx),
			selection: await ctx.run('return window.__test.getSelection()'),
			pageEvents: log
		};
	},

	// Whether Safari hands a page its own clipboard type back after a reload, which is what a key's
	// paste of a cut wrap needs to keep the versions: Safari's own Paste, into a plain field.
	"a paste event's types after a cut and a reload": async (ctx) => {
		const cut = await cutSet(ctx);
		if (cut.reasons) return { error: cut.reasons.join('; ') };
		await ctx.fresh(ctx.url, SHORT);
		await ctx.run(`const field = document.createElement('input');
			field.id = 'paste-probe';
			field.style = 'position:fixed;top:40%;left:10%;width:80%;height:44px;z-index:9999';
			document.body.append(field);
			field.addEventListener('paste', (e) => {
				window.__pasted = Object.fromEntries([...e.clipboardData.types].map((t) => [t, e.clipboardData.getData(t)]));
			});
			return true;`);
		const field = await ctx.find('css selector', '#paste-probe');
		await ctx.click(field);
		await sleep(1500);
		await ctx.click(field);
		await sleep(1500);
		const menu = await safariMenu(ctx);
		await ctx.screenshot('paste-probe').catch(() => {});
		await allowPaste(ctx);
		return { menu, pasted: await ctx.run('return window.__pasted ?? null') };
	}
};

// ── Steps ──────────────────────────

// Cuts the range over the plugin's wrap with the toolbar, on a fresh page in live mode.
async function cutSet(ctx) {
	await ctx.fresh(ctx.url.replace('/test/editor', '/test/plugins?seed=versions'), SETS);
	await ctx.run("window.__test.setPresentationMode('live'); return true");
	await ctx.click(await ctx.editable(2));
	await sleep(1000);
	await ctx.run(`window.__test.setSelection(${JSON.stringify(SET_RANGE)}); return true`);
	await sleep(1200);
	await ctx.screenshot('wrap-cut').catch(() => {});
	const cut = await ctx.tryFind('css selector', '[data-testid="toolbar-cut"]');
	if (!cut) return { reasons: ['the toolbar showed no Cut'] };
	await ctx.click(cut);
	await sleep(1500);
	const text = await ctx.source();
	return text.includes('<alt>') ? { reasons: [`Cut left ${text.slice(0, 80)}`] } : {};
}

// Taps Safari's Paste, its prompt over a page's read or its menu over a field, where one shows.
async function allowPaste(ctx) {
	await ctx.native();
	const paste = await ctx.tryFind(
		'-ios predicate string',
		"label == 'Paste' AND type IN {'XCUIElementTypeMenuItem', 'XCUIElementTypeButton'}"
	);
	if (paste) await ctx.click(paste);
	await ctx.web();
	await sleep(1500);
}

// The pasteboard is read by simctl on the host, a process the row can kill at its cap and run
// again, so a read that stalls or fails costs one retry instead of the row.
const PASTEBOARD_DEADLINE = 10_000;
const PASTEBOARD_CALL_CAP = 4_000;

// What the page wrote, recorded beside the editor's own handling: a window `copy` listener runs
// after every editor handler, and the async clipboard's calls pass straight through, so a write
// keeps the tap's user activation.
const COPY_RECORDERS = `const log = (window.__copyLog = []);
	window.addEventListener('copy', (e) => log.push({ copy: e.clipboardData?.getData('text/plain') ?? null, cancelled: e.defaultPrevented }));
	const clip = navigator.clipboard;
	const passOn = (name, texts) => {
		const original = clip[name].bind(clip);
		clip[name] = (arg) => {
			const entry = { [name]: null, settled: 'pending' };
			log.push(entry);
			const result = original(arg);
			result.then(() => (entry.settled = 'resolved'), (e) => (entry.settled = 'rejected ' + e?.name));
			texts(arg).then((text) => (entry[name] = text), () => {});
			return result;
		};
	};
	const itemText = (item) => item.types.includes('text/plain') ? item.getType('text/plain').then((b) => b.text()) : Promise.resolve(null);
	passOn('write', (items) => Promise.all(items.map(itemText)));
	passOn('writeText', (text) => Promise.resolve(text));
	return true;`;

// Reads the pasteboard until it holds `expected` or `deadline` ms pass, each read with its time.
// No read runs past the deadline by more than a second.
async function pollPasteboard(ctx, expected, deadline) {
	const reads = [];
	const end = Date.now() + deadline;
	do {
		const cap = Math.min(PASTEBOARD_CALL_CAP, Math.max(end - Date.now(), 1000));
		const read = await readPasteboard(ctx, cap);
		reads.push(read);
		if (read.value === expected) break;
		await sleep(250);
	} while (Date.now() < end);
	return reads;
}

// One read and its time; a read that fails or passes its cap is recorded, not thrown.
async function readPasteboard(ctx, cap) {
	const started = Date.now();
	try {
		return { value: await ctx.pasteboard.read(cap), ms: Date.now() - started };
	} catch (error) {
		return { error: String(error?.message ?? error), ms: Date.now() - started };
	}
}

// Tells a page that wrote nothing, or wrote the wrong text, from a write that landed where no
// read answered or every answer lagged it.
function copyVerdict(reads, page) {
	const json = JSON.stringify;
	const wrote = (page ?? []).some(
		(entry) =>
			(entry.copy === 'gamma' && entry.cancelled) ||
			(entry.settled === 'resolved' && [entry.write, entry.writeText].flat().includes('gamma'))
	);
	const cause = !wrote
		? 'the page wrote no "gamma": an app bug'
		: reads.every((read) => read.error)
			? 'the page wrote "gamma", but no Simulator pasteboard read answered'
			: 'the page wrote "gamma", so the Simulator pasteboard read lagged';
	return `${cause}; reads: ${callTimes(reads)}; page: ${json(page)}`;
}

// Each pasteboard call with what it did and how long it took.
function callTimes(calls) {
	return calls
		.map((call) =>
			call.error
				? `failed in ${call.ms} ms (${call.error})`
				: `${JSON.stringify(call.value)} in ${call.ms} ms`
		)
		.join(', ');
}

const SNAPSHOT = `const s = document.getSelection();
	const paint = [...document.querySelectorAll('.selection-overlay')];
	return {
		dom: String(s),
		nativeCollapsed: !s || s.rangeCount === 0 || s.isCollapsed,
		editor: window.__test.getSelection(),
		painted: paint.length,
		paintedIn: [...new Set(paint.map((el) => el.closest('[data-block-path]')?.dataset.blockPath ?? null))],
		handles: [...document.querySelectorAll('.selection-handle')].map((h) => h.dataset.handle),
		menus: [...document.querySelectorAll('.md-menu')].map((m) => ({ toolbar: m.classList.contains('selection-toolbar'), items: [...m.querySelectorAll('.md-menu-item')].map((i) => i.textContent.trim()) }))
	};`;

// The editor's end handle's centre and the range end it drags (it hangs below the end, to its
// right), in page coordinates.
const HANDLE_BOX = `const b = document.querySelector('.selection-handle[data-handle="end"]')?.getBoundingClientRect();
	return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, pointX: b.left, pointY: b.top - 8 };`;

// The range is set through the bridge and read back, so a press beside it is a press beside a
// range that was there; what the row tests is what the touch does to it.
async function setRange(ctx) {
	const json = JSON.stringify;
	await ctx.run(`window.__test.setSelection(${json(RANGE)}); return true`);
	let range = null;
	for (let i = 0; i < 40 && json(range) !== json(RANGE); i++) {
		await sleep(50);
		range = await ctx.run('return window.__test.getSelection()');
	}
	if (json(range) !== json(RANGE))
		throw new Error(`the bridge set ${json(range)}, not ${json(RANGE)}`);
}

// A long press on block `index`'s first word, then what it left: the page's state and Safari's menu.
// A loaded Simulator can drop the hold or deliver it as a tap, so a hold the page didn't hear
// whole is held again, twice at most (the hold after a lost release can be lost too); one it heard
// whole stands, whatever it took.
async function pressWord(ctx, index, name) {
	const at = await webToNative(ctx, index);
	if (!at) return { reasons: [`no native element for block ${index}`] };
	const box = await webBox(ctx, index);
	let pressed;
	for (let holds = 1; holds <= 3; holds++) {
		const log = await logEvents(ctx, () => holdAt(ctx, at(box.left + 20, box.mid)));
		await ctx.screenshot(name).catch(() => {});
		const heard = holdHeard(log);
		pressed = { after: await ctx.run(SNAPSHOT), menu: await safariMenu(ctx), holds, heard };
		if (holds === 3 || heard.whole) break;
		console.log(`ios re-hold: ${name}: the page heard ${JSON.stringify(heard)}`);
	}
	return pressed;
}

// How the page heard a hold: its touch's first end, if any, and whether that reads as a long press
// (a cancel, which Safari sends when it takes the touch, or a release past 400 ms). The Simulator
// can lose a hold's release, and then the press of the touch after it, so neither reads as one.
function holdHeard(log) {
	const start = log.find((e) => e.type === 'pointerdown');
	if (!start) return { whole: false, heard: 'no press' };
	const ends = ['touchend', 'pointerup', 'pointercancel'];
	const end = log.find((e) => e.t >= start.t && ends.includes(e.type));
	if (!end) return { whole: false, heard: 'no release' };
	const ms = end.t - start.t;
	return { whole: end.type === 'pointercancel' || ms >= 400, heard: `${end.type} after ${ms} ms` };
}

// What a long press leaves: the word as the editor's range at `path` (a cell's, inside a table),
// painted in block `index` alone with no native range under it, the editor's two handles, and
// the toolbar as the only menu.
function ownedWordReasons(after, index, menu, path = [index]) {
	const reasons = [];
	const { editor } = after;
	const json = JSON.stringify;
	const inBlock =
		editor && json(editor.anchor.path) === json(path) && json(editor.focus.path) === json(path);
	if (!inBlock || json(editor.anchor) === json(editor.focus))
		reasons.push(`the long press left ${json(editor)}, not the word at ${json(path)}`);
	if (!after.nativeCollapsed) reasons.push('a native range stands under the word');
	if (!after.painted || after.paintedIn.some((path) => path !== `[${index}]`))
		reasons.push(`the paint covers ${json(after.paintedIn)}, not block ${index} alone`);
	if (after.handles.length !== 2) reasons.push(`${after.handles.length} editor handle(s), not 2`);
	if (menu.length) reasons.push(`Safari's own menu shows (${menu.join(', ')})`);
	const menus = after.menus.map((m) => (m.toolbar ? 'toolbar' : 'menu'));
	if (json(menus) !== json(['toolbar']))
		reasons.push(`the editor shows ${json(menus)}, not the toolbar alone`);
	return reasons;
}

// The items of Safari's own edit menu, by label; the editor's menus are web buttons, not these.
async function safariMenu(ctx) {
	await ctx.native();
	const found = await ctx
		.call('POST', ctx.s('/elements'), {
			using: '-ios predicate string',
			value: "type == 'XCUIElementTypeMenuItem'"
		})
		.catch(() => []);
	const labels = [];
	for (const el of found.slice(0, 12))
		labels.push(
			await ctx.call('GET', ctx.s(`/element/${el[ELEMENT]}/attribute/label`)).catch(() => '?')
		);
	await ctx.web();
	return labels;
}

// The strip's frame in page coordinates, how far it and the page have scrolled, and the caption.
const CAROUSEL_STATE = `
	const strip = document.querySelector('.carousel .block-list');
	const frame = document.querySelector('.carousel [data-picture-line]').closest('.block-host');
	const r = frame.getBoundingClientRect();
	const s = strip.getBoundingClientRect();
	return {
		left: s.left, width: s.width, mid: (r.top + r.bottom) / 2,
		scrolled: strip.scrollLeft, slide: strip.clientWidth,
		page: document.querySelector('.editor').scrollTop + window.scrollY,
		caption: document.querySelector('.carousel-caption')?.textContent.trim() ?? null
	};`;

const COUNT_MOVES = `
	window.__moves = 0;
	window.addEventListener('touchmove', () => window.__moves++, { capture: true, passive: true });
	return true;`;

// A sideways swipe lands square on the second picture; one up from it moves the page alone.
function carouselReasons(before, sideways, up) {
	const reasons = [];
	const onSecond = (at) =>
		Math.abs(at.scrolled - at.slide) <= 2 && !!at.caption?.includes('second');
	if (before.scrolled !== 0) reasons.push(`the strip opened at ${before.scrolled}`);
	if (!onSecond(sideways))
		reasons.push(
			`the swipe left the strip at ${sideways.scrolled} of ${sideways.slide} (${sideways.caption})`
		);
	if (sideways.page !== before.page) reasons.push('the sideways swipe moved the page');
	if (!onSecond(up)) reasons.push(`the swipe up moved the strip to ${up.scrolled}`);
	if (up.page - sideways.page < 100)
		reasons.push(`the swipe up scrolled ${up.page - sideways.page}px`);
	return reasons;
}

// A `mobile:` command, from the native context it runs in.
async function mobile(ctx, command, args) {
	await ctx.native();
	try {
		return await ctx.call('POST', ctx.s('/execute/sync'), {
			script: `mobile: ${command}`,
			args: [args]
		});
	} finally {
		await ctx.web();
	}
}

const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

// The middle of the first word in the table's cell at `row`, `col`, in page coordinates.
const cellPoint = (row, col) =>
	`const cell = document.querySelectorAll('[role="table"] [data-table-row-idx="${row}"] > :is([role="cell"], [role="columnheader"])')[${col}];
	const r = cell.getBoundingClientRect();
	return { x: r.left + 20, y: (r.top + r.bottom) / 2 };`;

// Block `index`'s text in page coordinates: where its text starts and ends, and its line's middle.
function webBox(ctx, index) {
	return ctx.run(`const ed = document.querySelector('[data-block-path="[${index}]"] [contenteditable="true"]');
		const range = document.createRange();
		range.selectNodeContents(ed);
		const r = range.getBoundingClientRect();
		return { left: r.left, right: r.right, mid: (r.top + r.bottom) / 2 };`);
}

// Page coordinates to native points, through block `index`'s editable and its native element.
async function webToNative(ctx, index) {
	const text = (await ctx.source()).split('\n\n')[index].trimEnd();
	const ed =
		await ctx.run(`const r = document.querySelector('[data-block-path="[${index}]"] [contenteditable="true"]').getBoundingClientRect();
		return { left: r.left, top: r.top, width: r.width };`);
	await ctx.native();
	const el = await ctx.tryFind(
		'-ios predicate string',
		`(label == '${text}' OR value == '${text}') AND type != 'XCUIElementTypeOther'`
	);
	const at = el && (await ctx.call('GET', ctx.s(`/element/${el}/rect`)));
	await ctx.web();
	if (!at) return null;
	const scale = at.width / ed.width;
	return (x, y) => ({
		x: Math.round(at.x + (x - ed.left) * scale),
		y: Math.round(at.y + (y - ed.top) * scale)
	});
}

async function holdAt(ctx, point) {
	await ctx.native();
	await ctx.call('POST', ctx.s('/execute/sync'), {
		script: 'mobile: touchAndHold',
		args: [{ ...point, duration: 1.5 }]
	});
	await sleep(1000);
	await ctx.web();
}

async function keyboardShown(ctx) {
	await ctx.native();
	let shown = false;
	for (let i = 0; i < 40 && !shown; i++) {
		shown = !!(await ctx.tryFind('-ios class chain', '**/XCUIElementTypeKeyboard'));
		if (!shown) await sleep(250);
	}
	await ctx.web();
	return shown;
}

// The editable's centre sits past the end of its short line, so the tap leaves the caret at its
// end. A tap that brings up no keyboard is tried up to three times, each after clearing Safari's
// tip; the first one's page events are kept, since the first tap is the one that misses.
async function tapKeys(ctx, index, typed) {
	typed.tapAttempts = 0;
	let shown = false;
	while (!shown && typed.tapAttempts < 3) {
		typed.tapAttempts++;
		await ctx.dismissSafariTip();
		const tap = async () => ctx.click(await ctx.editable(index));
		if (typed.tapAttempts === 1) typed.firstTapEvents = await logEvents(ctx, tap);
		else await tap();
		shown = await keyboardShown(ctx);
	}
	if (!shown) throw new Error('the soft keyboard never showed after three taps');
	await expectAtCaret(ctx, index, typed);
	await ctx.native();
	const keyFor = (ch) =>
		ctx.tryFind(
			'-ios predicate string',
			`type == 'XCUIElementTypeKey' AND name == '${ch === ' ' ? 'space' : ch}'`
		);
	for (const ch of ` ${WORD} `) {
		const key = await keyFor(ch);
		if (!key) throw new Error(`no XCUIElementTypeKey named ${JSON.stringify(ch)}`);
		await ctx.click(key);
		await sleep(300);
	}
	await ctx.web();
}

async function sendKeys(ctx, index, typed) {
	await ctx.call('POST', ctx.s(`/element/${await ctx.editable(index)}/value`), {
		text: ` ${WORD} `
	});
	await sleep(1000);
	typed.expected = null;
}

async function expectAtCaret(ctx, index, typed) {
	const selection = await ctx.run('return window.__test.getSelection()');
	const before = await ctx.source();
	if (selection?.focus.path[0] !== index)
		throw new Error(`the tap meant for block ${index} landed at ${JSON.stringify(selection)}`);
	const at = before.indexOf(before.split('\n\n')[index]) + selection.focus.offset;
	typed.caret = selection;
	typed.expected = `${before.slice(0, at)} ${WORD} ${before.slice(at)}`;
}

async function record(ctx, name, type) {
	const typed = { name };
	try {
		await ctx.run('window.__test.startInputRecording({ includeText: true }); return true');
		await type(typed);
		for (let i = 0; i < 40 && typed.expected && (await ctx.source()) !== typed.expected; i++)
			await sleep(250);
		typed.actual = await ctx.source();
	} catch (error) {
		typed.error = String(error?.stack ?? error);
	}
	await ctx.screenshot(name).catch(() => {});
	await ctx.web().catch(() => {});
	typed.recording = await ctx.run('return window.__test.stopInputRecording()').catch(() => null);
	writeFileSync(path.join(ctx.out, `${name}.recording.json`), JSON.stringify(typed.recording));
	return typed;
}

// The page's own log of a tap: the mouse events iOS synthesizes after a touch are the question.
async function logEvents(ctx, gesture) {
	await ctx.run(`(() => {
		const log = (window.__eventLog = []);
		const types = ['pointerover', 'pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'mouseover', 'mousemove', 'mousedown', 'mouseup', 'click', 'focusin', 'selectionchange'];
		for (const type of types)
			document.addEventListener(type, (e) => {
				if (window.__eventLog !== log) return;
				const t = e.target;
				log.push({ type, t: Math.round(e.timeStamp), on: t?.nodeType === 1 ? t.tagName + (t.className ? '.' + String(t.className).split(' ')[0] : '') : '#text' });
			}, true);
		return true;
	})()`);
	await gesture();
	await sleep(1500);
	await ctx.web();
	return ctx.run('return window.__eventLog.slice(0, 60)');
}

function summary(typed) {
	const { recording, ...rest } = typed;
	return { ...rest, shape: shape(recording) };
}
