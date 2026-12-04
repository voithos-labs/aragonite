// @vitest-environment jsdom
// One line of quote markers alone, pasted where a quote holds the caret, writes the bytes the typed
// markers write there: the quote around it never takes in a marker that holds nothing.
// Miss-analysis: every taken-in row pasted a quote that held text, so none saw one holding nothing
// leave no byte.
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { pointAtByte } from '#lib/selection/range-bytes.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { insertBy } from '#lib/test/harness/insertion-routes.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { mountCase, pasteGesture, placeRange } from '../range-laws/gestures';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(async () => {
	await destroyMountedEditors();
	takeDevWarns();
});

/** `text` pasted, or typed, at `‸` or over `⟦ ⟧`: the bytes it leaves; no dev check may fire. */
async function put(marked: string, mode: PresentationMode, text: string, typed: boolean) {
	const editor = mountCase(marked.replace(/[‸⟦⟧]/g, ''), mode);
	await editor.settle();
	const doc = measured(editor.instance.__test.getDocument());
	const from = marked.search(/[‸⟦]/);
	const to = marked.includes('⟦') ? marked.indexOf('⟧') - 1 : from;
	const anchor = pointAtByte(doc, from)!;
	const focus = pointAtByte(doc, to)!;
	expect(await placeRange(editor, { anchor, focus })).toBe(true);
	// Each key goes to the element holding focus then: a typed `>` can re-render the block.
	if (typed)
		for (const ch of text) {
			await insertBy('hardware key', document.activeElement as HTMLElement, ch);
			await editor.settle();
		}
	else await pasteGesture(editor, { 'text/plain': text }, 'key');
	const bytes = editor.source();
	expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
	await destroyMountedEditors();
	return bytes;
}

const QUOTED: [name: string, marked: string, clip: string][] = [
	['a quote marker at a quote text start', '> ‸hello\n>\n> world\n', '>'],
	['a quote marker over a range across quote paragraphs', '> ⟦hello\n>\n> wo⟧rld\n', '>'],
	['a quote marker on an empty quote line', '> a\n>\n> ‸\n> last\n', '>'],
	['a quote marker and its space at a quote text start', '> ‸hello\n', '> '],
	['two quote markers at a quote text start', '> ‸hello\n', '> >'],
	['a quote marker in a quote inside an item', '- > ‸hello\n', '>'],
	['a quote marker in a nested quote', '> > ‸hello\n', '>'],
	['a quote marker at a later line start of a quote paragraph', '> a\n> ‸b\n', '>']
];

// A blank quote line the edit adds is spelled bare (`>`) by the paste and as its own line was by the
// typed letter, so the two compare with those lines bare.
const bareBlank = (source: string) => source.replace(/^((?:> ?)*>) $/gm, '$1');

for (const mode of ['source', 'live'] as const)
	for (const [name, marked, clip] of QUOTED)
		it(`${mode}: ${name} writes the typed key's bytes`, async () => {
			const typed = await put(marked, mode, clip, true);
			expect(bareBlank(await put(marked, mode, clip, false))).toBe(bareBlank(typed));
		});

// Kept as before: a list's marker joins the caret's item, a clipboard with an ending reads as
// blocks, and with no quote around the caret nothing takes the marker in.
const KEPT: [name: string, marked: string, clip: string, left: string][] = [
	['a bullet marker at an item text start', '- ‸hello\n', '- ', '- hello\n'],
	['a bullet marker in an empty item', '- a\n- ‸\n', '- ', '- a\n- \n'],
	['a quote marker with its line ending', '> ‸hello\n', '>\n', '>\n> hello\n'],
	['a quote with text', '> ‸hello\n', '> quoted', '> quotedhello\n'],
	['a quote marker at a heading text start', '# ‸hello\n', '>', '>\n# hello\n']
];

for (const mode of ['source', 'live'] as const)
	for (const [name, marked, clip, left] of KEPT)
		it(`${mode}: ${name} keeps its bytes`, async () => {
			expect(await put(marked, mode, clip, false)).toBe(left);
		});
