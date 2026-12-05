// @vitest-environment jsdom
// A paste with the caret on a `:::` row's colons or name lands at the title's start, in both modes,
// and one over a selection inside the row edits the row's bytes (`plugin-contract.md` § Editable chrome).
// Miss-analysis: the title rows pasted only at the title's start or inside the title, where the
// place was already text, so no row put the caret or a selection on the marker the core reads as no text.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	placeCaret,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { deleteBy, insertBy } from '#lib/test/harness/insertion-routes.js';
import { installClipboardEvents } from '#lib/test/harness/clipboard-events.js';
import { mountCase, placeOwnedRange, type Editor } from '#lib/test/range-laws/gestures.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import type { PresentationMode } from '#lib/presentation-mode.js';

beforeAll(installLayoutStubs);
beforeAll(installClipboardEvents);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns().map((w) => w.tag)).toEqual([]);
});

const MODES: PresentationMode[] = ['source', 'live'];
const focused = () => document.activeElement as HTMLElement;

/** The editor with its caret at raw `at` of the row at `row`, stepped there from `from` (the title's
 *  start, or an untitled row's end), as ArrowLeft takes a live caret into the name. */
async function caretOnRow(
	source: string,
	mode: PresentationMode,
	row: number[],
	from: number,
	at: number
): Promise<Editor> {
	const editor = mountCase(source, mode);
	await editor.settle();
	for (const step of [from, at]) {
		placeCaret(surfaceAt(editor, row), step);
		// jsdom fires no `selectionchange` of its own.
		document.dispatchEvent(new Event('selectionchange'));
		await editor.settle();
	}
	return editor;
}

const TITLED = ':::tip Title\nin\n:::\n';
const UNTITLED = ':::tip\nin\n:::\n';
const QUOTED = '> :::tip Title\n> in\n> :::\n';

/** [where the caret stands, the document, the row, the arrival, the caret, the bytes after `X`] */
const CARETS: [string, string, number[], number, number, string][] = [
	['before the colons', TITLED, [0, 0], 7, 0, ':::tip XTitle\nin\n:::\n'],
	['between the colons', TITLED, [0, 0], 7, 1, ':::tip XTitle\nin\n:::\n'],
	['at the name’s start', TITLED, [0, 0], 7, 3, ':::tip XTitle\nin\n:::\n'],
	['inside the name', TITLED, [0, 0], 7, 4, ':::tip XTitle\nin\n:::\n'],
	['at the name’s end', TITLED, [0, 0], 7, 6, ':::tip XTitle\nin\n:::\n'],
	['inside an untitled name', UNTITLED, [0, 0], 6, 4, ':::tip X\nin\n:::\n'],
	['before an untitled row’s colons', UNTITLED, [0, 0], 6, 0, ':::tip X\nin\n:::\n'],
	['inside the name of a box in a quote', QUOTED, [0, 0, 0], 7, 4, '> :::tip XTitle\n> in\n> :::\n']
];

describe('a paste with the caret on a `:::` row’s marker', () => {
	for (const mode of MODES)
		for (const [name, source, row, from, at, bytes] of CARETS)
			it(`${mode}: ${name}`, async () => {
				const editor = await caretOnRow(source, mode, row, from, at);
				const depth = editor.instance.__test.getUndoStack().undo.length;
				await insertBy('paste', focused(), 'X');
				await editor.settle();
				expect(editor.source()).toBe(bytes);
				expect(editor.instance.__test.getUndoStack().undo.length).toBe(depth + 1);
			});

	it('source: the caret follows the paste, so the next paste joins it', async () => {
		const editor = await caretOnRow(TITLED, 'source', [0, 0], 7, 4);
		await insertBy('paste', focused(), 'X');
		await editor.settle();
		await insertBy('paste', focused(), 'Y');
		await editor.settle();
		expect(editor.source()).toBe(':::tip XYTitle\nin\n:::\n');
	});

	it('source: several lines go in as one line of the title', async () => {
		const editor = await caretOnRow(TITLED, 'source', [0, 0], 7, 4);
		await insertBy('paste', focused(), 'one\ntwo');
		await editor.settle();
		expect(editor.source()).toBe(':::tip one twoTitle\nin\n:::\n');
	});
});

/** [what is selected, the document, the row, the selection, the bytes after `X`] */
const RANGES: [string, string, number[], number, number, string][] = [
	['part of the name', TITLED, [0, 0], 4, 6, ':::tX Title\nin\n:::\n'],
	['the name and its gap', TITLED, [0, 0], 3, 7, ':::XTitle\nin\n:::\n'],
	['part of an untitled name', UNTITLED, [0, 0], 4, 6, ':::tX\nin\n:::\n'],
	['part of the name of a box in a quote', QUOTED, [0, 0, 0], 4, 6, '> :::tX Title\n> in\n> :::\n']
];

async function pastedOver(
	source: string,
	mode: PresentationMode,
	row: number[],
	from: number,
	to: number
): Promise<string> {
	const editor = mountCase(source, mode);
	await editor.settle();
	selectRange(surfaceAt(editor, row), from, to);
	await editor.settle();
	await insertBy('paste', focused(), 'X');
	await editor.settle();
	return editor.source();
}

describe('a paste over a selection inside a `:::` row’s marker edits the row', () => {
	for (const mode of MODES)
		for (const [name, source, row, from, to, bytes] of RANGES)
			it(`${mode}: ${name}`, async () => {
				expect(await pastedOver(source, mode, row, from, to)).toBe(bytes);
			});

	const NEXT: [PresentationMode, string, string][] = MODES.flatMap((mode) => [
		[mode, TITLED, ':::tXZ Title\nin\n:::\n'],
		[mode, UNTITLED, ':::tXZ\nin\n:::\n']
	]);
	it.each(NEXT)(
		'%s: the caret stays after the paste in the name, so the next letter joins it (%j)',
		async (mode, source, bytes) => {
			const editor = mountCase(source, mode);
			await editor.settle();
			selectRange(surfaceAt(editor, [0, 0]), 4, 6);
			await editor.settle();
			await insertBy('paste', focused(), 'X');
			await editor.settle();
			await insertBy('hardware key', focused(), 'Z');
			await editor.settle();
			expect(editor.source()).toBe(bytes);
		}
	);

	// The live selection of a title's whole text keeps its marker, so one reaching into the title
	// stands at the title's text.
	it('live: a selection from the name into the title stands at the title', async () => {
		expect(await pastedOver(TITLED, 'live', [0, 0], 4, 8)).toBe(':::tip Xitle\nin\n:::\n');
	});

	it('source: a selection from the name into the title edits the row', async () => {
		expect(await pastedOver(TITLED, 'source', [0, 0], 4, 8)).toBe(':::tXitle\nin\n:::\n');
	});

	it('a range the editor holds over part of the name, then Backspace, deletes it as text', async () => {
		const editor = mountCase(TITLED, 'source');
		await editor.settle();
		const range = { anchor: { path: [0, 0], offset: 4 }, focus: { path: [0, 0], offset: 6 } };
		await placeOwnedRange(editor, range);
		await deleteBy(focused(), 'Backspace');
		await editor.settle();
		expect(editor.source()).toBe(':::t Title\nin\n:::\n');
	});
});
