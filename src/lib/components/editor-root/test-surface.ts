/**
 * The e2e bridge's shape (`window.__test`, read through `routes/test/editor/test-probes.ts`).
 * Frozen: every member name and signature is read by the e2e suite, so a change here is a
 * change to hundreds of specs. Each member answers what no public method can.
 */

import type { BlockComponent } from '../../block-component';
import type { Document } from '../../core/nodes';
import type { HeightOracle } from '../../windowing/height-estimator';
import type { ListTree } from '../../windowing/list-tree';
import type { OperationsLog } from '../../debug/operations-log';
import type { DecorationEngine } from '../../decorations/decoration-state.svelte';
import type { DecorationRegistry } from '../../decorations/types';
import type { InlineMenuRegistry } from '../../inline-menu/types';
import type { RefSlots } from '../../block-lists/child-refs';
import type { GapCaretPosition } from '../../selection/gap-caret';
import type { KeyFocus } from './key-claims';
import type { GrammarView } from '../../schema/block-openers';
import type { UndoManager } from '../../undo/types';
import type { DrawnCaret } from '../../caret/drawn-caret.svelte';
import type { CaretWriter } from '../../browser/caret-writer';
import type { SpliceCaret } from '../../action-contracts';
import type { OpDescriptor } from '../../schema/operations';
import type { EditorSelection } from '../../selection/primitives';
import type { EditorEvents } from '../../editor-events';
import type { EditorRects } from '../../editor-rects';

export interface EditorTestSurface {
	/** The live CST; read-only by contract, since a write bypasses the undo pipeline. */
	getDocument(): Document;
	/** The grammar this editor parses with, so a reload check reads the bytes as the editor does. */
	getGrammar(): GrammarView;
	/** The only place the `source` prop's reset can be observed; it lives in the root. */
	getContentVersion(): number;
	getBlockComponent(path: number[]): BlockComponent | null;
	getUndoStack(): ReturnType<UndoManager['getStacks']>;
	getOperationsLog(): OperationsLog;
	/** Whether the editor holds the range, read off the state, not the `data-painted-range`
	 *  mirror a deferred `$effect` writes. */
	ownsRange(): boolean;
	/** The gap caret has no public selection shape and no paint, so arrival is observable
	 *  only here. */
	getGapCaret(): GapCaretPosition | null;
	/** Where `claimsChord` reads a keystroke as landing, for the rows that hold it to where the
	 *  handler that takes the key stands. */
	getKeyFocus(e: KeyboardEvent): KeyFocus;
	/** The decoration engine, not the `addSource`-only registry: its per-path buckets are the
	 *  only place a stale bucket shows, since jsdom measures every range at zero width. */
	getDecorationEngine(): DecorationEngine;
	/** The registries a `setup` plugin's editor context hands out, which no host method reaches. */
	getDecorations(): DecorationRegistry;
	getInlineMenus(): InlineMenuRegistry;
	/** Root-constructed and handed down through context, so its lifetime against a document
	 *  swap cannot be checked headlessly. */
	getHeightOracle(): HeightOracle;
	/** The top-level blocks' ids, which no node carries; a container's are its `childIds`. */
	getBlockIds(): readonly string[];
	/** Every id the height estimator holds a measurement for. */
	getMeasuredIds(): string[];
	/** Every mounted block list, whose height tables no public method reads. */
	getListTree(): ListTree;
	/** The one value a block list rebuilds off when no id moved. */
	getWidthVersion(): number;
	/** Creates the stale child-ref entry an unmounted block's cleanup can leave behind. */
	setBlockRefSlot: RefSlots<BlockComponent>['set'];
	/** The drawn caret, so a test can request a paint the way a caret write does. */
	getDrawnCaret(): DrawnCaret;
	/** This editor's caret writer, whose writes request that paint. */
	getCaretWriter(): CaretWriter;
	/** Writes `source` through the byte splice, the commit the range gestures move onto, until a
	 *  gesture calls it: the range laws' twin editor and the perf rows reach it here. */
	spliceSource(source: string, caret: SpliceCaret, op: OpDescriptor): Promise<boolean>;
	/** The document byte offset `offset` of the text block at `path` sits at, read as a range
	 *  gesture reads it: what a listener asking where the caret is on every edit costs. */
	byteOf(path: readonly number[], offset: number): number | null;
	/** The text a gesture works its bytes out from, read off what the editor keeps across writes. */
	keptSource(): string;
	/** The document's bytes, checked against the tree in a dev build: every test's read of them. */
	readSource(): string;
	/** The live selection by block path and offset, the coordinates a test places and asserts in. */
	getPathSelection(): EditorSelection | null;
	/** Places a `getPathSelection()` value, scrolling it into view; true once placed and in view. */
	setPathSelection(selection: EditorSelection): Promise<boolean>;
	/** Puts the caret where a click at a viewport point would. */
	placeCaretAtPoint(x: number, y: number): boolean;
	/** The editor's event channel, whose payloads carry block paths. */
	getEventChannel(): EditorEvents;
	/** Geometry by block path, which `view` answers in bytes. */
	getEditorRects(): EditorRects;
}
