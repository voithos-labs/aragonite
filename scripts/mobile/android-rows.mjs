// The Android emulator rows, keyed by the scenario each one runs in
// `src/lib/e2e/requirements/mobile/android.md`; the probes are reported and judge nothing. A row
// gets a freshly loaded page and returns the reasons it failed, none when it passed.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { centre, HARNESS_URL, holdGboard, SETTLE_MS, sleep, tapGboard } from './android-device.mjs';
import { INPUT_LOG_LIMIT, markInputLog, START_INPUT_LOG, STOP_INPUT_LOG } from './input-log.mjs';
import { distinguishable, shape, softKeyboardReasons } from './judge.mjs';

const WORD = 'hello';
const SHORT = 'alpha beta\n\ngamma delta\n\nepsilon zeta\n';
// Filler below the trial paragraphs gives a swipe something to scroll.
const LONG = `${SHORT}\n${Array.from({ length: 24 }, (_, i) => `filler line ${i + 1}`).join('\n\n')}\n`;
const RANGE = { anchor: { path: [0], offset: 2 }, focus: { path: [1], offset: 5 } };
// The range's formatting toolbar sits over the first paragraphs and takes a tap as a command, so a
// gesture meant for the text lands on `filler line 4`, well below it.
const BELOW_RANGE = 6;
// Two body rows, since a table's last body row can't be deleted.
const TABLE =
	'lead line\n\n| apple | berry |\n| --- | --- |\n| cherry | damson |\n| elder | fig |\n';
// `epsilon zeta`: the paste row's second word.
const PASTE_INTO = 2;
// A table of contents a dozen headings long, most of a phone's screen, on the page with plugins.
const HEADINGS = Array.from({ length: 12 }, (_, i) => `## Heading number ${i + 1}`);
const OUTLINE = `alpha beta gamma\n\n[[toc]]\n\n${HEADINGS.join('\n\n')}\n`;
const OUTLINE_URL = HARNESS_URL.replace('/test/editor', '/test/plugins?seed=toc');
// A carousel under a lead line, on the page with plugins in live mode, which draws it; filler below
// gives the page something to scroll.
const PICTURES = [
	['first', 'mountain-500x350'],
	['second', 'shot-500x300'],
	['third', 'photo-600x400']
].map(([alt, file]) => `![${alt}](/test-fixtures/photos/${file}.png)`);
const FILLER = Array.from({ length: 24 }, (_, i) => `filler line ${i + 1}`).join('\n\n');
const CAROUSEL = `lead line\n\n:::carousel Trip\n\n${PICTURES.join('\n\n')}\n\n:::\n\n${FILLER}\n`;
const CAROUSEL_URL = HARNESS_URL.replace('/test/editor', '/test/plugins?seed=carousel');
// Past a block's top edge by more than a line and well short of its middle.
const PAST_EDGE = 40;
// A last paragraph of one word, tight under a code block: the third block, which only a finger's
// range empties whole.
const TIGHT_END = 'alpha beta\n\n```\ncode\n```\nomega\n';
const EMPTIED_END = 'alpha beta\n\n```\ncode\n```\n\n';
// A callout under a lead line, on the page with plugins: its title row shows `:::tip ` once the
// caret is on it, which moves the title.
const CALLOUT = 'lead line\n\n:::tip Title words\nbody\n:::\n';
const CALLOUT_URL = HARNESS_URL.replace('/test/editor', '/test/plugins?seed=admonitions');
const CALLOUT_ROW = [1, 0];
// `words` in the row's bytes.
const TITLE_WORD = [13, 18];
// A plugin's wrap whose copy is its words, on its plugin page: `beta` shows, the closing side holds
// the other versions. The range runs from before it into the next block.
const SET = '<alt>beta</alt><!--1 / quiet / silent -->';
const SETS = `alpha ${SET} gamma\n\ndelta epsilon\n\n${FILLER}\n`;
const SETS_URL = HARNESS_URL.replace('/test/editor', '/test/plugins?seed=versions');
const SET_RANGE = { anchor: { path: [0], offset: 6 }, focus: { path: [1], offset: 5 } };
const SET_WORDS = 'beta gamma\n\ndelta';
// Keeps the text the toolbar's own read brings the page, since a second read needs a focus the page
// has lost to the keyboard or the prompt by then.
const KEEP_WORDS = `(() => {
	const { clipboard } = navigator;
	const read = clipboard.read.bind(clipboard);
	clipboard.read = async () => {
		const items = await read();
		for (const item of items)
			if (item.types.includes('text/plain'))
				window.__words = await (await item.getType('text/plain')).text();
		return items;
	};
})()`;
// A line of filler the toolbar never covers, whose word the paste goes over.
const SET_INTO = 6;
// A heading's one line takes no hard break, whichever line break the keyboard sends.
const HEADING = '# heading words\n\nalpha beta\n';
const HEADING_MID = { path: [0], offset: 9 };
const HEADING_SPLIT = '# heading\n words\n\nalpha beta\n';

// ── Rows ──────────────────────────

export const rows = {
	'types a word through Gboard': async (ctx) => {
		await ctx.fresh(SHORT);
		const real = await typeWord(ctx, 0, 'gboard', () => typeOnGboard(ctx, 'gboard', 0));
		const control = await typeWord(ctx, 1, 'input-text', async () => {
			ctx.device.adb('shell', 'input', 'text', `%s${WORD}%s`);
		});
		const reasons = [...landedReasons('Gboard', real), ...softKeyboardReasons(real.recording)];
		if (softKeyboardReasons(control.recording).length === 0)
			reasons.push('the `adb shell input text` control passed as a soft keyboard');
		if (!distinguishable(real.recording, control.recording))
			reasons.push('the Gboard and control recordings cannot be told apart');
		return { reasons, evidence: { real: summary(real), control: summary(control) } };
	},

	'a swipe after a tap keeps the caret': async (ctx) => {
		await ctx.fresh(LONG);
		const { selection: before } = await tapCaret(ctx, 0, 'swipe-caret');
		const swiped = await swipeOver(ctx, 1, 'swipe-caret');
		const reasons = [...swiped.reasons];
		if (!same(swiped.after, before))
			reasons.push(`the swipe moved the selection from ${json(before)} to ${json(swiped.after)}`);
		return { reasons, evidence: { before, ...swiped } };
	},

	'a swipe keeps a range across blocks': async (ctx) => {
		await ctx.fresh(LONG);
		await tapCaret(ctx, 0, 'swipe-range');
		await ctx.device.hideKeyboard();
		const before = await setRange(ctx);
		const swiped = await swipeOver(ctx, BELOW_RANGE, 'swipe-range');
		const reasons = [...swiped.reasons];
		if (!same(swiped.after, before))
			reasons.push(`the swipe changed the range from ${json(before)} to ${json(swiped.after)}`);
		return { reasons, evidence: { before, ...swiped } };
	},

	'a tap clears a range across blocks': async (ctx) => {
		await ctx.fresh(LONG);
		await tapCaret(ctx, 0, 'tap-range');
		await ctx.device.hideKeyboard();
		const before = await setRange(ctx);
		const box = await ctx.device.paragraphBox(
			lineText(await source(ctx), BELOW_RANGE),
			'tap-range-target'
		);
		const log = await logPointers(ctx, async () => ctx.device.tap(box.x2 - 40, centre(box).y));
		const after = await ctx.page.evaluate('window.__test.getSelection()');
		const reasons = [];
		if (!collapsedIn(after, BELOW_RANGE))
			reasons.push(`the tap left ${json(after)} instead of a caret in block ${BELOW_RANGE}`);
		return { reasons, evidence: { before, after, pointerLog: log } };
	},

	"a long press makes the editor's range": async (ctx) => {
		await ctx.fresh(LONG);
		const pressed = await longPress(ctx, 0, 'takeover');
		const nodes = menuNodes(ctx, 'takeover-menus');
		return { reasons: ownedWordReasons(pressed.after, 0, nodes), evidence: { ...pressed, nodes } };
	},

	'a long press beside a range across blocks ends it': async (ctx) => {
		const { before, pressed } = await pressBesideRange(ctx, 'press-beside');
		const reasons = ownedWordReasons(
			pressed.after,
			BELOW_RANGE,
			menuNodes(ctx, 'press-beside-menus')
		);
		return { reasons, evidence: { before, ...pressed } };
	},

	"the toolbar's cut takes the long-pressed word": async (ctx) => {
		const { pressed } = await pressBesideRange(ctx, 'toolbar-cut');
		const word = rangeIn(pressed.after.editor, BELOW_RANGE);
		if (!word) {
			const left = json(pressed.after.editor);
			return { reasons: [`the long press left ${left}, not a word in block ${BELOW_RANGE}`] };
		}
		if (!(await tapToolbar(ctx, 'cut', BELOW_RANGE)))
			return { reasons: ['the toolbar showed no Cut'], evidence: pressed };
		const before = lineText(LONG, BELOW_RANGE);
		const want = before.slice(0, word.start) + before.slice(word.end);
		let text = await source(ctx);
		for (let i = 0; i < 40 && lineText(text, BELOW_RANGE) === before; i++) {
			await sleep(250);
			text = await source(ctx);
		}
		const after = lineText(text, BELOW_RANGE);
		const reasons = [];
		if (!text.startsWith('alpha beta\n\ngamma delta\n\n'))
			reasons.push('Cut took text from the old range across the first two blocks');
		if (after !== want)
			reasons.push(`Cut left block ${BELOW_RANGE} as ${json(after)}, not ${json(want)}`);
		return { reasons, evidence: { word: before.slice(word.start, word.end), after } };
	},

	"the toolbar's paste puts a copied word in place of another": async (ctx) => {
		await ctx.fresh(LONG);
		const copied = await longPress(ctx, 0, 'toolbar-copy');
		if (!(await tapToolbar(ctx, 'copy', 0)))
			return { reasons: ['the toolbar showed no Copy'], evidence: copied };
		await sleep(800);
		const pressed = await longPress(ctx, PASTE_INTO, 'toolbar-paste');
		const { missed } = pressed;
		if (!(await tapToolbar(ctx, 'paste', PASTE_INTO)))
			return { reasons: ['the toolbar showed no Paste'], evidence: { missed, ...pressed } };
		const want = lineText(LONG, PASTE_INTO).replace('epsilon', 'alpha');
		const prompt = await allowClipboardRead(ctx, 'toolbar-paste', async () => {
			return lineText(await source(ctx), PASTE_INTO) === want;
		});
		await sleep(1000);
		const after = lineText(await source(ctx), PASTE_INTO);
		const reasons = after === want ? [] : [`Paste left block ${PASTE_INTO} reading ${json(after)}`];
		return { reasons, evidence: { missed, prompt, after } };
	},

	"the toolbar's cut and paste keep every version of a plugin's wrap": async (ctx) => {
		await ctx.fresh(SETS, SETS_URL);
		await ctx.page.evaluate("window.__test.setPresentationMode('live')");
		await tapCaret(ctx, SET_INTO, 'wrap-cut');
		await ctx.device.hideKeyboard();
		await ctx.page.evaluate(`window.__test.setSelection(${json(SET_RANGE)})`);
		await sleep(1000);
		if (!(await tapToolbar(ctx, 'cut', SET_INTO)))
			return { reasons: ['the toolbar showed no Cut'], evidence: {} };
		await sleep(1000);
		const cut = await source(ctx);
		const reasons = cut.includes('<alt>') ? [`Cut left ${json(cut.slice(0, 80))}`] : [];
		await ctx.page.evaluate(KEEP_WORDS);
		// The cut joined its two blocks, so each block below them is one place up.
		await longPress(ctx, SET_INTO - 1, 'wrap-paste');
		if (!(await tapToolbar(ctx, 'paste', SET_INTO - 1)))
			return { reasons: [...reasons, 'the toolbar showed no Paste'], evidence: { cut } };
		await allowClipboardRead(ctx, 'wrap-paste', async () => (await source(ctx)).includes('gamma'));
		await sleep(1000);
		const pasted = await source(ctx);
		if (!pasted.includes(`${SET} gamma\n\ndelta`)) reasons.push(`Paste left ${json(pasted)}`);
		const words = await ctx.page.evaluate('window.__words ?? null');
		if (words !== SET_WORDS) reasons.push(`the clipboard holds ${json(words)}`);
		return { reasons, evidence: { cut, pasted, words } };
	},

	'a swipe steps a carousel, and a swipe up from its picture scrolls the page': async (ctx) => {
		await ctx.fresh(CAROUSEL, CAROUSEL_URL);
		await ctx.page.evaluate("window.__test.setPresentationMode('live')");
		await sleep(1000);
		const toScreen = await screenMap(ctx, 0);
		const before = await ctx.page.evaluate(CAROUSEL_STATE);
		ctx.device.screenshot('carousel-before');
		const from = toScreen(before.left + before.width * 0.8, before.mid);
		const to = toScreen(before.left + before.width * 0.2, before.mid);
		const log = await logPointers(ctx, async () =>
			ctx.device.swipe(from.x, from.y, to.x, to.y, 250)
		);
		const sideways = await ctx.page.evaluate(CAROUSEL_STATE);
		ctx.device.screenshot('carousel-swiped');
		const middle = toScreen(before.left + before.width / 2, before.mid);
		ctx.device.swipe(middle.x, middle.y, middle.x, middle.y - 400, 300);
		await sleep(1500);
		const up = await ctx.page.evaluate(CAROUSEL_STATE);
		ctx.device.screenshot('carousel-page-swiped');
		return {
			reasons: carouselReasons(before, sideways, up),
			evidence: { before, sideways, up, pointerLog: log }
		};
	},

	'the end handle drags a long-pressed word into the next block': async (ctx) => {
		await ctx.fresh(LONG);
		await longPress(ctx, 0, 'end-press');
		const handle = await handleOnScreen(ctx, 0, 'end');
		ctx.device.screenshot('end-handle');
		if (!handle)
			return {
				reasons: ['no editor handle at the end of the long-pressed word'],
				evidence: { page: await ctx.page.evaluate(HANDLES_STATE) }
			};
		const next = await ctx.device.paragraphBox(lineText(await source(ctx), 1), 'end-next');
		const to = { x: next.x1 + 120, y: centre(next).y };
		const log = await logPointers(ctx, async () =>
			ctx.device.swipe(
				handle.x,
				handle.y,
				handle.x + to.x - handle.pointX,
				handle.y + to.y - handle.pointY,
				800
			)
		);
		ctx.device.screenshot('end-crossed');
		const after = await ctx.page.evaluate(SNAPSHOT);
		const reasons = [];
		if (!log.counts.pointerdown) reasons.push("the swipe never reached the editor's handle");
		if (after.editor?.focus.path[0] !== 1) reasons.push(`the swipe left ${json(after.editor)}`);
		if (!after.nativeCollapsed) reasons.push('a native range stands beside the painted one');
		return { reasons, evidence: { handle, after, pointerLog: log } };
	},

	"a long press in a table cell makes the editor's range": async (ctx) => {
		await ctx.fresh(TABLE);
		const toScreen = await screenMap(ctx, 0);
		const apple = await ctx.page.evaluate(cellPoint(0, 0));
		const press = toScreen(apple.x, apple.y);
		const pressed = await pressReport(ctx, 'cells-press', () =>
			ctx.device.swipe(press.x, press.y, press.x, press.y, 1500)
		);
		const nodes = menuNodes(ctx, 'cells-menus');
		const reasons = ownedWordReasons(pressed.after, 1, nodes, [1, 0, 0]);
		return { reasons, evidence: { ...pressed, nodes } };
	},

	"a long press on a callout's title takes the word pressed": async (ctx) => {
		await ctx.fresh(CALLOUT, CALLOUT_URL);
		const toScreen = await screenMap(ctx, 0);
		const word = await ctx.page.evaluate(TITLE_WORD_POINT);
		const press = toScreen(word.x, word.y);
		const pressed = await pressReport(ctx, 'callout-press', () =>
			ctx.device.swipe(press.x, press.y, press.x, press.y, 1500)
		);
		const { editor } = pressed.after;
		const ends = editor ? [editor.anchor, editor.focus] : [];
		const inRow = ends.length === 2 && ends.every((end) => json(end.path) === json(CALLOUT_ROW));
		const offsets = ends.map((end) => end.offset).sort((a, b) => a - b);
		const reasons = [];
		if (!inRow || json(offsets) !== json(TITLE_WORD))
			reasons.push(`the long press left ${json(editor)}, not \`words\` in the title row`);
		if ((await source(ctx)) !== CALLOUT) reasons.push('the long press changed the bytes');
		return { reasons, evidence: pressed };
	},

	'the cell menu button deletes a row': async (ctx) => {
		await ctx.fresh(TABLE);
		const cherry = await ctx.page.evaluate(cellPoint(1, 0));
		const tapped = (await screenMap(ctx, 0))(cherry.x, cherry.y);
		ctx.device.tap(tapped.x, tapped.y);
		await sleep(1500);
		const button = await ctx.page.evaluate(boxOf('.table-cell-menu'));
		ctx.device.screenshot('cell-button');
		if (!button) return { reasons: ['no cell menu button after a tap in a cell'] };
		const at = (await screenMap(ctx, 0))(button.x, button.y);
		ctx.device.tap(at.x, at.y);
		await sleep(1000);
		ctx.device.screenshot('cell-button-menu');
		const del = await ctx.page.evaluate(menuItemBox('Delete row'));
		if (!del) return { reasons: ['the button opened no menu with Delete row'] };
		if (!del.enabled) return { reasons: ['the menu shows Delete row disabled'] };
		const delAt = (await screenMap(ctx, 0))(del.x, del.y);
		ctx.device.tap(delAt.x, delAt.y);
		await sleep(1000);
		const after = await source(ctx);
		const deleted = !after.includes('cherry') && after.includes('elder');
		const reasons = deleted ? [] : [`Delete row left ${json(after)}`];
		return { reasons, evidence: { after } };
	},

	'the end handle joins a tall outline a line past its edge': async (ctx) => {
		await ctx.fresh(OUTLINE, OUTLINE_URL);
		await longPress(ctx, 0, 'outline-press');
		const handle = await handleOnScreen(ctx, 0, 'end');
		if (!handle) return { reasons: ['no editor handle at the end of the long-pressed word'] };
		const top = await ctx.page.evaluate(
			`document.querySelector("[data-block-path='[1]']").getBoundingClientRect().top`
		);
		const into = (await screenMap(ctx, 0))(0, top + PAST_EDGE).y;
		const log = await logPointers(ctx, async () =>
			ctx.device.swipe(handle.x, handle.y, handle.x, handle.y + into - handle.pointY, 800)
		);
		ctx.device.screenshot('outline-joined');
		const after = await ctx.page.evaluate(SNAPSHOT);
		const reasons = [];
		if (!log.counts.pointerdown) reasons.push("the swipe never reached the editor's handle");
		if (after.editor?.focus.path[0] !== 1)
			reasons.push(`a drag a line into the outline left ${json(after.editor)}`);
		return { reasons, evidence: { handle, after, pointerLog: log } };
	},

	'Backspace over a long-pressed last paragraph leaves a caret under the code block': async (
		ctx
	) => {
		await ctx.fresh(TIGHT_END);
		// A caret first, so the keyboard is up before the long press takes the word.
		await tapCaret(ctx, 0, 'held-gap');
		const pressed = await pressOn(ctx, 'omega', 'held-gap-press');
		if (!rangeIn(pressed.after.editor, 2))
			return { reasons: [`the long press left ${json(pressed.after.editor)}, not the last word`] };
		const reasons = await tapGboardKey(ctx, 'held-gap-backspace', 'Backspace', EMPTIED_END);
		const gap = await ctx.page.evaluate('window.__test.getGapCaret()');
		if (reasons.length === 0 && !(gap?.parentPath.length === 0 && gap.index === 2))
			reasons.push(`Backspace left the caret at ${json(gap)}, not the gap under the code block`);
		if (reasons.length === 0 && !ctx.device.imeShown())
			reasons.push('the keyboard went down with the caret in the gap');
		// Gboard shifts at the gap as at any paragraph's start, so its h key types the capital.
		if (reasons.length === 0)
			reasons.push(...(await tapGboardKey(ctx, 'held-gap-letter', 'h', `${EMPTIED_END}H\n`)));
		return { reasons, evidence: { ...pressed, gap, after: await source(ctx) } };
	},

	'Backspace over a long-pressed word removes the word': (ctx) =>
		overHeldWord(ctx, 'held-word-backspace', {
			doc: 'alpha beta gamma\n\ndelta\n',
			select: pressWord(0, 'beta'),
			press: 'backspace',
			want: 'alpha  gamma\n\ndelta\n'
		}),

	'a clipboard entry over a long-pressed word replaces the word': (ctx) =>
		overHeldWord(ctx, 'held-word-clip', {
			doc: 'alpha beta\n\ngamma delta\n',
			select: copyThenPress(0, 'alpha', 1, 'gamma'),
			press: 'clip',
			word: 'alpha',
			want: 'alpha beta\n\nalpha delta\n'
		}),

	"the strip's word as typed leaves a long-pressed word as it was": (ctx) =>
		overHeldWord(ctx, 'held-word-typed', {
			doc: TYPO,
			select: pressWord(0, 'wrold'),
			press: 'typed',
			word: 'wrold',
			want: TYPO
		}),

	"the strip's correction replaces a long-pressed word": (ctx) =>
		overHeldWord(ctx, 'held-word-correction', {
			doc: TYPO,
			select: pressWord(0, 'wrold'),
			press: 'correction',
			word: 'wrold',
			want: TYPO.replace('wrold', 'world')
		}),

	'a letter over a divider a handle reached keeps the keyboard': (ctx) =>
		letterOverHeldDivider(ctx, 'held-divider-handle', dragEndHandleOntoDivider, 'Q\n\nomega\n'),

	'a letter over a divider held whole keeps the keyboard': (ctx) =>
		letterOverHeldDivider(ctx, 'held-divider-whole', holdDividerWhole, 'alpha\n\nQ\n\nomega\n'),

	"Gboard's Enter inside a heading splits it with no backslash": async (ctx) => {
		await ctx.fresh(HEADING);
		await tapCaret(ctx, 0, 'heading-enter');
		await bridgeSelection({ anchor: HEADING_MID, focus: HEADING_MID })(ctx);
		await ctx.page.evaluate('window.__test.startInputRecording({ includeText: true })');
		const reasons = await tapGboardKey(ctx, 'heading-enter', 'Enter', HEADING_SPLIT);
		const recording = await ctx.page
			.evaluate('window.__test.stopInputRecording()')
			.catch(() => null);
		return { reasons, evidence: { after: await source(ctx), shape: shape(recording) } };
	},

	"Gboard's Delete empties a one-letter bold run": (ctx) =>
		deleteInLive(ctx, 'live-bold-one', {
			source: 'lead line\n\na **b** c\n',
			word: 'b',
			caret: [5, 7],
			presses: ['backspace', 'letter']
		}),

	"Gboard's Delete twice through a bold word": (ctx) =>
		deleteInLive(ctx, 'live-bold-two', {
			source: 'lead line\n\na **bo** c\n',
			word: 'bo',
			caret: [6, 8],
			presses: ['backspace', 'backspace', 'letter']
		}),

	"Gboard's Delete empties a code run": (ctx) =>
		deleteInLive(ctx, 'live-code', {
			source: 'lead line\n\na `b` c\n',
			word: 'b',
			caret: [4, 5],
			presses: ['backspace', 'letter']
		}),

	"Gboard's Delete held through a sentence with a bold word": async (ctx) => {
		const held = await deleteInLive(ctx, 'live-held', {
			source: 'lead line\n\nthe **bold** word here\n',
			word: 'here',
			caret: [22, 22],
			presses: ['held backspace']
		});
		const end = held.evidence.phases.at(-1);
		// A hold that runs on into the lead line joins the two, which leaves no block 1 at all.
		if (held.reasons.length === 0 && end.shown?.trim())
			held.reasons.push(`the hold left block 1 showing ${json(end.shown)}`);
		if (held.reasons.length === 0 && end.source.includes('*'))
			held.reasons.push(`the hold left a \`*\` in ${json(end.source)}`);
		return held;
	}
};

// ── Probes ──────────────────────────

export const probes = {
	// Whether Gboard composes on a paragraph whose spellcheck is on, flipped before the tap since
	// Chrome hands the keyboard a field's flags when it gains focus.
	'gboard with spellcheck on': async (ctx) => {
		await ctx.fresh(SHORT);
		await ctx.page.evaluate(
			`document.querySelector('[data-block-path="[2]"] [contenteditable="true"]').spellcheck = true`
		);
		const typed = await typeWord(ctx, 2, 'spellcheck-on', () =>
			typeOnGboard(ctx, 'spellcheck-on', 2)
		);
		return summary(typed);
	},

	// Whether a tap-tap reaches the editor's own word rule (a mousedown whose detail is 2).
	'double tap on a word': async (ctx) => {
		await ctx.fresh(SHORT);
		const box = await ctx.device.paragraphBox(lineText(await source(ctx), 1), 'double-tap');
		const x = box.x1 + 60;
		const y = centre(box).y;
		const log = await logPointers(ctx, async () => {
			ctx.device.adb(
				'shell',
				`input tap ${Math.round(x)} ${Math.round(y)}; input tap ${Math.round(x)} ${Math.round(y)}`
			);
		});
		ctx.device.screenshot('double-tap');
		return { after: await ctx.page.evaluate(SELECTION), pointerLog: log };
	},

	// Gboard over a selection the editor holds: what each key or strip tap sends, event by event.
	'gboard letter over a long-pressed bold run': (ctx) =>
		keyboardOver(ctx, 'over-bold', { ...RUN('**bold**', 'bold'), presses: ['letter', 'space'] }),
	'gboard letter over a long-pressed italic run': (ctx) =>
		keyboardOver(ctx, 'over-italic', { ...RUN('*ital*', 'ital'), presses: ['letter', 'space'] }),
	'gboard letter over a long-pressed code run': (ctx) =>
		keyboardOver(ctx, 'over-code', { ...RUN('`code`', 'code'), presses: ['letter', 'space'] }),
	"gboard letter over a long-pressed setext heading's text": (ctx) =>
		keyboardOver(ctx, 'over-setext', {
			source: 'lead line\n\nheading\n====\n',
			select: pressWord(1, 'heading'),
			presses: ['letter', 'space']
		}),
	'gboard letter over a long-pressed open last line': (ctx) =>
		keyboardOver(ctx, 'over-open-end', {
			source: 'above\n\npara',
			select: pressWord(1, 'para'),
			presses: ['letter', 'space']
		}),
	'gboard letter then Enter over a range across blocks': (ctx) =>
		keyboardOver(ctx, 'over-range-letter', {
			source: SHORT,
			select: bridgeSelection(RANGE),
			presses: ['letter', 'enter']
		}),
	"gboard's Enter over a range across blocks": (ctx) =>
		keyboardOver(ctx, 'over-range-enter', {
			source: SHORT,
			select: bridgeSelection(RANGE),
			presses: ['enter']
		}),

	// How long another editor's writes wait while Gboard composes in their block, and when they land:
	// typing a sentence, then the caret resting inside a word. Prints each write; judges nothing.
	"a peer's write waits for a word Gboard is composing": async (ctx) => {
		await ctx.fresh(SHORT);
		await tapCaret(ctx, 0, 'peer-wait');
		await ctx.page.evaluate(START_PEER_WRITES);
		await typeSentenceOnGboard(ctx, 'peer-wait');
		// Quiet for the tap, which waits for the line to hold still.
		await ctx.page.evaluate(`window.__peer.phase = 'quiet'`);
		await tapInsideWord(ctx, 0, 'peer-wait-word');
		await ctx.page.evaluate(`window.__peer.phase = 'pause'`);
		await sleep(PEER_PAUSE_MS);
		const calls = await ctx.page.evaluate(STOP_PEER_WRITES);
		ctx.device.screenshot('peer-wait');
		const waits = calls.map((call) => ({
			...call,
			waitedMs: call.landed === null ? null : Math.round(call.landed - call.at)
		}));
		const longest = (phase) =>
			Math.max(0, ...waits.filter((w) => w.phase === phase).map((w) => w.waitedMs ?? Infinity));
		return {
			writes: waits,
			longestMs: { typing: longest('typing'), pause: longest('pause') },
			source: await source(ctx)
		};
	}
};

// ── A peer writing beside Gboard ──────────────────────────

const SENTENCE = 'the quick brown fox jumps over';
const PEER_EVERY_MS = 700;
const PEER_PAUSE_MS = 5000;

// A peer's write into the first paragraph every `PEER_EVERY_MS`, each with its own mark, and a frame
// loop noting when the mark first shows in the document.
const START_PEER_WRITES = `(() => {
	const t = window.__test;
	const peer = (window.__peer = { calls: [], phase: 'typing', n: 0 });
	const watch = () => {
		const text = t.getSource();
		for (const call of peer.calls)
			if (call.landed === null && text.includes(call.mark)) call.landed = performance.now();
		peer.frame = requestAnimationFrame(watch);
	};
	watch();
	peer.timer = setInterval(() => {
		if (peer.phase === 'quiet') return;
		const mark = 'P' + ++peer.n + 'q ';
		peer.calls.push({ mark, phase: peer.phase, at: performance.now(), landed: null });
		t.peerWrite(0, 0, mark);
	}, ${PEER_EVERY_MS});
})()`;
const STOP_PEER_WRITES = `(() => {
	const peer = window.__peer;
	clearInterval(peer.timer);
	cancelAnimationFrame(peer.frame);
	return peer.calls;
})()`;

async function typeSentenceOnGboard(ctx, name) {
	const whole = (keys) => [...SENTENCE].every((ch) => keys.has(ch));
	let keys = ctx.device.gboardKeys(`${name}-windows`);
	for (let attempt = 1; !whole(keys) && attempt <= 4; attempt++) {
		await sleep(300);
		keys = ctx.device.gboardKeys(`${name}-windows`);
	}
	if (!whole(keys))
		throw new Error(`Gboard never showed its keys on screen (${ctx.device.gboardMode()})`);
	for (const ch of SENTENCE) {
		await tapGboard(ctx, ch === ' ' ? 'Space' : ch, keys.get(ch));
		await sleep(400);
	}
}

// A tap 60px into block `index`'s first line, inside a word, where Gboard may compose that word again.
async function tapInsideWord(ctx, index, name) {
	const box = await ctx.device.paragraphBox(lineText(await source(ctx), index), name);
	ctx.device.tap(box.x1 + 60, centre(box).y);
	await sleep(SETTLE_MS);
}

// ── A divider held ──────────────────────────

const DIVIDER = 'alpha\n\n---\n\nomega\n';

// A caret in `alpha` so Gboard is up, `hold` makes a range over the divider, then Gboard's `q`,
// which shifts to a capital at an empty host or a paragraph's start. Fails unless the keyboard
// stayed up and the bytes read `want`.
async function letterOverHeldDivider(ctx, name, hold, want) {
	await ctx.fresh(DIVIDER);
	await tapCaret(ctx, 0, `${name}-caret`);
	const held = await hold(ctx, name);
	ctx.device.screenshot(`${name}-held`);
	if (!ctx.device.imeShown())
		return {
			reasons: ['the keyboard went down when the range reached the divider'],
			evidence: held
		};
	const reasons = await tapGboardKey(ctx, `${name}-letter`, 'q', want);
	return { reasons, evidence: { held, after: await source(ctx) } };
}

// A long press on `alpha`, then its end handle dragged a few pixels short of the divider's bottom:
// the range ends on the divider, whose box holds no text.
async function dragEndHandleOntoDivider(ctx, name) {
	await pressOn(ctx, 'alpha', `${name}-press`);
	const handle = await handleOnScreen(ctx, 0, 'end');
	if (!handle) throw new Error('no end handle after the long press');
	const bottom = await ctx.page.evaluate(
		`document.querySelector('[data-block-path="[1]"]').getBoundingClientRect().bottom`
	);
	const y = (await screenMap(ctx, 0))(0, bottom - 4).y;
	await logPointers(ctx, async () =>
		ctx.device.swipe(handle.x, handle.y, handle.x, handle.y + y - handle.pointY, 800)
	);
	return ctx.page.evaluate(SNAPSHOT);
}

// No finger gesture found holds the divider alone (a tap focuses it, a swipe scrolls), so the
// bridge sets the range, as a mouse drag or an undo leaves it.
async function holdDividerWhole(ctx) {
	const whole = { anchor: { path: [1], offset: 0 }, focus: { path: [1], offset: 3 } };
	await ctx.page.evaluate(`window.__test.setSelection(${json(whole)})`);
	await sleep(1000);
	return ctx.page.evaluate(SNAPSHOT);
}

// ── Keyboard probes ──────────────────────────

// A misspelled first word, so Gboard's strip offers it as typed and corrected.
const TYPO = 'wrold beta\n\ngamma delta\n';

// A caret tapped into block 0 so Gboard is up, `select` makes the editor's range over a word, then
// one `press` on Gboard; the row fails unless the bytes read `want` and the range has ended.
async function overHeldWord(ctx, name, { doc, select, press, word, want }) {
	await ctx.fresh(doc);
	await tapCaret(ctx, 0, `${name}-caret`);
	const held = await select(ctx, name);
	if (!held.editor || same(held.editor, { anchor: held.editor.focus, focus: held.editor.focus }))
		return { reasons: [`the long press left ${json(held.editor)}, not a word`], evidence: held };
	const pressed = await pressGboard(ctx, `${name}-${press}`, press, word);
	let text = await source(ctx);
	for (let i = 0; i < 40 && text !== want; i++) {
		await sleep(250);
		text = await source(ctx);
	}
	ctx.device.screenshot(name);
	const reasons = pressed.tapped ? [] : [pressed.why];
	if (text !== want) reasons.push(`${press} left ${json(text)}, not ${json(want)}`);
	if (await ctx.page.evaluate('window.__test.ownsRange()'))
		reasons.push('the editor still holds its range');
	return { reasons, evidence: { held, pressed, after: text } };
}

const LIVE_URL = `${HARNESS_URL}?presentationMode=live`;
// A run that is a paragraph's middle word, under a plain lead line the screen is mapped through.
const RUN = (run, word) => ({
	source: `lead line\n\na ${run} c\n`,
	url: LIVE_URL,
	select: pressWord(1, word)
});
const SOFT_LETTER = 'q';

// A caret in block 0 so Gboard is up, `select` makes the selection, then each of `presses` on
// Gboard (`word` names a strip entry). Each phase prints a step line and lands in the probe file.
async function keyboardOver(ctx, name, { source, url = HARNESS_URL, select, presses, word }) {
	const phases = [];
	let error;
	const phase = async (label, seen = {}) => {
		const state = await ctx.page.evaluate(STEP_STATE).catch(() => ({}));
		await ctx.page.evaluate(markInputLog(label)).catch(() => {});
		const device = { ime: ctx.device.imeShown(), keyboard: ctx.device.gboardMode() };
		phases.push({ label, ...state, ...device, ...seen });
	};
	try {
		await ctx.fresh(source, url);
		await tapCaret(ctx, 0, `${name}-caret`);
		await ctx.page.evaluate(START_INPUT_LOG);
		await phase('caret');
		await phase('selected', await select(ctx, name));
		for (const press of presses) {
			const pressed = await pressGboard(ctx, `${name}-${press}`, press, word);
			await sleep(SETTLE_MS);
			await phase(press, pressed);
		}
	} catch (caught) {
		error = String(caught?.stack ?? caught);
	}
	const log = await ctx.page.evaluate(STOP_INPUT_LOG).catch((caught) => String(caught));
	printSteps(ctx.row.name, phases, log);
	ctx.device.screenshot(`${name}-end`);
	const outcome = { source, phases, log, ...(error && { error }) };
	writeFileSync(path.join(ctx.out, `${name}.probe.json`), json(outcome));
	return outcome;
}

// What a step prints beside the keyboard's events: the bytes, block 1 as shown, the editor's caret.
const STEP_STATE = `(() => ({
	source: window.__test.getSource(),
	shown: document.querySelector('[data-block-path="[1]"] [contenteditable="true"]')?.innerText ?? null,
	caret: window.__test.getSelection()
}))()`;

// One stdout line per step, for a table: its state, and what the keyboard sent since the step
// before. `log full` marks a step whose events the input log no longer kept whole.
function printSteps(row, phases, log) {
	const segments = [[]];
	for (const event of log?.events ?? []) {
		if (event.t === 'mark') segments.push([]);
		else segments.at(-1).push(event);
	}
	let kept = 0;
	phases.forEach((phase, i) => {
		const events = segments[i] ?? [];
		kept += events.length;
		const of = (type) => events.filter((e) => e.t === type);
		const writes = events.filter((e) => e.source !== undefined);
		const pair = writes.some((e) => /\*{4}|``/.test(e.source)) ? ', one an empty pair' : '';
		const fields = [
			`step: ${row}`,
			`${i} ${phase.label}`,
			`caret ${caretAt(phase.caret)}`,
			`source ${json(phase.source)}`,
			`shown ${json(phase.shown)}`,
			`input ${runs(of('beforeinput').map(flagged))}`,
			`range ${of('beforeinput')[0]?.ranges?.join(',') || '-'}`,
			`held ${of('beforeinput')[0]?.editor ?? '-'} / ${of('beforeinput')[0]?.dom ?? '-'}`,
			`composition ${runs(events.filter((e) => /^composition(start|end)$/.test(e.t)).map((e) => e.t.slice(11)))}`,
			`keys ${runs(of('keydown').map((e) => e.key))}`,
			`writes ${writes.length}${pair}`
		];
		// The log's limit counts the `i` phase marks before this step's events too.
		if (kept + i >= INPUT_LOG_LIMIT) fields.push('log full');
		console.log(fields.join(' | '));
	});
}

// A beforeinput's type, marked where the page couldn't cancel it or the editor did.
const flagged = (e) =>
	e.inputType + (e.uncancelable ? ' uncancelable' : '') + (e.prevented ? ' prevented' : '');

// `a×3 b` for `a a a b`, or `-` for nothing.
const runs = (items) =>
	items
		.reduce((acc, item) => {
			if (acc.at(-1)?.[0] === item) acc.at(-1)[1]++;
			else acc.push([item, 1]);
			return acc;
		}, [])
		.map(([item, n]) => (n > 1 ? `${item}×${n}` : item))
		.join(' ') || '-';

const caretAt = (sel) => {
	if (!sel) return 'none';
	const end = (p) => `${json(p.path)}:${p.offset}`;
	return same(sel, { anchor: sel.focus, focus: sel.focus })
		? end(sel.focus)
		: `${end(sel.anchor)}..${end(sel.focus)}`;
};

// A live paragraph's run emptied by Gboard's Delete, recorded for either answer on whether the
// emptied run's delimiters stay; the row fails when its caret tap or a press didn't run.
async function deleteInLive(ctx, name, { source, word, caret, presses }) {
	const select = tapAfter(1, word, caret);
	const run = await keyboardOver(ctx, name, { source, url: LIVE_URL, select, presses });
	const reasons = run.error ? [run.error.split('\n')[0]] : [];
	for (const phase of run.phases) if (phase.press && !phase.tapped) reasons.push(phase.why);
	return { reasons, evidence: { phases: run.phases } };
}

// A page tap at the end of `word` in block `index`, mapped through block 0; the caret must land at
// a raw offset in `[from, to]`, or the row's setup failed.
const tapAfter =
	(index, word, [from, to]) =>
	async (ctx) => {
		let editor = null;
		for (let attempt = 1; attempt <= 3; attempt++) {
			const toScreen = await screenMap(ctx, 0);
			const at = await ctx.page.evaluate(wordPoint(index, word, word.length));
			if (!at) throw new Error(`setup: no "${word}" in block ${index}`);
			const tap = toScreen(at.x, at.y);
			ctx.device.tap(tap.x, tap.y);
			await sleep(1000);
			editor = await ctx.page.evaluate('window.__test.getSelection()');
			const offset = editor?.focus.offset;
			if (collapsedIn(editor, index) && offset >= from && offset <= to) return { editor, attempt };
		}
		throw new Error(
			`setup: three taps after "${word}" left the caret at ${caretAt(editor)}, not [${index}]:${from}..${to}`
		);
	};

// A long press on `word` in block `index`, found as a text range on the page and mapped to the
// screen through block 0.
const pressWord = (index, word) => async (ctx, name) => {
	const toScreen = await screenMap(ctx, 0);
	const at = await ctx.page.evaluate(wordPoint(index, word));
	if (!at) throw new Error(`no "${word}" in block ${index}`);
	const press = toScreen(at.x, at.y);
	const { after, pointerLog } = await pressReport(ctx, `${name}-press`, () =>
		ctx.device.swipe(press.x, press.y, press.x, press.y, 1500)
	);
	const seen = {
		editor: after.editor,
		nativeCollapsed: after.nativeCollapsed,
		menus: after.menus,
		pointerdowns: pointerLog.counts.pointerdown ?? 0
	};
	return seen;
};

// The toolbar's Copy on `copied` in block `copyFrom`, then a long press on `word` in block `index`.
const copyThenPress = (copyFrom, copied, index, word) => async (ctx, name) => {
	await pressWord(copyFrom, copied)(ctx, `${name}-copy`);
	const copiedThere = await tapToolbar(ctx, 'copy', copyFrom);
	await sleep(800);
	return { copied: copiedThere, ...(await pressWord(index, word)(ctx, name)) };
};

// A selection set through the bridge, as the range rows set theirs, with the keyboard left up.
const bridgeSelection = (selection) => async (ctx) => {
	await ctx.page.evaluate(`window.__test.setSelection(${json(selection)})`);
	await sleep(500);
	return { editor: await ctx.page.evaluate('window.__test.getSelection()') };
};

// The point `at` letters into `word` in block `index`, in page coordinates: 1.5 is the middle of
// its second letter, and its length is its end.
const wordPoint = (index, word, at = 1.5) => `(() => {
	const editable = document.querySelector('[data-block-path="[${index}]"] [contenteditable="true"]');
	const walk = editable && document.createTreeWalker(editable, NodeFilter.SHOW_TEXT);
	const letter = Math.min(Math.floor(${at}), ${word.length - 1});
	for (let n = walk?.nextNode(); n; n = walk.nextNode()) {
		const i = n.data.indexOf(${json(word)});
		if (i < 0) continue;
		const range = document.createRange();
		range.setStart(n, i + letter);
		range.setEnd(n, i + letter + 1);
		const r = range.getBoundingClientRect();
		return { x: r.left + (${at} - letter) * (r.right - r.left), y: (r.top + r.bottom) / 2 };
	}
	return null;
})()`;

// Gboard as one dump of its window shows it: its suggestions left to right, every label on its
// strip (suggestions, or the toolbar when it offers none), and its keys below the strip.
function gboardScreen(ctx, name) {
	const nodes = ctx.device
		.dumpNodes(name, '--windows')
		.filter((n) => n.pkg.includes('inputmethod'));
	const boxOf = (id) => nodes.find((n) => n.id.endsWith(`:id/${id}`))?.box;
	const within = (box, outer) =>
		outer && box.x1 >= outer.x1 && box.x2 <= outer.x2 && box.y1 >= outer.y1 && box.y2 <= outer.y2;
	const header = boxOf('keyboard_header_view_holder');
	const candidates = boxOf('softkey_holder_fixed_candidates');
	const labelled = nodes.filter((n) => n.desc);
	const onStrip = labelled.filter((n) => within(n.box, header));
	return {
		suggestions: labelled
			.filter((n) => within(n.box, candidates))
			.sort((a, b) => a.box.x1 - b.box.x1),
		onStrip,
		strip: onStrip.map((n) => n.desc),
		keys: labelled.filter((n) => !header || n.box.y1 >= header.y2)
	};
}

const GBOARD_PICK = {
	letter: (screen) => screen.keys.find((n) => n.desc.toLowerCase() === SOFT_LETTER),
	space: (screen) => screen.keys.find((n) => n.desc === 'Space'),
	enter: (screen) => screen.keys.find((n) => n.desc === 'Enter'),
	backspace: (screen) => screen.keys.find((n) => n.desc === 'Delete'),
	'held backspace': (screen) => screen.keys.find((n) => n.desc === 'Delete'),
	// The strip's entry for the word as typed.
	typed: (screen, word) => screen.suggestions.find((n) => n.desc === word),
	// The first word on the strip other than the one long-pressed.
	correction: (screen, word) =>
		screen.suggestions.find((n) => n.desc !== word && /^[\p{L}' -]+$/u.test(n.desc)),
	// The strip's chip offering what was copied.
	clip: (screen, word) =>
		screen.onStrip.find((n) => n.desc.includes(word) || /\bpaste\b/i.test(n.desc))
};

// How long a held press holds its key; every other press is a tap.
const HOLD_MS = { 'held backspace': 4000 };

// Taps `press` on Gboard once its whole keyboard is on screen, never tapping the keyboard up: a tap
// on the page would end the selection. Returns what it tapped, or why nothing, with the strip.
async function pressGboard(ctx, name, press, word) {
	const whole = (screen) => ['Space', 'Enter'].every((d) => screen.keys.some((n) => n.desc === d));
	let screen = gboardScreen(ctx, `${name}-windows`);
	for (let i = 0; i < 10 && !whole(screen); i++) {
		await sleep(300);
		screen = gboardScreen(ctx, `${name}-windows`);
	}
	ctx.device.screenshot(`${name}-keyboard`);
	const target = whole(screen) ? GBOARD_PICK[press](screen, word) : null;
	if (!target) {
		const why = whole(screen) ? `Gboard showed no ${press}` : 'Gboard showed no whole keyboard';
		return { press, tapped: null, why, strip: screen.strip };
	}
	const at = centre(target.box);
	if (HOLD_MS[press]) await holdGboard(ctx, target.desc, at, HOLD_MS[press]);
	else await tapGboard(ctx, target.desc, at);
	return { press, tapped: target.desc, strip: screen.strip };
}

// ── Steps ──────────────────────────

const SELECTION = `({ editor: window.__test.getSelection(), dom: String(document.getSelection()) })`;
const json = (value) => JSON.stringify(value);
// Selections compare by their points alone; the bridge may hand back more fields than it took.
const point = (p) => p && [p.path, p.offset];
const same = (a, b) =>
	json(a && [point(a.anchor), point(a.focus)]) === json(b && [point(b.anchor), point(b.focus)]);
const source = (ctx) => ctx.page.evaluate('window.__test.getSource()');
const lineText = (text, index) => text.split('\n\n')[index].trimEnd();
// The span a range covers inside block `index`, or null when it is empty or leaves the block.
const rangeIn = (sel, index) => {
	if (sel?.anchor.path[0] !== index || sel.focus.path[0] !== index) return null;
	const [start, end] = [sel.anchor.offset, sel.focus.offset].sort((a, b) => a - b);
	return start < end ? { start, end } : null;
};
const collapsedIn = (sel, index) =>
	sel?.anchor.path[0] === index && json(point(sel.anchor)) === json(point(sel.focus));

// Near the right edge, past the end of the short line, so the caret lands at the line's end. A tap
// that lands elsewhere (the page moved after the dump) is retried.
async function tapCaret(ctx, index, name) {
	const text = lineText(await source(ctx), index);
	let selection = null;
	for (let attempt = 1; attempt <= 3; attempt++) {
		const box = await ctx.device.paragraphBox(text, `${name}-tap`);
		ctx.device.tap(box.x2 - 40, centre(box).y);
		for (let i = 0; i < 40 && !ctx.device.imeShown(); i++) await sleep(250);
		await sleep(500);
		selection = await ctx.page.evaluate('window.__test.getSelection()');
		if (ctx.device.imeShown() && collapsedIn(selection, index)) return { selection, attempt };
	}
	throw new Error(
		`three taps on block ${index} left keyboard ${ctx.device.imeShown()}, ${json(selection)}`
	);
}

// A plain upward swipe that starts on block `index`'s text: a scroll, which the browser takes over
// with a pointercancel. A swipe that never became a scroll proves nothing, so that is a failure.
async function swipeOver(ctx, index, name) {
	const box = await ctx.device.paragraphBox(lineText(await source(ctx), index), `${name}-swipe`);
	const x = centre(box).x;
	const pointerLog = await logPointers(ctx, async () =>
		ctx.device.swipe(x, box.y1 + 20, x, box.y1 - 500, 300)
	);
	ctx.device.screenshot(`${name}-after-swipe`);
	const after = await ctx.page.evaluate('window.__test.getSelection()');
	const reasons = pointerLog.counts.pointercancel ? [] : ['the swipe never became a scroll'];
	return { after, pointerLog, reasons };
}

// The range is set through the bridge: what the row tests is what a touch does to a range.
async function setRange(ctx) {
	await ctx.page.evaluate(`window.__test.setSelection(${json(RANGE)})`);
	await sleep(500);
	const range = await ctx.page.evaluate('window.__test.getSelection()');
	if (!same(range, RANGE)) throw new Error(`the bridge set ${json(range)}, not ${json(RANGE)}`);
	return range;
}

// The input recorder keeps no pointermove or pointercancel, so the rows log those on the page,
// with whether a handler prevented each one, read after its dispatch.
async function logPointers(ctx, gesture) {
	await ctx.page.evaluate(`(() => {
		const log = (window.__pointerLog = []);
		const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'click', 'contextmenu', 'selectstart', 'selectionchange'];
		for (const type of types)
			document.addEventListener(type, (e) => {
				if (window.__pointerLog !== log) return;
				const row = { type, t: Math.round(e.timeStamp), pointerType: e.pointerType, detail: e.detail, cancelable: e.cancelable };
				log.push(row);
				setTimeout(() => (row.prevented = e.defaultPrevented));
			}, true);
	})()`);
	await gesture();
	await sleep(1500);
	return ctx.page.evaluate(`(() => {
		const counts = {};
		for (const row of window.__pointerLog) counts[row.type] = (counts[row.type] ?? 0) + 1;
		return { counts, rows: window.__pointerLog.slice(0, 60) };
	})()`);
}

// A range across the first two blocks, then a long press on a word in block BELOW_RANGE.
async function pressBesideRange(ctx, name) {
	await ctx.fresh(LONG);
	await tapCaret(ctx, 0, name);
	await ctx.device.hideKeyboard();
	const before = await setRange(ctx);
	return { before, pressed: await longPress(ctx, BELOW_RANGE, name) };
}

// A held finger: `input swipe` from a point on block `index`'s first word to itself.
async function longPress(ctx, index, name) {
	return pressOn(ctx, lineText(await source(ctx), index), name);
}

// The same on the paragraph reading `text`, for a block no blank line sets apart. Android's
// clipboard chip, up after any copy or cut, takes the next touch anywhere on screen, so a press
// the page never heard is made once more; `missed` says it happened.
async function pressOn(ctx, text, name) {
	const box = await ctx.device.paragraphBox(text, `${name}-target`);
	const [x, y] = [box.x1 + 50, centre(box).y].map(Math.round);
	const press = () => ctx.device.swipe(x, y, x, y, 1500);
	const first = await pressReport(ctx, name, press);
	if (first.pointerLog.counts.pointerdown) return { ...first, missed: false };
	return { ...(await pressReport(ctx, `${name}-again`, press)), missed: true };
}

// What a gesture leaves: the page's selection and the editor's, and what the overlay paints.
async function pressReport(ctx, name, gesture) {
	const pointerLog = await logPointers(ctx, async () => gesture());
	ctx.device.screenshot(name);
	return { after: await ctx.page.evaluate(SNAPSHOT), pointerLog };
}

// What a missing handle leaves to read: the handles drawn, the selection, the end block's markup.
const HANDLES_STATE = `(() => {
	const s = document.getSelection();
	const block = s && s.focusNode && s.focusNode.parentElement?.closest('[contenteditable="true"]');
	return {
		handles: [...document.querySelectorAll('.selection-handle')].map((h) => h.dataset.handle + ' ' + h.className + ' ' + h.style.cssText),
		editor: window.__test.getSelection(),
		active: document.activeElement?.className ?? null,
		html: block ? block.innerHTML.slice(-300) : null,
		focus: s && [s.focusNode?.nodeName, s.focusOffset, s.anchorNode?.nodeName, s.anchorOffset]
	};
})()`;

const SNAPSHOT = `(() => {
	const s = document.getSelection();
	const paint = [...document.querySelectorAll('.selection-overlay')];
	return {
		dom: { text: String(s) },
		nativeCollapsed: !s || s.rangeCount === 0 || s.isCollapsed,
		editor: window.__test.getSelection(),
		painted: paint.length,
		paintedIn: [...new Set(paint.map((el) => el.closest('[data-block-path]')?.dataset.blockPath ?? null))],
		handles: [...document.querySelectorAll('.selection-handle')].map((h) => h.dataset.handle),
		menus: [...document.querySelectorAll('.md-menu')].map((m) => ({ toolbar: m.classList.contains('selection-toolbar'), items: [...m.querySelectorAll('.md-menu-item')].map((i) => i.textContent.trim()) }))
	};
})()`;

// The centre of the element `selector` names, in page coordinates.
const boxOf = (selector) => `(() => {
	const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
	return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
})()`;

// The middle of the first word in the table's cell at `row`, `col`, in page coordinates.
const cellPoint = (row, col) => `(() => {
	const cell = document.querySelectorAll('[role="table"] [data-table-row-idx="${row}"] > :is([role="cell"], [role="columnheader"])')[${col}];
	const r = cell.getBoundingClientRect();
	return { x: r.left + 24, y: (r.top + r.bottom) / 2 };
})()`;

// The middle of the `r` in the callout title's `words`, in page coordinates.
const TITLE_WORD_POINT = `(() => {
	const row = document.querySelector('[data-block-path="${JSON.stringify(CALLOUT_ROW)}"] [contenteditable="true"]');
	const title = [...row.childNodes].find((n) => n.nodeType === 3 && n.data.includes('words'));
	const range = document.createRange();
	range.setStart(title, title.data.indexOf('words') + 2);
	range.setEnd(title, title.data.indexOf('words') + 3);
	const r = range.getBoundingClientRect();
	return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
})()`;

// The centre of the open menu's row labelled `label`, in page coordinates, and whether it's enabled.
const menuItemBox = (label) => `(() => {
	const item = [...document.querySelectorAll('.md-menu-item')].find((i) => i.textContent.trim() === ${JSON.stringify(label)});
	const b = item?.getBoundingClientRect();
	return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, enabled: !item.disabled };
})()`;

// A tap on the toolbar's `action` row, mapped to the screen through block `index`; false when the
// toolbar shows no such row.
async function tapToolbar(ctx, action, index) {
	const row = await ctx.page.evaluate(boxOf(`[data-testid="toolbar-${action}"]`));
	if (!row) return false;
	const at = (await screenMap(ctx, index))(row.x, row.y);
	ctx.device.tap(at.x, at.y);
	return true;
}

// Chrome asks once per site before a page reads the clipboard; this taps Allow on that prompt, and
// stops early once `landed` says the read went through without one.
async function allowClipboardRead(ctx, name, landed) {
	for (let i = 0; i < 16; i++) {
		const allow = ctx.device.dumpNodes(`${name}-prompt`).find((n) => /^Allow/.test(n.text));
		if (allow) {
			ctx.device.screenshot(`${name}-prompt`);
			ctx.device.tap(centre(allow.box).x, centre(allow.box).y);
			return { shown: allow.text, afterTries: i + 1 };
		}
		if (await landed()) return { shown: null, afterTries: i + 1 };
		await sleep(500);
	}
	return { shown: null, afterTries: 16 };
}

// What a long press leaves: the word as the editor's range at `path` (a cell's, inside a table),
// painted in block `index` alone with no native range under it, the editor's two handles, and
// the toolbar as the only menu.
function ownedWordReasons(after, index, nodes, path = [index]) {
	const reasons = [];
	const { editor } = after;
	const inBlock =
		editor && json(editor.anchor.path) === json(path) && json(editor.focus.path) === json(path);
	if (!inBlock || same(editor, { anchor: editor.focus, focus: editor.focus }))
		reasons.push(`the long press left ${json(editor)}, not the word at ${json(path)}`);
	if (!after.nativeCollapsed) reasons.push('a native range stands under the word');
	if (!after.painted || after.paintedIn.some((path) => path !== `[${index}]`))
		reasons.push(`the paint covers ${json(after.paintedIn)}, not block ${index} alone`);
	if (after.handles.length !== 2) reasons.push(`${after.handles.length} editor handle(s), not 2`);
	const chrome = nodes.filter((n) => !n.inPage).map((n) => n.text || n.desc);
	if (chrome.length) reasons.push(`Chrome's own menu shows (${chrome.join(', ')})`);
	const menus = after.menus.map((m) => (m.toolbar ? 'toolbar' : 'menu'));
	if (json(menus) !== json(['toolbar']))
		reasons.push(`the editor shows ${json(menus)}, not the toolbar alone`);
	return reasons;
}

const MENU_WORDS = new Set(['Cut', 'Copy', 'Paste', 'Paste as plain text', 'Select all', 'Share']);

// Every menu item on screen, from a dump of every window, and whether it sits inside Chrome's web
// content (the editor's) or outside it (Chrome's own floating toolbar).
function menuNodes(ctx, name) {
	ctx.device.dumpNodes(name, '--windows');
	const xml = readFileSync(path.join(ctx.out, `${name}.xml`), 'utf8');
	const open = [];
	const found = [];
	for (const [tag, selfClosing] of xml.matchAll(/<node\b[^>]*?(\/?)>|<\/node>/g)) {
		if (tag === '</node>') {
			open.pop();
			continue;
		}
		const attr = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? '';
		const node = { text: attr('text'), desc: attr('content-desc'), cls: attr('class') };
		if (MENU_WORDS.has(node.text || node.desc))
			found.push({ ...node, inPage: open.some((n) => n.cls === 'android.webkit.WebView') });
		if (!selfClosing) open.push(node);
	}
	return found;
}

// The strip's frame in page coordinates, how far it and the page have scrolled, and the caption.
const CAROUSEL_STATE = `(() => {
	const strip = document.querySelector('.carousel .block-list');
	const frame = document.querySelector('.carousel [data-picture-line]').closest('.block-host');
	const r = frame.getBoundingClientRect();
	const s = strip.getBoundingClientRect();
	return {
		left: s.left, width: s.width, mid: (r.top + r.bottom) / 2,
		scrolled: strip.scrollLeft, slide: strip.clientWidth,
		page: document.querySelector('.editor').scrollTop + window.scrollY,
		caption: document.querySelector('.carousel-caption')?.textContent.trim() ?? null
	};
})()`;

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

// Page coordinates to screen pixels, through block `index`'s editable and its screen box.
async function screenMap(ctx, index) {
	const box = await ctx.device.paragraphBox(lineText(await source(ctx), index), 'screen-map');
	const ed = await ctx.page.evaluate(`(() => {
		const r = document.querySelector('[data-block-path="[${index}]"] [contenteditable="true"]').getBoundingClientRect();
		return { left: r.left, top: r.top, width: r.width };
	})()`);
	const scale = (box.x2 - box.x1) / ed.width;
	return (x, y) => ({ x: box.x1 + (x - ed.left) * scale, y: box.y1 + (y - ed.top) * scale });
}

// The editor's handle at `end` in screen pixels: its centre, and the range end it drags, which it
// hangs below, beside the end's side.
async function handleOnScreen(ctx, index, end) {
	const toScreen = await screenMap(ctx, index);
	const r = await ctx.page.evaluate(`(() => {
		const b = document.querySelector('.selection-handle[data-handle="${end}"]')?.getBoundingClientRect();
		return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, pointX: ${end === 'end' ? 'b.left' : 'b.right'}, pointY: b.top - 8 };
	})()`);
	if (!r) return null;
	const at = toScreen(r.x, r.y);
	const point = toScreen(r.pointX, r.pointY);
	return { x: at.x, y: at.y, pointX: point.x, pointY: point.y };
}

// Types on Gboard's own keys. A keyboard off screen comes up by a tap on the caret's paragraph, and
// one still sliding in lists its top rows first, so it's read again, never tapped at.
async function typeOnGboard(ctx, name, index) {
	const whole = (keys) => keys.has('h') && keys.has(' ');
	let keys = ctx.device.gboardKeys(`${name}-windows`);
	for (let attempt = 1; !whole(keys) && attempt <= 4; attempt++) {
		if (keys.has('h')) await sleep(300);
		else await tapCaret(ctx, index, `${name}-retap`);
		keys = ctx.device.gboardKeys(`${name}-windows`);
	}
	ctx.device.screenshot(`${name}-keyboard`);
	if (!whole(keys))
		throw new Error(`Gboard never showed its keys on screen (${ctx.device.gboardMode()})`);
	for (const ch of ` ${WORD} `) {
		await tapGboard(ctx, ch === ' ' ? 'Space' : ch, keys.get(ch));
		await sleep(400);
	}
}

// Taps one of Gboard's keys once the whole keyboard is on screen, never tapping it up (a page tap
// would end the row's range or caret), then waits for the source to read `want`.
async function tapGboardKey(ctx, name, key, want) {
	// Space sits on the last row, which a keyboard still sliding in lists last.
	const whole = (keys) => keys.has(' ') && keys.has(key);
	let keys = ctx.device.gboardKeys(`${name}-windows`);
	for (let i = 0; i < 10 && !whole(keys); i++) {
		await sleep(300);
		keys = ctx.device.gboardKeys(`${name}-windows`);
	}
	ctx.device.screenshot(`${name}-keyboard`);
	if (!whole(keys))
		return [
			`Gboard showed no ${key} key (${ctx.device.gboardMode()}, ime ${ctx.device.imeShown()})`
		];
	await tapGboard(ctx, key, keys.get(key));
	let text = await source(ctx);
	for (let i = 0; i < 40 && text !== want; i++) {
		await sleep(250);
		text = await source(ctx);
	}
	ctx.device.screenshot(name);
	return text === want ? [] : [`${key} left ${json(text)}, not ${json(want)}`];
}

// Taps block `index`, records the typing, and expects the word (between spaces) at the caret.
async function typeWord(ctx, index, name, type) {
	const result = { name };
	try {
		await ctx.page.evaluate('window.__test.startInputRecording({ includeText: true })');
		const { selection, attempt } = await tapCaret(ctx, index, name);
		result.caret = selection;
		result.tapAttempts = attempt;
		const before = await source(ctx);
		const at = before.indexOf(lineText(before, index)) + selection.focus.offset;
		result.expected = `${before.slice(0, at)} ${WORD} ${before.slice(at)}`;
		result.typing = await type();
		for (let i = 0; i < 40 && (await source(ctx)) !== result.expected; i++) await sleep(250);
		result.actual = await source(ctx);
	} catch (error) {
		result.error = String(error?.stack ?? error);
	}
	ctx.device.screenshot(name);
	result.recording = await ctx.page
		.evaluate('window.__test.stopInputRecording()')
		.catch(() => null);
	writeFileSync(path.join(ctx.out, `${name}.recording.json`), json(result.recording));
	return result;
}

function landedReasons(label, typed) {
	if (typed.error) return [`${label}: ${typed.error.split('\n')[0]}`];
	return typed.actual === typed.expected
		? []
		: [`${label}: expected ${json(typed.expected)}, got ${json(typed.actual)}`];
}

function summary(typed) {
	const { recording, ...rest } = typed;
	return { ...rest, shape: shape(recording) };
}
