// @vitest-environment jsdom
// A plugin's draft `insert` and `insertBelow` land what the host's `insertMarkdown` lands where no
// paste rewrite is listed: the bytes, the caret, and the bytes after a typed letter, for the Markdown
// a plugin inserts (the insert rows, a picked card, a date).
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { definePlugin, type Editor } from '#lib/plugin.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { pointAtByte } from '#lib/selection/range-bytes.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { details } from '#packages/details/src/index.js';
import { emoji } from '#packages/emoji/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { toc } from '#packages/toc/src/index.js';
import { placeRange } from '../../range-laws/gestures';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(async () => {
	await destroyMountedEditors();
	takeDevWarns();
});

// The bundled plugins with syntax and no paste rewrite: admonitions' alert rewrite is left out.
const NO_REWRITES = [details, footnotes, latex, toc, emoji];

const PAYLOADS: [name: string, md: string][] = [
	['a bullet marker', '- '],
	['a to-do marker', '- [ ] '],
	['a quote marker', '> '],
	['a rule', '---\n'],
	['a fence', '```\n\n```\n'],
	['a table', '|  |  |\n| --- | --- |\n|  |  |\n'],
	['a ::: box', ':::note\n\n:::\n'],
	['a details block', '<details>\n<summary></summary>\n\n</details>\n'],
	['a card', '> card'],
	['a date', 'Sat Nov 28 2026']
];

const PLACES: [name: string, marked: string][] = [
	['after text', 'abc‸\n'],
	['mid-text', 'ab‸c\n'],
	['on an empty line', 'abc\n\n‸\n'],
	['in an item', '- a‸\n- b\n'],
	['in a quote', '> q‸\n']
];

let plugin: Editor | null = null;
const captured = definePlugin({
	name: 'draft-insert-probe',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ setup: (editor) => void (plugin = editor) })
});

type Insert = (
	host: { insertMarkdown: (md: string, o?: object) => Promise<boolean> },
	md: string
) => Promise<unknown>;

/** The bytes and caret `write` leaves at `‸`, then the bytes once `Z` is typed. */
async function landed(marked: string, mode: PresentationMode, write: Insert, md: string) {
	const editor = mountEditor<EditorTestSurface>({
		source: marked.replace('‸', ''),
		presentationMode: mode,
		plugins: [...NO_REWRITES, captured]
	});
	await editor.settle();
	const at = pointAtByte(measured(editor.instance.__test.getDocument()), marked.indexOf('‸'))!;
	expect(await placeRange(editor, { anchor: at, focus: at })).toBe(true);
	await write(editor.instance, md);
	await editor.settle();
	const row = { source: editor.source(), caret: editor.instance.__test.getPathSelection() };
	await pressHardwareKey(document.activeElement as HTMLElement, { key: 'Z' });
	await editor.settle();
	expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
	const typed = editor.source();
	await destroyMountedEditors();
	return { ...row, typed };
}

const PAIRS: [name: string, host: Insert, draft: Insert][] = [
	[
		'at the caret',
		(host, md) => host.insertMarkdown(md),
		(_, md) => plugin!.edit().insert(md).commit()
	],
	[
		'below',
		(host, md) => host.insertMarkdown(md, { placement: 'below' }),
		(_, md) => plugin!.edit().insertBelow(md).commit()
	]
];

for (const mode of ['source', 'live'] as const)
	for (const [placement, host, draft] of PAIRS)
		for (const [where, marked] of PLACES)
			for (const [what, md] of PAYLOADS)
				it(`${mode}: ${what} ${placement} ${where}`, async () => {
					const asked = await landed(marked, mode, host, md);
					expect(asked.source).not.toBe(marked.replace('‸', ''));
					expect(await landed(marked, mode, draft, md)).toEqual(asked);
				});
