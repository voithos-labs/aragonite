/**
 * Cross-block event dispatch: handlers an editable block, or the editor root, runs at the top of
 * its own event handlers, before its single-block handling.
 */

import type { BlockEditActions, FocusActions } from '../../action-contracts';
import type { DocumentGetter } from '../../editor-keys';
import type { BlockElLookup } from '../../caret/block-el-lookup';
import type { UserScrollport } from '../../windowing/scroll-ancestors';
import type { ScrollOwner } from '../../windowing/scroll-owner';
import type { SelectionState } from '../selection-state.svelte';
import type { CaretMemory } from '../../caret/caret-memory';
import type { CaretWriter } from '../../browser/caret-writer';
import type { SelectionPoint } from '../primitives';
import type { CaretLanding } from '../caret-landing';
import type { CommitController } from '../../action-contracts';
import type { CommandDispatchContext, CrossBlockCommandRouter } from '../../schema/block-commands';
import type { EditorEvents } from '../../editor-events';
import type { Reading } from '../../schema/reading';
import type { DocumentBytes } from '../range-bytes';
import type { PluginActivation } from '../../schema/plugin-activation';
import type { PasteCommitCoordinator } from '../../tree-operations/paste/paste-deps';
import type { KindCue } from '../../components/kind-cue.svelte';
import { isReadingMode } from '../../presentation-mode';
import {
	holdRange,
	pasteOverHeld,
	replaceRange,
	type HeldRange,
	type RangeInsertion
} from './range-replace';
import type { RewrittenClip } from '../../tree-operations/paste/paste-rewrites';
import { aimsAtSpan, heldInputOf, type HeldInput } from '../held-input';
import type { DeleteDirection } from '../../browser/input';
import { readDomPoint, type HeldRangeInput } from '../native-bridge';
import { comparePaths } from '../path-math';
import { breakAsKey, createCrossBlockKeydown, runPlace, type CompositionClaim } from './keydown';
import { createCrossBlockPointer, type PaddingPress } from './pointer';

// ── Public API ─────────────────────────────────────────────────────────────

export interface CrossBlockDispatchContext {
	getEl: () => HTMLElement | null;
	getMyPath: () => number[];
	/** The first and last offsets a caret reaches in the block (`BlockComponent.caretBounds`), or
	 *  null at the editor root, which holds no block of its own. */
	caretBounds: () => { start: number; end: number } | null;

	selection: SelectionState;
	/** The editor's caret writer, which every caret and range the dispatch puts down goes through. */
	caretWriter: CaretWriter;
	/** Where reading mode, which keeps no caret, would have one; null where the browser keeps it. */
	standInCaret: () => SelectionPoint | null;
	getDoc: DocumentGetter;
	getBlockElByPath: BlockElLookup;
	/** Where a collapse, an extended end and a command's target block are put down. */
	caretLanding: Pick<CaretLanding, 'restore' | 'land' | 'mount' | 'showSelectionEnd'>;
	/** Where a plain vertical key past the document's first or last line goes, as from a caret. */
	rootFocus: Pick<FocusActions, 'moveFocus'>;
	getEditorRoot: () => HTMLElement | null;
	/** Where the parked caret goes for a range with no text at either end. */
	heldRangeInput: HeldRangeInput;
	/** What autoscrolls a drag-select that reaches an edge: the root, the host's scroller, or the
	 *  window. See `windowing/scroll-ancestors`. */
	getScrollHost: () => UserScrollport | null;
	/** The editor's scroll, which a page key steps by and finds the block a page away in. */
	scroll: Pick<ScrollOwner, 'port' | 'visibleBand' | 'showRect' | 'showPosition' | 'pathAt'>;
	/** Aborted when the owning editor unmounts. See the document facet's `lifetime`. */
	getEditorLifetime: () => AbortSignal | null;
	caretMemory: CaretMemory;
	blockEdit: BlockEditActions;
	controller: CommitController;
	/** How the editor reads its bytes: the removal's join cleanup and the paste reparse read it. */
	reading: Reading;
	/** The document's bytes and their layout, made once per content version, which a copy reads. */
	bytes: DocumentBytes;
	/** The editor's command dispatch, which runs a chord pressed over a range. */
	commands: CommandDispatchContext;
	pasteCoordinator: PasteCommitCoordinator;
	/** The plugins this instance activated, whose paste transforms a paste of blocks runs. */
	activePlugins: PluginActivation;
	/** The editor's event emitter, the paste handler's only channel for a gesture it consumed but
	 *  could not land. Non-nullable: skipping it drops a paste in silence. */
	events: EditorEvents;
	/** Names the new kind a key's text over the range turns its block into, as a typed letter does. */
	kindCue: Pick<KindCue, 'afterTypedWrite'>;
}

/** What the block handling a press knows about it that the shared pointer handler cannot read. */
export interface PointerPressOptions {
	/** The press landed on a non-editable inline widget (an emoji), which the browser starts no
	 *  drag from, so the block paints the range itself or the drag selects nothing. */
	paintSameBlock?: boolean;
	/** The raw offset the press anchors at, from a block that resolves its own press better than
	 *  the browser's hit test does. Absent, the point is hit-tested. */
	anchorOffset?: number;
	/** A block that runs its own drag from a press (a table's cell rectangle) installs it here, told
	 *  of a press in the padding the editor placed itself, where no native drag runs. */
	ownDrag?: (padding: PaddingPress | null) => void;
}

export interface CrossBlockHandlers {
	/** Returns true if the event was fully handled (caller should return). */
	handleKeyDown(e: KeyboardEvent): Promise<boolean>;
	handlePointerDown(e: PointerEvent, press?: PointerPressOptions): boolean;
	/** The range the editor holds now, for a paste that lands over it later; null with none. */
	holdRange(): HeldRange | null;
	/** Pastes `clip` over `held`; false once the text under it changed, or where nothing landed. */
	pasteOverRange(clip: RewrittenClip, held: HeldRange): Promise<boolean>;
	/** `run(id)` of an after-removal command over the range: removed first, then `id` runs where text
	 *  would land, as its key does; false, nothing written, where the block there doesn't run it. */
	afterRemoval: Pick<CrossBlockCommandRouter, 'canRun' | 'run'>;
	/** Whether `handleBeforeInput` takes `e`, known before it runs; an input aimed past the range
	 *  ends the range here and is the block's. Not an IME's, undo, redo, a paste, drop or cut. */
	claimsBeforeInput(e: InputEvent): boolean;
	handleBeforeInput(e: InputEvent): Promise<boolean>;
	/** Text typed or composed into the held-range input, written over the range as a key's is;
	 *  settles once the text and its caret have landed. */
	textOver(text: string): Promise<unknown>;
	handleCompositionStart(seated: boolean): CompositionClaim;
	/** After the composed text's write, whether or not there was one. */
	handleCompositionEnd(): void;
	/** The delete half of a cut, run once the handler wrote the clipboard synchronously. */
	performCrossBlockCut(): Promise<void>;
	/** How the editor reads its bytes, which decides what a copied range carries. */
	readonly reading: Reading;
	readonly bytes: DocumentBytes;
}

export function createCrossBlockHandlers(ctx: CrossBlockDispatchContext): CrossBlockHandlers {
	const keydown = createCrossBlockKeydown(ctx);
	const pointer = createCrossBlockPointer(ctx);

	const rangeInput = (e: InputEvent): KeyedInput | null => {
		if (!ctx.selection.ownsRange) return null;
		const input = heldInputOf(e, (target, toward) => aimsAtRange(ctx, target, toward));
		if (input?.kind !== 'elsewhere') return input;
		ctx.selection.collapse();
		return null;
	};

	return {
		get reading() {
			return ctx.reading;
		},
		get bytes() {
			return ctx.bytes;
		},
		handleKeyDown: keydown.handleKeyDown,
		handleCompositionStart: keydown.handleCompositionStart,
		handleCompositionEnd: keydown.handleCompositionEnd,
		handlePointerDown: pointer.handlePointerDown,
		holdRange: () => holdRange(ctx),
		pasteOverRange: async (clip, held) => (await pasteOverHeld(ctx, held, clip)) === 'written',
		afterRemoval: {
			canRun: (id) => runPlace(id, ctx) !== null,
			run(id, arg) {
				const at = runPlace(id, ctx);
				if (!at) return false;
				void replaceRange(ctx, { kind: 'command', run: { id, arg }, place: at.place });
				return true;
			}
		},
		claimsBeforeInput: (e) => rangeInput(e) !== null,
		handleBeforeInput: async (e) => {
			const input = rangeInput(e);
			if (!input) return false;
			e.preventDefault();
			const insertion = insertionOf(input);
			// Refused here, quietly: the range replace's own refusal warns, for a key let through.
			if (!insertion || isReadingMode(ctx.reading.mode)) return true;
			// A break input stands for its key, and goes the way that key goes.
			if (input.kind === 'break') await breakAsKey(ctx, input.paragraph);
			else await replaceRange(ctx, insertion);
			return true;
		},
		textOver: async (text) => {
			if (!isReadingMode(ctx.reading.mode)) await replaceRange(ctx, { kind: 'text', text });
		},
		performCrossBlockCut: async () => {
			await replaceRange(ctx, { kind: 'none', gesture: 'cut' });
		}
	};
}

/** Whether an input's target acts on the range the editor holds; a target the editor can't place,
 *  or a range with a cell end, is the range's. */
function aimsAtRange(
	ctx: CrossBlockDispatchContext,
	target: StaticRange,
	toward: DeleteDirection | null
): boolean {
	const root = ctx.getEditorRoot();
	const { start, end } = ctx.selection;
	if (!root || !start || !end || start.cellCoordinate || end.cellCoordinate) return true;
	const from = readDomPoint(root, target.startContainer, target.startOffset);
	const to = readDomPoint(root, target.endContainer, target.endOffset);
	if (!from || !to) return true;
	return aimsAtSpan(from, to, { start, end }, inDocument, toward);
}

/** An input the range answers as a key: one aimed elsewhere has ended the range already. */
type KeyedInput = Exclude<HeldInput, { kind: 'elsewhere' }>;

const inDocument = (a: SelectionPoint, b: SelectionPoint): number =>
	comparePaths(a.path, b.path) || a.offset - b.offset;

/** What input with no key writes over a range: the text, or what Backspace, Delete, Enter or
 *  Shift+Enter writes there. Null for input no key matches, which the range refuses. */
function insertionOf(input: KeyedInput): RangeInsertion | null {
	switch (input.kind) {
		case 'text':
			return { kind: 'text', text: input.text };
		case 'delete':
			return { kind: 'none', gesture: input.direction === 'forward' ? 'Delete' : 'Backspace' };
		case 'break':
			return { kind: 'break', chord: input.paragraph ? 'Enter' : 'Shift+Enter' };
		case 'other':
			return null;
	}
}
