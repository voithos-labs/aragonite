import { parse } from '#lib/core/parser.js';
import { recordingWrite, type RecordedWrite } from '#lib/test/harness/editor-actions.js';
import {
	createWidgetInteraction,
	type WidgetInteractionDeps
} from '#lib/components/blocks/text/widget-interaction.js';
import { selectWidgetWhole } from '#lib/selection/place-caret.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import type { CstNode } from '#lib/core/nodes.js';
import { documentOf, fixtureReading, topLevelStore } from '../../harness/fixture-grammar';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import type { Reading } from '#lib/schema/reading.js';
import type { BlockEditActions } from '#lib/action-contracts.js';
import { createSurfaceWrite } from '#lib/components/blocks/editable/surface-write.js';
import { createInsertionRecords } from '#lib/caret/next-insertion.js';
import { refusedWrite } from '#lib/editor-actions/stored-caret.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';

/** A recorded write less its mode. */
export type Commit = Omit<RecordedWrite, 'mode'>;

/** Wire `createWidgetInteraction` over a real parse with the widget at `sourceStart` already
 *  selected. Dependencies this path must not reach are proxy traps, so widening it fails loudly. */
/** A block element drawing a picture `shown` px wide at `start`, as the editor lays it out. */
export function drawnPicture(start: number, shown: number): HTMLElement {
	const block = document.createElement('div');
	const widget = block.appendChild(document.createElement('span'));
	widget.dataset.inlineWidget = '';
	widget.dataset.sourceStart = String(start);
	const img = widget.appendChild(document.createElement('img'));
	img.getBoundingClientRect = () => ({ width: shown }) as DOMRect;
	return block;
}

export function harness(
	source: string,
	sourceStart: number,
	reading: Reading = fixtureReading(),
	extra: Partial<WidgetInteractionDeps> = {}
) {
	const node: CstNode = parse(source).children[0];
	const commits: Commit[] = [];
	const carets: (number | null)[] = [];
	const selection = createSelectionState();
	selectWidgetWhole(
		selection,
		testCaretWriter,
		{
			paragraphPath: [0],
			sourceStart,
			preSelectOffset: sourceStart
		},
		() => null
	);

	const trap = () => {
		throw new Error('unexpected dep access on the selected-widget resize path');
	};
	const blockEdit = {
		updateBlockContent: recordingWrite(({ index, raw, before, after }) =>
			commits.push({ index, raw, before, after })
		),
		completeLineOnType: () => refusedWrite()
	} as unknown as BlockEditActions;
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
		getEl: () => null,
		getEditorContentWidth: () => 800,
		cursor: new Proxy({}, { get: trap }),
		selection,
		blockEdit,
		// A selected widget's key names its own undo caret, so the recorded one is never read.
		writeText: createSurfaceWrite({
			reading: reading,
			getNode: () => node,
			getIndex: () => 0,
			getPath: () => [0],
			getDoc: () => documentOf(node),
			blockEdit,
			kindCue: { afterTypedWrite: async () => {}, labelAt: () => undefined, dismiss: () => {} },
			getPreEditOffset: trap,
			requestCaret: (at) => void carets.push(at),
			holdInsertion: () => createInsertionRecords([]).hold({}, null)
		}),
		focusActions: new Proxy({}, { get: trap }),
		setSnapTarget: trap,
		setPendingCursor: (offset: number | null) => void carets.push(offset),
		grammar: defaultGrammarView,
		get reading() {
			return reading;
		},
		storedAs: () => topLevelStore(node, reading),
		commandOf: () => null,
		runChord: trap,
		...extra
	} as unknown as WidgetInteractionDeps;

	return { interaction: createWidgetInteraction(deps), commits, carets, selection };
}
