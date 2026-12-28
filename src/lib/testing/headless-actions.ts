/**
 * The one headless `EditorActionsDeps` builder, behind `check`'s block and container cells and the
 * in-repo test harness alike. Nothing here may import a test runner, since an author's own suite
 * imports this subpath; a runner's mock enters through the `spy` option.
 */

import type { BlockEditActions, FocusActions } from '../action-contracts';
import type { BlockComponent } from '../block-component';
import type { CstNode, Document } from '../core/nodes';
import { parse } from '../core/parser';
import type { CaretMemory } from '../caret/caret-memory';
import { createInsertionRecords } from '../caret/next-insertion';
import { createCaretWriter } from '../browser/caret-writer';
import type { EditorActionsDeps } from '../editor-actions/deps';
import { refusedWrite, withStoredCaret } from '../editor-actions/stored-caret';
import { kitReading } from './kit-reading';
import type { Reading } from '../schema/reading';
import type { GrammarView } from '../schema/block-openers';
import { createEditorEvents, emitCommitError, type EditorEvents } from '../editor-events';
import { refSlotsOver, replaceRefs } from '../block-lists/child-refs';
import type { ChildList } from '../block-lists/child-list';
import { createSelectionState } from '../selection/selection-state.svelte';
import { documentBytes } from '../selection/range-bytes';
import { createKeptStarts } from '../editor-actions/commit/kept-starts';
import {
	createCaretLanding,
	type CaretLanding,
	type LandingOutcome
} from '../selection/caret-landing';
import { caretTargetFor, type CaretTarget } from '../selection/caret-target';
import type { SelectionRestoreOutcome } from '../selection/selection-restore';
import { createSharingState } from '../tree-operations/sharing';
import { createUndoManager } from '../undo/manager';
import { createWriteHolds } from '../editor-actions/commit/remote-write';
import { createDocumentStamps } from '../editor-actions/commit/document-stamp';
import type { ReplacedBlocks } from '../editor-actions/commit/emit-edit';
import { heldWhileUnchanged } from './held-while-unchanged';

// ── Stubs ────────────────────────────────────────────────────────────────────

export function stubBlockComponent(overrides: Partial<BlockComponent> = {}): BlockComponent {
	return {
		focus: () => {},
		parkCaret: () => {},
		getCursorOffset: () => null,
		editable: true,
		focusable: true,
		...overrides
	} as BlockComponent;
}

export function stubCaretMemory(): CaretMemory {
	return {
		column: () => null,
		side: () => null,
		arrivedByKey: () => false,
		arrivedByRemoval: () => false,
		pendingMarks: { forBlock: () => ({ toggle: () => {}, end: () => {} }) },
		pendingBreak: {
			forBlock: () => ({ lines: () => 0, at: () => null, open: () => {}, end: () => {} })
		},
		heldSpace: {
			forBlock: () => ({ at: () => null, inside: () => null, passCloser: () => false })
		},
		typedRun: { kept: () => false, spend: () => null, keep: () => {} },
		holdInsertion: (block, placement) => createInsertionRecords([]).hold(block, null, placement),
		previewInsertion: (block, placement) =>
			createInsertionRecords([]).preview(block, null, placement),
		changeCount: () => 0,
		noteKey: () => {},
		noteTyping: () => {},
		noteRemovalLanding: () => {},
		noteOutside: () => {},
		pin: () => {},
		pinOnArrival: () => {},
		captureColumn: () => {},
		forget: () => {}
	};
}

/** A block list that writes nothing: every edit resolves false, and a content write is admitted
 *  with its caret where the caller asked. */
export function stubBlockEdit(): BlockEditActions {
	const wroteNothing = async () => false;
	return {
		splitBlock: wroteNothing,
		descendToBody: wroteNothing,
		insertParagraph: wroteNothing,
		mergeWithPrevious: wroteNothing,
		mergeWithNext: wroteNothing,
		deleteBlock: wroteNothing,
		updateBlockContent: (_index, _text, _mode, _history, preEditOffset, postEditFocusOffset) =>
			withStoredCaret(Promise.resolve(false), postEditFocusOffset ?? preEditOffset),
		completeLineOnType: () => refusedWrite(),
		completeMarker: wroteNothing,
		updateBlockMetadata: wroteNothing,
		replaceRaw: wroteNothing,
		replaceBlock: wroteNothing
	};
}

/** A focus bundle that records what bubbled up to it, which is what the focus-bubble check reads. */
export interface RecordingFocus extends FocusActions {
	/** Whole argument lists, so a check pins arity as well as values. */
	readonly moveFocusCalls: readonly unknown[][];
}

export function recordingFocus(): RecordingFocus {
	const moveFocusCalls: unknown[][] = [];
	return {
		moveFocusCalls,
		moveFocus: (...args: unknown[]) => {
			moveFocusCalls.push(args);
		},
		// Headless: nothing is rendered, so there is no boundary to put a gap caret at and nothing
		// to scroll.
		tryGapStop: () => false,
		followArrival: () => {}
	};
}

// ── Editor-actions environment ───────────────────────────────────────────────

export interface HeadlessActionsOptions {
	/** Wraps each stubbed collaborator (the caret memory, every block ref), so a runner's mock
	 *  can record the calls. */
	spy?: <T extends object>(stub: T) => T;
	/** A construction option because `SelectionState` cannot take one later. */
	onSelectionChange?: () => void;
	/** The editor's reading, whose grammar also reads text handed in as the source. Absent, every
	 *  installed plugin in styled source. */
	reading?: Reading;
	bumpContentVersion?: () => void;
	/** Hears what each write that emits `edit` said it replaced. */
	onReplaced?: (replaced: ReplacedBlocks) => void;
}

/** A leaf a caret landing resolved to, and whether a mounted block took the caret, or the outcome
 *  of a stored caret put back at its byte. */
export interface RecordedLanding extends CaretTarget {
	readonly outcome: LandingOutcome | SelectionRestoreOutcome;
}

export interface HeadlessActions {
	deps: EditorActionsDeps;
	doc: Document;
	events: EditorEvents;
	/** Every caret landing that resolved to a leaf, in order, with what the landing did there. */
	landings: readonly RecordedLanding[];
	getBlockIds(): string[];
	getBlockRefs(): (BlockComponent | undefined)[];
}

/** An `EditorActionsDeps` over `source`, every block treated as mounted. Pass the whole `Document`
 *  or source text, not its children, which lose the trailing blank line its `suffix` holds. */
export function createHeadlessActions(
	source: string | Document | CstNode[],
	options: HeadlessActionsOptions = {}
): HeadlessActions {
	const reading = options.reading ?? kitReading();
	const whole = documentOf(source, reading.grammar);
	const doc: Document = {
		kind: 'document',
		prefix: whole.prefix,
		children: whole.children,
		suffix: whole.suffix
	};
	const spy = options.spy ?? (<T>(stub: T) => stub);
	let blockIds = doc.children.map((_, i) => `block-${i}`);
	const blockRefs: (BlockComponent | undefined)[] = doc.children.map(() =>
		spy(stubBlockComponent())
	);
	const events = createEditorEvents();
	const landings: RecordedLanding[] = [];
	let contentVersion = 0;
	const starts = createKeptStarts(
		() => doc,
		() => {
			contentVersion++;
			options.bumpContentVersion?.();
		},
		(error) => emitCommitError(events, { error })
	);
	const stamps = createDocumentStamps();
	const deps: EditorActionsDeps = {
		get doc() {
			return doc;
		},
		get blockIds() {
			return blockIds;
		},
		get blockRefs() {
			return blockRefs;
		},
		blockRefSlots: refSlotsOver(blockRefs),
		// In place, so `doc` stays the one live document the caller holds.
		setDoc: (next: Document) => {
			Object.assign(doc, next);
		},
		setBlockIds: (next: string[]) => {
			blockIds = next;
		},
		holds: createWriteHolds(),
		setBlockRefs: (next: (BlockComponent | undefined)[]) => {
			replaceRefs(blockRefs, next);
		},
		starts,
		bytes: documentBytes({
			version: () => contentVersion,
			doc: () => doc,
			source: starts.source,
			measured: starts.read,
			vouch: starts.vouch,
			hold: heldWhileUnchanged(starts.source)
		}),
		// Nothing here draws a reference link, so the blocks a write replaced reach only a listener.
		refreshDefinitions: (replaced) => options.onReplaced?.(replaced),
		undoManager: createUndoManager({
			doc: () => doc,
			version: () => contentVersion,
			text: starts.source
		}),
		sharing: createSharingState(),
		caretMemory: spy(stubCaretMemory()),
		// Document-aware, as the editor's own is: without the document a deep table endpoint is
		// stored raw, and every dispatch sees endpoints the editor never makes.
		selectionState: createSelectionState({
			getDoc: () => doc,
			...(options.onSelectionChange ? { onChange: options.onSelectionChange } : {})
		}),
		// A headless suite has no drawn caret to repaint.
		caretWriter: createCaretWriter(
			() => {},
			() => deps.reading.mode() === 'reading'
		),
		getBlockElByPath: () => null,
		get caretLanding() {
			return caretLanding;
		},
		events,
		reading,
		stamps,
		// Nothing opens a draft without an editor, so no write records what it changed.
		drafts: { closeAll() {}, watching: () => false, record() {} }
	};
	// No render window: nothing mounts later, so an empty entry counts as out of range.
	const rootList: ChildList = {
		count: () => doc.children.length,
		refs: deps.blockRefSlots,
		windowing: { revealChild: async () => {}, isInWindow: (i) => blockRefs[i] !== undefined }
	};
	const caretLanding = recordingLanding(
		createCaretLanding({
			getDoc: () => doc,
			root: rootList,
			selectionState: deps.selectionState,
			caretWriter: deps.caretWriter,
			// Read live: a suite may swap in its own caret memory after building the deps.
			caretMemory: {
				forget: () => deps.caretMemory.forget(),
				noteOutside: () => deps.caretMemory.noteOutside(),
				noteRemovalLanding: () => deps.caretMemory.noteRemovalLanding()
			},
			getBlockElByPath: (path) => deps.getBlockElByPath(path),
			getBlockBoxByPath: (path) => deps.getBlockElByPath(path),
			getEditorRoot: () => null,
			focusInText: () => true,
			heldRangeInput: { el: () => null, park: () => null },
			scroll: null,
			isReading: () => deps.reading.mode() === 'reading'
		}),
		() => doc,
		landings
	);
	return {
		deps,
		doc,
		events,
		landings,
		getBlockIds: () => blockIds,
		getBlockRefs: () => blockRefs
	};
}

/** `landing` with each resolved leaf pushed onto `landings` once it has landed. */
function recordingLanding(
	landing: CaretLanding,
	getDoc: () => Document,
	landings: RecordedLanding[]
): CaretLanding {
	return {
		...landing,
		async land(pos, opts) {
			const target = caretTargetFor(getDoc(), pos);
			const outcome = await landing.land(pos, opts);
			if (target) landings.push({ ...target, outcome });
			return outcome;
		}
	};
}

function documentOf(source: string | Document | CstNode[], grammar: GrammarView): Document {
	if (typeof source === 'string') return parse(source, { grammar });
	if (Array.isArray(source)) return { kind: 'document', prefix: '', children: source, suffix: '' };
	return source;
}
