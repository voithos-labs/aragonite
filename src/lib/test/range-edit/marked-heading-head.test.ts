// @vitest-environment jsdom
// Live mode: a cut with only hidden opening markers between a block's text start and the caret is a
// cut at the text start, so Enter at `# **‸Bold**` moves the whole heading down,
// `#` and all, in one undo step, on every route that cuts a block at a caret.
// Miss-analysis: every heading-head row used a plain heading, whose text start is a caret stop, so
// no row put a hidden opener between the `#` and the caret, where live mode's Home lands.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { definePlugin, mark } from '#lib/plugin.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { describeConvergence } from '#lib/test/harness/parse-converged.js';
import { EDITOR_SYNTAX_PLUGINS } from '#lib/test/behavior/corpus.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { mountEditor } from '#lib/test/harness/mount-editor.svelte.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { pointAtByte } from '#lib/selection/range-bytes.js';
import { placeRange, runHistory, type Editor } from '../range-laws/gestures';

beforeAll(installLayoutStubs);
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
	['a plugin mark', '==‸hi==']
];

const ATX = (run: string) => `# ${run} title\n\nbody\n`;
const ROUTES: [name: string, Gesture, bytes: (m: string) => string][] = [
	['Enter', ENTER, (m) => `\n# ${m} title\n\nbody\n`],
	['Shift+Enter', SHIFT_ENTER, (m) => `\n# ${m} title\n\nbody\n`]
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
		'Enter in a quote',
		'> # **‸Bold** title\n>\n> body\n',
		ENTER,
		'>\n> # **Bold** title\n>\n> body\n'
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
		'Enter over text from the seat',
		'# **⟦Bo⟧ld** title\n\nbody\n',
		ENTER,
		'\n# **ld** title\n\nbody\n'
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
