// @vitest-environment jsdom
// G1.321: a range inside one block leaves one answer whichever route removes it: Mod+X, the menu's
// Cut, Backspace, Delete and the editor's own range, in bytes, caret and the letter typed next.
// Miss-analysis: the cut, the keys and the core each had rows of their own, and no row ran them
// over one range inside one block, so nothing could see which rule each route wrote with.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	selectRange,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { deleteBy, insertBy, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { blockNodeAt } from '#lib/tree-operations/node-primitives.js';
import { cellAt } from '#lib/test/blocks/table/mount-table.js';
import { caretOf } from '../range-laws/through-splice';
import {
	clipboardGesture,
	mountCase,
	placeOwnedRange,
	runHistory,
	type Editor
} from '../range-laws/gestures';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(destroyMountedEditors);

interface Shape {
	source: string;
	path: number[];
	/** The text the range covers, its first occurrence in the block's bytes. */
	take: string;
	/** The body cell the range sits in, for a table at `path`. */
	cell?: [row: number, col: number];
}

const SHAPES: Record<string, Shape> = {
	'a paragraph': { source: 'alpha bravo charlie\n', path: [0], take: 'bravo ' },
	'a paragraph, across bold': { source: 'alpha **bravo** charlie\n', path: [0], take: 'ha **br' },
	'a heading’s text': { source: '# Title text\n', path: [0], take: 'Title ' },
	'a callout’s title': { source: '> [!NOTE] Title here\n> body\n', path: [0, 0], take: 'Title ' },
	'a `:::` title': { source: ':::note Title here\nbody\n:::\n', path: [0, 0], take: 'Title ' },
	'a list item': { source: '- alpha bravo\n', path: [0, 0, 0], take: 'pha b' },
	'a shortcut reference': { source: '[foo] bar\n\n[foo]: http://x\n', path: [0], take: 'oo' },
	'a code body': { source: '```\nxyz\n```\n', path: [0], take: 'y' },
	'a code closer': { source: '```\nx\n```\n', path: [0], take: 'x\n```' },
	'a table cell': {
		source: '| a | b |\n| - | - |\n| abc | d |\n',
		path: [0],
		take: 'b',
		cell: [1, 0]
	},
	'a table cell, across bold': {
		source: '| a | b |\n| - | - |\n| a **bc** d | e |\n',
		path: [0],
		take: ' **b',
		cell: [1, 0]
	}
};
for (const [name, shape] of Object.entries({ ...SHAPES }))
	SHAPES[`${name}, CRLF`] = {
		...shape,
		source: shape.source.replace(/\n/g, '\r\n'),
		take: shape.take.replace(/\n/g, '\r\n')
	};

type Route = 'Mod+X' | 'the menu’s Cut' | 'Backspace' | 'Delete' | 'Backspace, range held';
const ROUTES: Route[] = ['Mod+X', 'the menu’s Cut', 'Backspace', 'Delete', 'Backspace, range held'];

function surfaceOf(editor: Editor, shape: Shape): HTMLElement {
	if (!shape.cell) return surfaceAt(editor, shape.path);
	return cellAt(editor, shape.cell[0], shape.cell[1], shape.path);
}

function rangeOf(editor: Editor, shape: Shape): [number, number] {
	const el = surfaceOf(editor, shape);
	const text = shape.cell
		? el.textContent!
		: blockNodeAt(editor.instance.__test.getDocument(), shape.path)!.raw;
	const at = text.indexOf(shape.take);
	if (at < 0) throw new Error(`"${shape.take}" is not in ${JSON.stringify(text)}`);
	return [at, at + shape.take.length];
}

const focused = () => (document.activeElement as HTMLElement | null) ?? document.body;

/** What `route` leaves over `shape`: the bytes, the caret, the bytes a letter typed then leaves,
 *  and the bytes one undo gives back. */
async function removeBy(shape: Shape, mode: PresentationMode, route: Route) {
	const editor = mountCase(shape.source, mode);
	await editor.settle();
	const [start, end] = rangeOf(editor, shape);
	if (route === 'Backspace, range held') {
		const point = (offset: number) => ({ path: shape.path, offset });
		expect(await placeOwnedRange(editor, { anchor: point(start), focus: point(end) })).toBe(true);
		await pressHardwareKey(focused(), { key: 'Backspace' });
	} else {
		selectRange(surfaceOf(editor, shape), start, end);
		await editor.settle();
		if (route === 'Mod+X') await clipboardGesture(editor, 'cut', 'key');
		else if (route === 'the menu’s Cut') await clipboardGesture(editor, 'cut', 'menu');
		else await deleteBy(focused(), route);
	}
	await editor.settle();
	const left = {
		bytes: editor.source(),
		caret: caretOf(editor) ?? editor.instance.__test.getPathSelection()
	};
	await runHistory(editor, 'undo');
	const undone = editor.source();
	await runHistory(editor, 'redo');
	await insertBy('hardware key', focused(), 'q');
	await editor.settle();
	const typed = editor.source();
	await destroyMountedEditors();
	return { ...left, undone, typed };
}

describe('every route over a range inside one block leaves one answer', () => {
	for (const mode of ['source', 'live'] as const)
		for (const [name, shape] of Object.entries(SHAPES))
			it(`${mode}, ${name}`, async () => {
				const cut = await removeBy(shape, mode, 'Mod+X');
				expect(cut.bytes, 'the cut removed nothing').not.toBe(shape.source);
				expect(cut.undone, 'one undo').toBe(shape.source);
				// The long-press harness holds a range in a prose block's surface, never a cell's.
				const routes = ROUTES.slice(1).filter((r) => !shape.cell || r !== 'Backspace, range held');
				for (const route of routes) {
					const left = await removeBy(shape, mode, route);
					expect(left, route).toEqual(cut);
				}
			});
});

// A key completes the line it leaves, as the same key at a caret does; a cut is a command and
// completes none (stage 5 ruling 75 (b)). Pinned so a route that moves sides shows here.
describe('`$$x` with `x` selected: the keys complete the math block, the cut does not', () => {
	const shape: Shape = { source: '$$x\n', path: [0], take: 'x' };
	for (const mode of ['source', 'live'] as const)
		it(mode, async () => {
			for (const route of ['Mod+X', 'the menu’s Cut', 'Backspace, range held'] as const)
				expect((await removeBy(shape, mode, route)).bytes, route).toBe('$$\n');
			for (const route of ['Backspace', 'Delete'] as const)
				expect((await removeBy(shape, mode, route)).bytes, route).toBe('$$\n\n$$\n');
		});
});
