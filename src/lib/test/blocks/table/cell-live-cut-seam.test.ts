// @vitest-environment jsdom
// A live cut through hidden delimiter runs closes and reopens them (live-mode.md § 4.5) on every
// destructive cell path: the event cut, the menu cut, and typing or deleting over a selection.
// Miss-analysis: cell unit tests covered only escaping, and the cell e2e cases drove only paste.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mountCell, type MountedCell } from './mount-cell';
import { settleEditor } from '#lib/test/harness/settle.js';
import { installClipboardEvents } from '#lib/test/harness/clipboard-events.js';

// Raw `**bold** *it*`: [4, 11) runs from inside the bold out past the italic's opener, so a
// literal cut strands the `**` opener and the italic's closer.
const MIXED = '**bold** *it*';

let mounted: MountedCell;
afterEach(async () => {
	if (mounted) await mounted.dispose();
	document.body.innerHTML = '';
});

const LIVE = { mode: () => 'live' as const };

// The first six arguments: the selection a write replaced is the unwrap rule's, not this suite's.
function committedCalls(cell: MountedCell): unknown[][] {
	return vi.mocked(cell.blockEdit.updateBlockContent).mock.calls.map((call) => call.slice(0, 6));
}

// The cut from `createClipboardHandlers` awaits before committing, so the commit lands several
// microtasks after dispatch.
async function settleCommit(cell: MountedCell): Promise<void> {
	await settleEditor(() => committedCalls(cell).length > 0);
}

function dispatchCut(el: HTMLElement): Map<string, string> {
	const store = new Map<string, string>();
	const e = new Event('cut', { bubbles: true, cancelable: true });
	Object.defineProperty(e, 'clipboardData', {
		value: {
			setData: (t: string, v: string) => void store.set(t, v),
			getData: (t: string) => store.get(t) ?? ''
		}
	});
	el.dispatchEvent(e);
	return store;
}

function dispatchBeforeInput(el: HTMLElement, inputType: string, data?: string): InputEvent {
	const e = new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true });
	el.dispatchEvent(e);
	return e;
}

describe('live mode: every cell cut crosses the join', () => {
	it('the clipboard cut closes and reopens the runs it cuts through', async () => {
		mounted = mountCell(MIXED, LIVE);
		mounted.el.focus();
		mounted.instance.setSelection(4, 11);

		const clipboard = dispatchCut(mounted.el);
		await settleCommit(mounted);

		// The clipboard carries what the cut took, so a paste gives it back.
		expect(clipboard.get('text/plain')).toBe('**ld** *i*');
		expect(committedCalls(mounted)).toEqual([[0, '**bo***t*', 'authored', 'join-typing', 4, 4]]);
	});

	it('the context-menu cut takes the same join', async () => {
		installClipboardEvents();
		mounted = mountCell(MIXED, LIVE);
		mounted.el.focus();

		await mounted.ref().applyMenuClipboard!('cut', { start: 4, end: 11 });
		await settleCommit(mounted);

		expect(committedCalls(mounted)).toEqual([[0, '**bo***t*', 'authored', 'join-typing', 4, 4]]);
	});

	it('typing over the selection lands the character inside the closed bold', async () => {
		mounted = mountCell(MIXED, LIVE);
		mounted.el.focus();
		mounted.instance.setSelection(4, 11);

		const e = dispatchBeforeInput(mounted.el, 'insertText', 'X');
		await settleCommit(mounted);

		expect(e.defaultPrevented).toBe(true);
		expect(committedCalls(mounted)).toEqual([[0, '**boX***t*', 'authored', 'join-typing', 4, 5]]);
	});

	it('a native Backspace over the selection takes the same join', async () => {
		mounted = mountCell(MIXED, LIVE);
		mounted.el.focus();
		mounted.instance.setSelection(4, 11);

		const e = dispatchBeforeInput(mounted.el, 'deleteContentBackward');
		await settleCommit(mounted);

		expect(e.defaultPrevented).toBe(true);
		expect(committedCalls(mounted)).toEqual([[0, '**bo***t*', 'authored', 'join-typing', 4, 4]]);
	});

	// Miss-analysis: #523, every cell case started with a delimiter, so none held text a block
	// reads as a heading or a list, which the cleanup's block reading of the cell refused.
	it.each(['# ', '- '])(
		'cell text opening with %j is read as cell text, not as a block',
		async (lead) => {
			mounted = mountCell(`${lead}**ab** cd`, LIVE);
			mounted.el.focus();
			mounted.instance.setSelection(5, 10);

			const e = dispatchBeforeInput(mounted.el, 'deleteContentBackward');
			await settleCommit(mounted);

			expect(e.defaultPrevented).toBe(true);
			expect(committedCalls(mounted)).toEqual([
				[0, `${lead}**a**d`, 'authored', 'join-typing', 5, 5]
			]);
		}
	);

	it('an escape ahead of the cut survives the join', async () => {
		mounted = mountCell('a\\|b **bold** *it*', LIVE);
		mounted.el.focus();
		mounted.instance.setSelection(9, 16);

		dispatchCut(mounted.el);
		await settleCommit(mounted);

		expect(committedCalls(mounted)).toEqual([
			[0, 'a\\|b **bo***t*', 'authored', 'join-typing', 9, 9]
		]);
	});
});

describe('source mode: the same cuts stay byte-literal', () => {
	it('the clipboard cut keeps the delimiters the user aimed at', async () => {
		mounted = mountCell(MIXED);
		mounted.el.focus();
		mounted.instance.setSelection(4, 11);

		dispatchCut(mounted.el);
		await settleCommit(mounted);

		expect(committedCalls(mounted)).toEqual([[0, '**bot*', 'authored', 'join-typing', 4, 4]]);
	});

	it('type-over stays native, so grapheme and IME behavior are untouched', async () => {
		mounted = mountCell(MIXED);
		mounted.el.focus();
		mounted.instance.setSelection(4, 11);

		const e = dispatchBeforeInput(mounted.el, 'insertText', 'X');
		await settleEditor();

		expect(e.defaultPrevented).toBe(false);
		expect(committedCalls(mounted)).toEqual([]);
	});
});
