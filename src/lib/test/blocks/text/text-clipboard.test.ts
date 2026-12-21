// @vitest-environment jsdom
// The clipboard branches of `createTextClipboard` for a selected inline widget (an image, a
// `<br>`): copy writes the widget's own raw slice, cut and paste replace it as one undoable write.
// Driven with a real parse and the real selection state, never a branch on kind.
import { recordingWrite } from '#lib/test/harness/editor-actions.js';
import { describe, it, expect } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { parse } from '#lib/core/parser.js';
import {
	createTextClipboard,
	type TextClipboardDeps
} from '#lib/components/blocks/text/text-clipboard.js';
import {
	clipboardSurface,
	type ClipboardSurfaceParts
} from '#lib/test/harness/clipboard-surface.js';
import { selectWidgetWhole } from '#lib/selection/place-caret.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import type { CstNode } from '#lib/core/nodes.js';
import type { Commit } from './widget-selected-fixture';
import { fixtureReading, topLevelStore } from '../../harness/fixture-grammar';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { stubCaretMemory } from '#lib/testing/headless-actions.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';
import { createInsertionRecords } from '#lib/caret/next-insertion.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';

function capturingEvent() {
	const store = new Map<string, string>();
	return {
		preventDefault: () => {},
		clipboardData: {
			setData: (type: string, value: string) => void store.set(type, value),
			getData: (type: string) => store.get(type) ?? ''
		},
		payload: () => store.get('text/plain') ?? '',
		/** Distinguishes a handler that wrote nothing from one that never ran at all. */
		wrote: () => store.has('text/plain')
	};
}

interface HarnessOptions {
	/** Leaving the selection out stands in for a widget selected on another block. */
	selectWidget?: boolean;
	readOnly?: boolean;
	/** Paste asks the cross-block handler before the widget branch; every other path leaves
	 *  the trap in place, which is what proves it never fell through. */
	crossBlockDeclines?: boolean;
	/** Where the caret was when the widget was selected; its start unless given. */
	preSelectOffset?: number;
	/** The `<img>` the block draws for the selected widget, which makes it a picture. */
	img?: HTMLImageElement;
}

function harness(source: string, sourceStart: number, options: HarnessOptions = {}) {
	const doc = parse(source);
	const node: CstNode = doc.children[0];
	const commits: Commit[] = [];
	const selection = createSelectionState();
	if (options.selectWidget !== false) {
		selectWidgetWhole(
			selection,
			testCaretWriter,
			{
				paragraphPath: [0],
				sourceStart,
				preSelectOffset: options.preSelectOffset ?? sourceStart
			},
			() => null
		);
	}

	const trap = new Proxy(
		{},
		{
			get() {
				throw new Error('unexpected dep access on the selected-widget clipboard path');
			}
		}
	);

	const deps = {
		get node() {
			return node;
		},
		get index() {
			return 0;
		},
		get myPath() {
			return [0];
		},
		cursor: { getRaw: () => null, getRawSelection: () => null },
		caret: {
			getEl: () => document.body,
			recordPreEditOffset: () => {},
			getPreEditOffset: () => 0,
			getSelection: () => null,
			holdInsertion: () => createInsertionRecords([]).hold({}, null)
		},
		pasteOffset: (caret: number) => caret,
		onPasteImage: () => undefined,
		endTypingBurst: () => {},
		selection,
		crossBlock: options.crossBlockDeclines ? { handlePaste: async () => false } : trap,
		caretMemory: stubCaretMemory(),
		blockEdit: {
			updateBlockContent: recordingWrite(({ index, raw, before, after }) =>
				commits.push({ index, raw, before, after })
			)
		},
		pasteCoordinator: trap,
		getDoc: () => doc,
		activePlugins: noPlugins,
		setPendingCursor: () => {},
		isReadOnly: () => options.readOnly === true,
		foldRevealBeforeMutation: () => null,
		isRevealing: () => false,
		grammar: defaultGrammarView,
		get reading() {
			return fixtureReading();
		},
		storedAs: () => topLevelStore(node),
		pictureAt: () => options.img ?? null
	} as unknown as TextClipboardDeps & ClipboardSurfaceParts;
	deps.surface = clipboardSurface(deps);

	return { handlers: createTextClipboard(deps), commits, selection };
}

describe('createTextClipboard: selected-widget copy', () => {
	it('copies the widget raw slice and leaves the document and selection untouched', () => {
		const { handlers, commits, selection } = harness('lead![cat](x)\n', 4);
		const e = capturingEvent();
		handlers.onCopy(e as never);
		expect(e.payload()).toBe('![cat](x)');
		expect(commits).toEqual([]);
		expect(selection.widget).not.toBeNull();
	});

	// The picture's PNG needs pixels jsdom can't read; its write is the clipboard e2e's.
	it('adds the <img> of a picture with a web URL, and nothing for a widget that draws none', () => {
		const img = document.createElement('img');
		const picture = harness('lead![cat](https://x.test/c.png)\n', 4, { img });
		const withImg = capturingEvent();
		picture.handlers.onCopy(withImg as never);
		expect(withImg.clipboardData.getData('text/html')).toContain(
			'<img src="https://x.test/c.png" alt="cat">'
		);
		const plain = harness('lead![cat](https://x.test/c.png)\n', 4);
		const without = capturingEvent();
		plain.handlers.onCopy(without as never);
		expect(without.clipboardData.getData('text/html')).toBe('');
	});

	it('copies a widget at offset 0', () => {
		const { handlers } = harness('![a](x)trail\n', 0);
		const e = capturingEvent();
		handlers.onCopy(e as never);
		expect(e.payload()).toBe('![a](x)');
	});

	it('copies a non-image widget slice (policy-agnostic <br>)', () => {
		const { handlers } = harness('a<br>b\n', 1);
		const e = capturingEvent();
		handlers.onCopy(e as never);
		expect(e.payload()).toBe('<br>');
	});

	// Miss-analysis: every copy case held its widget at the top level, so the lookup skipping a
	// link's children never met the image a link wraps, which the keys find and select.
	it('copies an image nested in a link', () => {
		const { handlers } = harness('a [![cat](x)](y)\n', 3);
		const e = capturingEvent();
		handlers.onCopy(e as never);
		expect(e.payload()).toBe('![cat](x)');
	});
});

describe('createTextClipboard: selected-widget cut', () => {
	it('copies the slice, splices it out as one commit, and clears the selection', async () => {
		const { handlers, commits, selection } = harness('lead![cat](x)\n', 4);
		const e = capturingEvent();
		await handlers.onCut(e as never);
		expect(e.payload()).toBe('![cat](x)');
		expect(commits).toHaveLength(1);
		expect(commits[0]).toEqual({ index: 0, raw: 'lead\n', before: 4, after: 4 });
		expect(selection.widget).toBeNull();
	});

	it('cuts a widget at offset 0', async () => {
		const { handlers, commits } = harness('![a](x)trail\n', 0);
		const e = capturingEvent();
		await handlers.onCut(e as never);
		expect(e.payload()).toBe('![a](x)');
		expect(commits[0]).toEqual({ index: 0, raw: 'trail\n', before: 0, after: 0 });
	});
});

// Miss-analysis: the widget's paste moved onto the paste dispatch and no test read the undo caret
// it handed over, so the paste's end took the place of the offset the widget was selected from.
describe('createTextClipboard: selected-widget paste', () => {
	it('answers the widget’s bytes, and the offset it was selected from as the undo caret', () => {
		const { handlers } = harness('lead![cat](x)\n', 4, {
			crossBlockDeclines: true,
			preSelectOffset: 13
		});
		expect(handlers.preparePaste()).toMatchObject({ start: 4, end: 13, caretBefore: 13 });
	});
});

// The browser dispatches at `<body>` when the paragraph holds no text position, so the editor
// root forwards to the same handlers, reading-mode check and sticky-column reset included.
describe('createTextClipboard: claimRootClipboard', () => {
	it('routes each clipboard type to the branch the caret route reaches', async () => {
		const copy = harness('lead![cat](x)\n', 4);
		const copyEvent = capturingEvent();
		copy.handlers.claimRootClipboard({ ...copyEvent, type: 'copy' } as never);
		expect(copyEvent.payload()).toBe('![cat](x)');
		expect(copy.commits).toEqual([]);

		const cut = harness('lead![cat](x)\n', 4);
		const cutEvent = capturingEvent();
		cut.handlers.claimRootClipboard({ ...cutEvent, type: 'cut' } as never);
		await rendered();
		expect(cutEvent.payload()).toBe('![cat](x)');
		expect(cut.commits[0]).toEqual({ index: 0, raw: 'lead\n', before: 4, after: 4 });
	});

	// The trap dependencies prove it: the check must not reach a handler, or the block would
	// answer for a widget selected somewhere else.
	it('stays inert when the selected widget is not this block’s', () => {
		const { handlers, commits } = harness('lead![cat](x)\n', 4, { selectWidget: false });
		const event = capturingEvent();
		handlers.claimRootClipboard({ ...event, type: 'copy' } as never);
		expect(event.wrote()).toBe(false);
		expect(commits).toEqual([]);
	});

	it('stays inert for an event type no branch owns', () => {
		const { handlers, commits } = harness('lead![cat](x)\n', 4);
		const event = capturingEvent();
		handlers.claimRootClipboard({ ...event, type: 'beforeinput' } as never);
		expect(event.wrote()).toBe(false);
		expect(commits).toEqual([]);
	});

	// Reading mode turns the cut into a copy, which writes the visible selection (empty here)
	// rather than the widget slice, so `wrote` is what says it ran at all.
	it('carries the reading gate: a cut still writes, and commits nothing', async () => {
		const { handlers, commits } = harness('lead![cat](x)\n', 4, { readOnly: true });
		const event = capturingEvent();
		handlers.claimRootClipboard({ ...event, type: 'cut' } as never);
		await rendered();
		expect(event.wrote()).toBe(true);
		expect(commits).toEqual([]);
	});
});

// Hiding a source whose commit changes the block's kind completes on a promise, so cut and paste
// must wait for it or splice bytes still being replaced.
function foldSettleHarness() {
	const doc = parse('lead![cat](x)\n');
	const node: CstNode = doc.children[0];
	const order: string[] = [];
	const selection = createSelectionState();
	selectWidgetWhole(
		selection,
		testCaretWriter,
		{
			paragraphPath: [0],
			sourceStart: 4,
			preSelectOffset: 4
		},
		() => null
	);

	let releaseWrite!: () => void;
	const writeGate = new Promise<void>((resolve) => {
		releaseWrite = resolve;
	});

	const deps = {
		get node() {
			return node;
		},
		get index() {
			return 0;
		},
		get myPath() {
			return [0];
		},
		cursor: { getRaw: () => null, getRawSelection: () => null },
		caret: {
			getEl: () => document.body,
			recordPreEditOffset: () => {},
			getPreEditOffset: () => 0,
			getSelection: () => null,
			holdInsertion: () => createInsertionRecords([]).hold({}, null)
		},
		pasteOffset: (caret: number) => caret,
		onPasteImage: () => undefined,
		endTypingBurst: () => {},
		selection,
		crossBlock: { handlePaste: async () => false, handleCut: async () => false },
		caretMemory: stubCaretMemory(),
		blockEdit: { updateBlockContent: recordingWrite(() => order.push('seam-commit')) },
		pasteCoordinator: {},
		getDoc: () => doc,
		activePlugins: noPlugins,
		setPendingCursor: () => {},
		isReadOnly: () => false,
		foldRevealBeforeMutation: () => ({
			caret: 4,
			settled: writeGate.then(() => void order.push('fold-write'))
		}),
		grammar: defaultGrammarView,
		get reading() {
			return fixtureReading();
		},
		storedAs: () => topLevelStore(node),
		pictureAt: () => null
	} as unknown as TextClipboardDeps & ClipboardSurfaceParts;
	deps.surface = clipboardSurface(deps);

	return { handlers: createTextClipboard(deps), order, releaseWrite };
}

describe('createTextClipboard: a mutation waits for the reveal fold it triggered', () => {
	it('holds the cut splice until the fold’s write settles', async () => {
		const { handlers, order, releaseWrite } = foldSettleHarness();
		const cut = handlers.onCut(capturingEvent() as never);
		await rendered();
		await rendered();

		expect(order).toEqual([]);

		releaseWrite();
		await cut;
		expect(order).toEqual(['fold-write', 'seam-commit']);
	});

	it('a paste’s answer settles only once the fold’s write has', async () => {
		const { handlers, order, releaseWrite } = foldSettleHarness();
		let settled = false;
		const answer = handlers.preparePaste();
		void answer?.settled?.then(() => (settled = true));
		await rendered();
		await rendered();

		expect(settled).toBe(false);

		releaseWrite();
		await answer?.settled;
		expect(order).toEqual(['fold-write']);
	});
});
