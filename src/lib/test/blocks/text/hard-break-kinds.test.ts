// @vitest-environment jsdom
// A block whose text can't hold a hard break (one line, or no inline text) answers Shift+Enter and
// a soft keyboard's line break as Enter; text that can hold one keeps writing its backslash.
// Miss-analysis: every Shift+Enter row ran in a paragraph or pinned a heading's `# H\ #` as the
// rule, so no row asked whether the kind could hold the break it was given.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	placeCaret,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	dispatchBeforeInput,
	insertBy,
	pressHardwareKey
} from '#lib/test/harness/insertion-routes.js';
import { settleEditor } from '#lib/test/harness/settle.js';
import { cellAt } from '#lib/test/blocks/table/mount-table.js';
import { definePlugin, lineBlock } from '#lib/plugin.js';
import {
	getAllRegisteredKinds,
	getBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const pin = lineBlock({
	name: 'pin',
	label: 'Pin',
	match: /^~~ (?<text>.*)$/,
	sample: '~~ a pin',
	insert: { none: 'a test block type' }
});
// A one-line block whose text is Markdown: its one line, not a missing inline parse, keeps the
// backslash out.
const note = lineBlock({
	name: 'note',
	label: 'Note',
	match: /^!! (?<text>.*)$/,
	body: 'markdown',
	sample: '!! a note',
	insert: { none: 'a test block type' }
});
const pins = definePlugin({
	name: 'pins',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [pin, note] })
});

interface Row {
	name: string;
	kind: string;
	source: string;
	path: number[];
	at: number;
	modes?: PresentationMode[];
}

/** Each kind whose text holds no hard break, inside its text and at its end. */
const ACTS_AS_ENTER: Row[] = [
	{ name: 'inside a heading', kind: 'heading', source: '# head\n', path: [0], at: 4 },
	{ name: 'at a heading’s end', kind: 'heading', source: '# head\n', path: [0], at: 6 },
	{
		name: 'inside a heading with a closing run',
		kind: 'heading',
		source: '# head #\n',
		path: [0],
		at: 4
	},
	{
		name: 'at the end of a heading with a closing run',
		kind: 'heading',
		source: '# head #\n',
		path: [0],
		at: 6
	},
	{
		name: 'inside a heading in a quote',
		kind: 'heading',
		source: '> # head\n',
		path: [0, 0],
		at: 4
	},
	{
		name: 'inside a one-line plugin block',
		kind: 'pins/pin',
		source: '~~ a pin\n',
		path: [0],
		at: 5
	},
	{
		name: 'at a one-line plugin block’s end',
		kind: 'pins/pin',
		source: '~~ a pin\n',
		path: [0],
		at: 8
	},
	{
		name: 'inside a one-line Markdown plugin block',
		kind: 'pins/note',
		source: '!! a note\n',
		path: [0],
		at: 6
	},
	{
		name: 'at a one-line Markdown plugin block’s end',
		kind: 'pins/note',
		source: '!! a note\n',
		path: [0],
		at: 9
	},
	{
		name: 'inside a link definition',
		kind: 'linkReferenceDefinition',
		source: '[id]: /url\n',
		path: [0],
		at: 8
	},
	{
		name: 'on a setext underline',
		kind: 'setextHeading',
		source: 'head\n===\n',
		path: [0],
		at: 6,
		modes: ['source']
	}
];

/** Text that holds a hard break, the kinds with a line break of their own, and raw text whose
 *  Enter would break the block apart, so it keeps the backslash: none of them moves. */
const KEEPS_ITS_BREAK: (Row & { written: string })[] = [
	{
		name: 'indented code',
		kind: 'indentedCode',
		source: '    code\n',
		path: [0],
		at: 6,
		written: '    co\\\nde\n'
	},
	{
		name: 'an HTML block',
		kind: 'htmlBlock',
		source: '<div>\nhtml\n</div>\n',
		path: [0],
		at: 8,
		written: '<div>\nht\\\nml\n</div>\n'
	},
	{
		name: 'a paragraph',
		kind: 'paragraph',
		source: 'head\n',
		path: [0],
		at: 2,
		written: 'he\\\nad\n'
	},
	{
		name: 'a setext title',
		kind: 'setextHeading',
		source: 'head\n===\n',
		path: [0],
		at: 2,
		written: 'he\\\nad\n===\n'
	},
	{
		name: 'fenced code',
		kind: 'fencedCode',
		source: '```\ncode\n```\n',
		path: [0],
		at: 6,
		written: '```\nco\nde\n```\n'
	},
	{
		name: 'a table cell',
		kind: 'tableCell',
		source: '| a | b |\n| - | - |\n| cd | e |\n',
		path: [0, 1, 0],
		at: 1,
		written: '| a | b |\n| - | - |\n| c<br>d | e |\n'
	}
];

const MODES: PresentationMode[] = ['source', 'live'];

const BREAKS: [string, (el: HTMLElement) => Promise<unknown>][] = [
	['Shift+Enter', (el) => pressHardwareKey(el, { key: 'Enter', shiftKey: true })],
	['a soft keyboard’s line break', async (el) => dispatchBeforeInput(el, 'insertLineBreak')]
];

type Editor = MountedEditor<EditorTestSurface>;

async function mountAt(row: Row, mode: PresentationMode): Promise<Editor> {
	const editor = mountEditor<EditorTestSurface>({
		source: row.source,
		presentationMode: mode,
		plugins: [pins]
	});
	await settleEditor();
	// A cell sits in its table's grid, which the block lookup doesn't reach.
	const el = row.kind === 'tableCell' ? cellAt(editor, 1, 0) : surfaceAt(editor, row.path);
	placeCaret(el, row.at);
	await settleEditor();
	return editor;
}

const focused = () => document.activeElement as HTMLElement;
const caret = (editor: Editor) => editor.instance.__test.getPathSelection()?.focus;

/** The bytes and caret after `act`, then after a letter typed where the caret went. */
async function outcome(editor: Editor, act: () => Promise<unknown>) {
	await act();
	await settleEditor();
	const after = { source: editor.source(), caret: caret(editor) };
	await pressHardwareKey(focused(), { key: 'x' });
	await settleEditor();
	return { ...after, typed: editor.source() };
}

describe.each(ACTS_AS_ENTER)('$name', (row) => {
	for (const mode of row.modes ?? MODES)
		for (const [gesture, act] of BREAKS)
			it(`${mode}: ${gesture} writes what Enter writes`, async () => {
				const twin = await mountAt(row, mode);
				const enter = await outcome(twin, () => pressHardwareKey(focused(), { key: 'Enter' }));
				await twin.destroy();

				const editor = await mountAt(row, mode);
				expect(editor.instance.getBlockKindAt(row.path)).toBe(row.kind);
				expect(await outcome(editor, () => act(focused()))).toEqual(enter);
			});
});

describe.each(ACTS_AS_ENTER.filter((row) => row.at < 6))('over a selection $name', (row) => {
	for (const mode of row.modes ?? MODES)
		it(`${mode}: Shift+Enter writes what Enter writes`, async () => {
			const over = async (key: KeyboardEventInit) => {
				const editor = await mountAt(row, mode);
				selectRange(surfaceAt(editor, row.path), row.at - 1, row.at + 1);
				const result = await outcome(editor, () => pressHardwareKey(focused(), key));
				await editor.destroy();
				return result;
			};
			expect(await over({ key: 'Enter', shiftKey: true })).toEqual(await over({ key: 'Enter' }));
		});
});

describe.each(KEEPS_ITS_BREAK)('$name keeps its own break', (row) => {
	for (const mode of MODES)
		it(`${mode}: Shift+Enter`, async () => {
			const editor = await mountAt(row, mode);
			await pressHardwareKey(focused(), { key: 'Enter', shiftKey: true });
			await settleEditor();
			expect(editor.source()).toBe(row.written);
		});
});

// The other way a break waits for the next letter: a write whose text ends on an open line.
describe.each(MODES)('%s mode: an IME commit ending in a break at a heading’s end', (mode) => {
	it('lands as typed, with no break waiting', async () => {
		const editor = await mountAt(ACTS_AS_ENTER[1], mode);
		await insertBy('composition', focused(), 'a\\\n');
		await settleEditor();
		expect(editor.source()).toBe('# heada\\\n\n');
	});
});

// G4.438: a kind that binds the hard-break command gets a row above, so a new kind can't take a
// backslash it can't hold unseen. Title rows bind it to write nothing (`title-row-one-line.test.ts`).
describe('every built-in kind binding the hard break', () => {
	it('has a row', () => {
		const rowed = new Set([...ACTS_AS_ENTER, ...KEEPS_ITS_BREAK].map((row) => row.kind));
		// The fallback for bytes no opener took: no document reads as it.
		const unreachable = new Set(['unrecognized']);
		const binding = getAllRegisteredKinds().filter((kind) =>
			getBlockKindDescriptor(kind).keymap?.some((b) => b.command === 'block.hardBreak')
		);
		expect(binding.filter((kind) => !rowed.has(kind) && !unreachable.has(kind))).toEqual([]);
	});
});
