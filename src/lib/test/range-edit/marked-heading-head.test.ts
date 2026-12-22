// @vitest-environment jsdom
// Live mode: a cut with only hidden opening markers between a block's text start and the caret is a
// cut at the text start, so Enter or a line-led paste at `# **‸Bold**` moves the whole heading down,
// `#` and all, in one undo step, on every route that cuts a block at a caret.
// Miss-analysis: every heading-head row used a plain heading, whose text start is a caret stop, and
// the block pastes kept their own byte test for text before the caret, which no marked row reached.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { definePlugin, mark } from '#lib/plugin.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { describeConvergence } from '#lib/test/harness/parse-converged.js';
import { EDITOR_SYNTAX_PLUGINS } from '#lib/test/behavior/corpus.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { mountEditor } from '#lib/test/harness/mount-editor.svelte.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { pointAtByte } from '#lib/selection/range-bytes.js';
import { pasteGesture, placeRange, runHistory, type Editor } from '../range-laws/gestures';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

const highlight = definePlugin({
	name: 'hl',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		inlines: [
			mark({
				name: 'highlight',
				label: 'Highlight',
				marker: '==',
				chord: 'Mod+Shift+h',
				sample: '==a=='
			})
		]
	})
});

type Gesture = (editor: Editor) => Promise<void>;

const key =
	(init: KeyboardEventInit): Gesture =>
	async (editor) => {
		await pressHardwareKey(document.activeElement as HTMLElement, init);
		await editor.settle();
	};
const ENTER = key({ key: 'Enter' });
const SHIFT_ENTER = key({ key: 'Enter', shiftKey: true });
const paste =
	(clip: string): Gesture =>
	(editor) =>
		pasteGesture(editor, { 'text/plain': clip }, 'key');
const insertMarkdown =
	(clip: string): Gesture =>
	(editor) =>
		pasteGesture(editor, { 'text/plain': clip }, 'insertMarkdown');

/** `marked` mounted in `mode`, `‸` a caret and `⟦…⟧` a range, where it places them. */
async function mounted(marked: string, mode: PresentationMode): Promise<Editor> {
	const editor = mountEditor<EditorTestSurface>({
		source: marked.replace(/[‸⟦⟧]/g, ''),
		presentationMode: mode,
		plugins: marked.includes('==') ? [...EDITOR_SYNTAX_PLUGINS, highlight] : EDITOR_SYNTAX_PLUGINS
	}) as Editor;
	await editor.settle();
	const from = marked.search(/[‸⟦]/);
	const to = marked.includes('⟧') ? marked.indexOf('⟧') - 1 : from;
	const doc = measured(editor.instance.__test.getDocument());
	const range = { anchor: pointAtByte(doc, from)!, focus: pointAtByte(doc, to)! };
	expect(await placeRange(editor, range), `placed in ${JSON.stringify(marked)}`).toBe(true);
	return editor;
}

/** The bytes `gesture` leaves at `marked`, then those after the letter `x`; no dev check fires. */
async function landed(marked: string, mode: PresentationMode, gesture: Gesture) {
	const editor = await mounted(marked, mode);
	await gesture(editor);
	const after = editor.source();
	expect(
		describeConvergence(editor.instance.__test.getDocument(), editor.instance.__test.getGrammar())
	).toBeNull();
	await key({ key: 'x' })(editor);
	const typed = editor.source();
	expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
	await destroyMountedEditors();
	return { after, typed };
}

/** Whether one undo after `gesture` gives `marked`'s document back. */
async function undoneInOne(marked: string, mode: PresentationMode, gesture: Gesture) {
	const editor = await mounted(marked, mode);
	await gesture(editor);
	await runHistory(editor, 'undo');
	const back = editor.source() === marked.replace(/[‸⟦⟧]/g, '');
	await destroyMountedEditors();
	return back;
}

// [name, the run with `‸` past its hidden openers]
const MARKS: [string, string][] = [
	['bold', '**‸Bold**'],
	['italics', '*‸it*'],
	['code', '`‸code`'],
	['a link', '[‸link](u)'],
	['strikethrough', '~~‸st~~'],
	['bold italics', '***‸bi***'],
	['italics in bold', '**_‸be_**'],
	['a plugin mark', '==‸hi=='],
	['an escape', '\\‸*esc']
];

const ATX = (run: string) => `# ${run} title\n\nbody\n`;
const ROUTES: [name: string, Gesture, bytes: (m: string) => string][] = [
	['Enter', ENTER, (m) => `\n# ${m} title\n\nbody\n`],
	['Shift+Enter', SHIFT_ENTER, (m) => `\n# ${m} title\n\nbody\n`],
	['a pasted line ending', paste('\n'), (m) => `\n# ${m} title\n\nbody\n`],
	[
		'a paste opening with a line ending',
		paste('\npara one'),
		(m) => `\n# para one${m} title\n\nbody\n`
	],
	[
		'a paste opening with a blank line',
		paste('\n\npara one'),
		(m) => `\n\n# para one${m} title\n\nbody\n`
	],
	[
		'insertMarkdown opening with a line ending',
		insertMarkdown('\npara one'),
		(m) => `\n# para one${m} title\n\nbody\n`
	]
];

describe('live: a cut past an ATX heading’s hidden openers moves the heading whole', () => {
	for (const [markName, run] of MARKS)
		for (const [route, gesture, bytes] of ROUTES)
			it(`${route} before ${markName}`, async () => {
				const m = run.replace('‸', '');
				expect((await landed(ATX(run), 'live', gesture)).after).toBe(bytes(m));
				expect(await undoneInOne(ATX(run), 'live', gesture)).toBe(true);
			});

	// Enter's new block is a fresh start, so the next letter lands as it does in a paragraph moved down.
	for (const [markName, run] of MARKS)
		it(`the letter after Enter before ${markName} lands as in a paragraph`, async () => {
			const heading = (await landed(ATX(run), 'live', ENTER)).typed;
			const paragraph = (await landed(`${run} title\n\nbody\n`, 'live', ENTER)).typed;
			expect(heading).toBe(paragraph.replace(/^\n/, '\n# '));
		});
});

// [name, marked, gesture, the bytes]
const ROWS: [string, string, Gesture, string][] = [
	[
		'Enter in an item',
		'- # **‸Bold** title\n- after\n',
		ENTER,
		'- \n- # **Bold** title\n- after\n'
	],
	[
		'a pasted line ending in an item',
		'- # `‸code` title\n- after\n',
		paste('\n'),
		'- \n- # `code` title\n- after\n'
	],
	[
		'Enter in a quote',
		'> # **‸Bold** title\n>\n> body\n',
		ENTER,
		'>\n> # **Bold** title\n>\n> body\n'
	],
	[
		'a paste opening with a line ending in a quote',
		'> # `‸code` title\n>\n> body\n',
		paste('\npara one'),
		'>\n> # para one`code` title\n>\n> body\n'
	],
	[
		'Enter in a setext title',
		'**‸Bold** title\n---\n\nbody\n',
		ENTER,
		'\n**Bold** title\n---\n\nbody\n'
	],
	[
		'Shift+Enter in a setext title',
		'`‸code` title\n---\n\nbody\n',
		SHIFT_ENTER,
		'\\\n`code` title\n---\n\nbody\n'
	],
	[
		'a pasted line ending in a setext title',
		'**‸Bold** title\n---\n\nbody\n',
		paste('\n'),
		'\n**Bold** title\n---\n\nbody\n'
	],
	[
		'Enter over text from the seat',
		'# **⟦Bo⟧ld** title\n\nbody\n',
		ENTER,
		'\n# **ld** title\n\nbody\n'
	],
	[
		'a paste opening with a line ending over text from the seat',
		'# `⟦co⟧de` title\n\nbody\n',
		paste('\npara one'),
		'\n# para one`de` title\n\nbody\n'
	],
	[
		'blocks ending in a paragraph',
		'# **‸Bold** title\n\nbody\n',
		paste('## h\n\nmore'),
		'## h\n\nmore\n# **Bold** title\n\nbody\n'
	],
	[
		'blocks ending in a paragraph, in an item',
		'- # `‸code` title\n- after\n',
		paste('> q\n\nmore'),
		'- > q\n\n  more\n  # `code` title\n- after\n'
	],
	[
		'a container its quote takes in',
		'> **‸Bold** text\n>\n> body\n',
		paste('> - a\n> - b'),
		'> - a\n> - b**Bold** text\n>\n> body\n'
	],
	[
		'a pasted line ending in a paragraph',
		'**‸Bold** text\n\nbody\n',
		paste('\n'),
		'\n**Bold** text\n\nbody\n'
	],
	[
		'a pasted line ending in a paragraph past an escape',
		'\\‸*esc text\n\nbody\n',
		paste('\n'),
		'\n\\*esc text\n\nbody\n'
	],
	[
		'a paste opening with a line ending in a paragraph',
		'`‸code` text\n\nbody\n',
		paste('\npara one'),
		'\npara one`code` text\n\nbody\n'
	]
];

describe('live: every route and block a cut at the text start reaches', () => {
	for (const [name, marked, gesture, want] of ROWS)
		it(name, async () => {
			expect((await landed(marked, 'live', gesture)).after).toBe(want);
			expect(await undoneInOne(marked, 'live', gesture)).toBe(true);
		});
});

// [name, mode, marked, gesture, the bytes]: the cuts the rule leaves where they were.
const KEPT: [string, PresentationMode, string, Gesture, string][] = [
	[
		'source, before the markers',
		'source',
		'# ‸**Bold** title\n\nbody\n',
		ENTER,
		'\n# **Bold** title\n\nbody\n'
	],
	[
		'source, between the markers and the text',
		'source',
		'# **‸Bold** title\n\nbody\n',
		ENTER,
		'# **\nBold** title\n\nbody\n'
	],
	[
		'source, a paste opening with a line ending there',
		'source',
		'# **‸Bold** title\n\nbody\n',
		paste('\npara one'),
		'# **\npara oneBold** title\n\nbody\n'
	],
	[
		'one letter into the bold',
		'live',
		'# **B‸old** title\n\nbody\n',
		ENTER,
		'# **B**\n**old** title\n\nbody\n'
	],
	[
		'the heading’s end',
		'live',
		'# **Bold** title‸\n\nbody\n',
		ENTER,
		'# **Bold** title\n\n\nbody\n'
	],
	['a plain heading', 'live', '# ‸Plain title\n\nbody\n', ENTER, '\n# Plain title\n\nbody\n'],
	[
		'text pasted before a blank line, which takes the run as a typed letter does',
		'live',
		'# **‸Bold** title\n\nbody\n',
		paste('para one\n\npara two'),
		'# **para one**\n\n**para twoBold** title\n\nbody\n'
	],
	[
		'markers over nothing, which the screen shows',
		'live',
		'**‸[](u)**\n\npara\n',
		ENTER,
		'**\n\n[](u)**\n\npara\n'
	],
	[
		'an image, which the screen shows',
		'live',
		'# ![img](u)‸ title\n\nbody\n',
		ENTER,
		'# ![img](u)\n title\n\nbody\n'
	]
];

describe('cuts that stay where the caret is', () => {
	for (const [name, mode, marked, gesture, want] of KEPT)
		it(`${mode}: ${name}`, async () => {
			expect((await landed(marked, mode, gesture)).after).toBe(want);
		});
});

// A clipboard that opens with a line ending at a plain heading's text start takes the heading down
// with its text, as Enter there does, and the rest of the clipboard goes in at the text start.
const PLAIN = '# ‸Title here\n\nAfter\n';
const PLAIN_ROWS: [string, string, string, string][] = [
	['a setext line', PLAIN, '\n===', '\n# ===Title here\n\nAfter\n'],
	['text', PLAIN, '\nx', '\n# xTitle here\n\nAfter\n'],
	['a line ending alone', PLAIN, '\n', '\n# Title here\n\nAfter\n'],
	['a blank line, then text', PLAIN, '\n\nx', '\n\n# xTitle here\n\nAfter\n'],
	[
		'a setext line, a closing run',
		'# ‸Title here #\n\nAfter\n',
		'\n===',
		'\n# ===Title here #\n\nAfter\n'
	],
	[
		'a setext line, in a quote',
		'> # ‸Title here\n>\n> After\n',
		'\n===',
		'>\n> # ===Title here\n>\n> After\n'
	],
	['text, in a quote', '> # ‸Title here\n>\n> After\n', '\nx', '>\n> # xTitle here\n>\n> After\n'],
	[
		'a setext line, in an item',
		'- # ‸Title here\n- After\n',
		'\n===',
		'- \n- # ===Title here\n- After\n'
	],
	[
		'a setext line, a setext title',
		'‸Title here\n===\n\nAfter\n',
		'\n===',
		'\n===Title here\n===\n\nAfter\n'
	],
	['text, mid-heading', '# Ti‸tle here\n\nAfter\n', '\nx', '# Ti\nxtle here\n\nAfter\n']
];

describe('a clipboard opening with a line ending at a plain heading’s text start', () => {
	for (const mode of ['source', 'live'] as const)
		for (const [name, marked, clip, want] of PLAIN_ROWS)
			it(`${mode}: ${name}`, async () => {
				expect((await landed(marked, mode, paste(clip))).after).toBe(want);
			});

	it('live: a line ending alone is Enter there, and text after it the next letters', async () => {
		expect((await landed(PLAIN, 'live', paste('\n'))).typed).toBe(
			(await landed(PLAIN, 'live', ENTER)).typed
		);
		const pasted = await landed(PLAIN, 'live', paste('\nx'));
		const entered = await landed(PLAIN, 'live', async (editor) => {
			await ENTER(editor);
			await key({ key: 'x' })(editor);
		});
		expect(pasted.typed).toBe(entered.typed);
	});
});
