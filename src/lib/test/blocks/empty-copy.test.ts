// @vitest-environment jsdom
// Miss-analysis: the empty-copy rule lived on the menu's take only, and no test drove a copy event with nothing to copy.
// A copy or a cut with nothing in it leaves the clipboard as it was and the browser's own command
// uncancelled, as a browser's Ctrl+C over a caret does, on every route a copy takes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TextEditableBlock from '#lib/components/blocks/text/TextEditableBlock.svelte';
import { createEditorRootClipboard } from '#lib/components/editor-root/clipboard.js';
import { runClipboardAction } from '#lib/components/menu/clipboard-actions.js';
import { copyBlockToClipboard } from '#lib/browser/clipboard.js';
import { registerEditor, __resetActiveEditorForTests } from '#lib/active-editor.js';
import {
	createSelectionState,
	type SelectionState
} from '#lib/selection/selection-state.svelte.js';
import { fingerPress } from '#lib/selection/pointer-gesture.js';
import { parse } from '#lib/core/parser.js';
import type { CrossBlockHandlers } from '#lib/selection/cross-block/dispatch.js';
import { mountBlock } from '#lib/test/harness/mount-block.js';
import { placeCaret } from '#lib/test/harness/mount-editor.svelte.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { freshBytes } from '#lib/test/harness/copied-text.js';
import {
	StubDataTransfer,
	dispatchClipboardEvent,
	installClipboardEvents,
	installSystemClipboard,
	setCommandFires,
	systemClipboard,
	takeCommandClipboard
} from '#lib/test/harness/clipboard-events.js';
import { mountCell } from './table/mount-cell';
import { mountCode } from './code/mount-code';

interface Mounted {
	el: HTMLElement;
	path: number[];
	/** A raw offset inside the block's text. */
	at: number;
	selection: SelectionState;
	edits: () => number;
	dispose(): Promise<void>;
}

const BLOCKS: Record<string, () => Mounted> = {
	'a paragraph': () => {
		const selection = createSelectionState();
		const m = mountBlock(TextEditableBlock, {
			source: 'hello world\n',
			overrides: { services: { selection } }
		});
		const el = m.target.querySelector<HTMLElement>('.text-editable-block')!;
		const edits = () => vi.mocked(m.blockEdit.updateBlockContent).mock.calls.length;
		return { el, path: [0], at: 2, selection, edits, dispose: m.dispose };
	},
	'a table cell': () => {
		const m = mountCell('hello world');
		const edits = () => vi.mocked(m.blockEdit.updateBlockContent).mock.calls.length;
		return { el: m.el, path: [0, 1, 0], at: 2, selection: m.selection, edits, dispose: m.dispose };
	},
	'a code body': () => {
		const selection = createSelectionState();
		const m = mountCode('```\nhello world\n```\n', { services: { selection } });
		const edits = () => vi.mocked(m.blockEdit.updateBlockContent).mock.calls.length;
		return { el: m.el, path: [0], at: 6, selection, edits, dispose: m.dispose };
	}
};

/** Where the selection holds nothing: the browser's caret, or a range the editor holds whose ends
 *  met (a handle dragged onto the other). */
const NOTHING: Record<string, (selection: SelectionState, path: number[], at: number) => void> = {
	'a caret': () => {},
	'a collapsed editor range': (selection, path, at) => {
		const press = fingerPress({ pointerType: 'touch', pointerId: 1 })!;
		selection.ownBlockRange({ path, offset: at }, { path, offset: at }, press);
	}
};

let mounted: Mounted | null = null;
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
	systemClipboard.set('text/plain', 'earlier');
});
afterEach(async () => {
	await mounted?.dispose();
	mounted = null;
	__resetActiveEditorForTests();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe('a copy or cut over nothing in a block', () => {
	for (const [block, mount] of Object.entries(BLOCKS)) {
		for (const [state, hold] of Object.entries(NOTHING)) {
			for (const type of ['copy', 'cut'] as const) {
				it(`${block}, ${state}: a ${type} writes nothing and leaves the browser's own`, async () => {
					mounted = mount();
					placeCaret(mounted.el, mounted.at);
					hold(mounted.selection, mounted.path, mounted.at);
					const data = new StubDataTransfer();

					const event = dispatchClipboardEvent(mounted.el, type, data);
					await Promise.resolve();

					expect(data.types).toEqual([]);
					expect(event.defaultPrevented).toBe(false);
					expect(mounted.edits()).toBe(0);
				});
			}
		}
	}

	// The browser's own copy would write a line break for the break alone, where the block holds nothing.
	it(`a copy of an empty block's placeholder break cancels the browser's and writes nothing`, () => {
		const selection = createSelectionState();
		const doc = parse('a\n');
		doc.children[0].raw = '';
		const m = mountBlock(TextEditableBlock, { doc, overrides: { services: { selection } } });
		mounted = { el: m.target, path: [0], at: 0, selection, edits: () => 0, dispose: m.dispose };
		const el = m.target.querySelector<HTMLElement>('.text-editable-block')!;
		expect(el.querySelector('br')).not.toBeNull();
		el.focus();
		window.getSelection()!.selectAllChildren(el);
		const data = new StubDataTransfer();

		const event = dispatchClipboardEvent(el, 'copy', data);

		expect(data.types).toEqual([]);
		expect(event.defaultPrevented).toBe(true);
	});

	it(`a cell menu's Copy over a caret leaves the clipboard's earlier text`, async () => {
		const cell = mountCell('hello world');
		mounted = { ...cell, path: [0, 1, 0], at: 2, edits: () => 0 };

		await cell.ref().applyMenuClipboard!('copy', { start: 2, end: 2 });

		expect(takeCommandClipboard()?.types).toEqual([]);
		expect(systemClipboard.get('text/plain')).toBe('earlier');
	});
});

describe('a copy or cut over a collapsed editor range at the editor root', () => {
	function root() {
		const el = document.body.appendChild(document.createElement('div'));
		registerEditor(el);
		const selection = createSelectionState();
		const press = fingerPress({ pointerType: 'touch', pointerId: 1 })!;
		selection.ownBlockRange({ path: [0], offset: 2 }, { path: [0], offset: 2 }, press);
		const doc = parse('hello\n\nworld\n');
		const deleted = vi.fn(async () => {});
		const crossBlock = {
			performCrossBlockCut: deleted,
			reading: fixtureReading(),
			bytes: freshBytes(() => doc)
		} as unknown as CrossBlockHandlers;
		const clipboard = createEditorRootClipboard({
			selection,
			getDoc: () => doc,
			crossBlock,
			getBlockComponent: () => null,
			isHostChrome: () => false
		});
		return { el, clipboard, deleted };
	}

	for (const type of ['copy', 'cut'] as const) {
		it(`a ${type} landing on the body writes nothing and leaves the browser's own`, async () => {
			const { el, clipboard, deleted } = root();
			const data = new StubDataTransfer();
			const event = new Event(type, { cancelable: true });
			Object.defineProperties(event, {
				target: { value: document.body },
				clipboardData: { value: data }
			});

			if (type === 'copy') clipboard.handleCopy(event as ClipboardEvent, el);
			else clipboard.handleCut(event as ClipboardEvent, el);
			await Promise.resolve();

			expect(data.types).toEqual([]);
			expect(event.defaultPrevented).toBe(false);
			expect(deleted).not.toHaveBeenCalled();
		});

		// WebKit's command fires nothing over the lone caret under the range, so the take writes.
		it(`a menu's ${type} leaves the clipboard's earlier text`, async () => {
			const { clipboard, deleted } = root();
			setCommandFires(false);

			await runClipboardAction(type, {
				take: () => clipboard.takeForMenu(),
				pasteTarget: () => null,
				copyOf: () => null
			});

			expect(systemClipboard.get('text/plain')).toBe('earlier');
			expect(deleted).not.toHaveBeenCalled();
		});
	}
});

describe('a whole block copied with no text in it', () => {
	// The code rail's Copy over an empty fence, and the block menu's Copy, write through here.
	it('leaves the clipboard as it was and answers that nothing was copied', async () => {
		expect(await copyBlockToClipboard({ text: '\n' })).toBe(false);
		expect(systemClipboard.get('text/plain')).toBe('earlier');
	});
});
