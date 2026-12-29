/**
 * Every action interface a block component calls upward through Svelte context, plus
 * the commit types those calls are written in.
 */

import type { CstNode, TableAlignment } from './core/nodes';
import type { NodeView } from './core/node-views';
import type { LineEnding } from './core/lines';
import type { StructuralChange } from './tree-operations/structural-change';
import type { TrackedPosition } from './tree-operations/fix-up/apply';
import type { SharingState } from './tree-operations/sharing';
import type { BodyParent } from './tree-operations/node-primitives';
import type { ListPlace } from './tree-operations/list/ordered-markers';
import type { EditKind, FixedUpWrite, FixedUpEdit } from './tree-operations/fix-up/apply';
import type { BlockComponent, FocusPosition } from './block-component';
import type { OperationDetailMap, OperationKind, ScopedOpDescriptor } from './schema/operations';
import type { WriteMode } from './schema/block-kind-descriptor';
import type { DocPath } from './core/coordinate-spaces';
import type { CaretPosition, Landing } from './selection/primitives';
import type { LegalWrite } from './tree-operations/content-write';
import type { LandingOutcome, RevealPolicy } from './selection/caret-landing';
import type { RemovalGesture } from './selection/caret-target';
import type { CommandRun } from './schema/block-commands';
import type { GapCaretSelection } from './selection/gap-caret';
import type { Change } from './core/change';
import type { OpDescriptor } from './schema/operations';

/**
 * Where the caret goes back to on undo when nothing is focused: `path` is a document-absolute
 * `DocPath` and must resolve in the tree before the mutation. Built by the block-list factories
 * (`block-edit-scope.ts`) or the `path-math` helpers, never assembled at a call site.
 */
export type CommitSnapshotArg = { path: DocPath; offset: number };

/** How a write groups in the undo history: `entry` takes one of its own (a commit's default);
 *  `join-typing` joins the typing burst, the entry the keystroke's typing push already holds. */
export type UndoGrouping = 'entry' | 'join-typing';

/**
 * Opt-in for structural commits that may legitimately do nothing. The commit then throws
 * away the snapshot it took first: no undo entry, no edit event, nothing written to state
 * (its landing still runs, since a refused merge still crosses the boundary the key pressed at).
 * Not for content or metadata commits, whose `noop` `StructuralChange` means "structure held,
 * bytes changed".
 */
export type DiscardIfNoop = boolean;

/**
 * Where the caret goes after a commit, read once the commit renders, so it sees the tree it left.
 * It returns a value and places nothing; the commit puts the caret there through the editor's
 * caret landing (`selection/caret-landing.ts`), and null leaves the caret where it is.
 */
export type CommitLanding = () => Landing | GapCaretSelection | null;

/** Where the caret lands in a byte splice's new bytes: at byte `at`, in a block's text, on the
 *  block starting there focused whole, or between two of `parent`'s children, the block whose
 *  children the place sits between (the range-edit core's `Place`). `line` marks the line a pasted
 *  last line ending opened, where the caret lands as Enter's does; `openLines` the open lines of a
 *  hard break the edit dropped under the caret, which land as the pending break. */
export type SpliceCaret = { at: number; line?: true; openLines?: number } & (
	{ holds: 'text' } | { holds: 'block' | 'boundary'; parent: readonly number[] }
);

/** A byte splice: sorted, non-overlapping changes to the current bytes and the caret after them,
 *  or `keep` for the author's caret moved past the changes. The edit event names `op` at its own
 *  `eventPath`, else at the first block the splice replaced. */
export interface SourceSplice {
	changes: readonly Change[];
	caret: SpliceCaret | 'keep';
	op: OpDescriptor | ScopedOpDescriptor;
	snapshot: CommitSnapshotArg;
	/** `remote` writes another editor's changes as given: no closer, no undo entry. */
	history?: UndoGrouping | 'remote';
	/** What the write's `edit` carries as `origin`. */
	origin?: unknown;
	reveal?: RevealPolicy;
	/** The splice removes, so its caret lands as a removal's: no block takes it as someone writing. A
	 *  cut's stays where its paste goes back. */
	removal?: true | 'cut';
	/** The write's own changes, where `changes` is wider than them; asked only while something
	 *  reads what the write changed. */
	exact?(): readonly Change[] | null;
}

/** A commit's caret kept by `holdLandings` instead of put down; `place` puts it down, unless an
 *  undo or a document swap came in since the commit. */
export interface HeldLanding {
	place(): Promise<void>;
}

/**
 * What a screen reader hears about a commit (a move, a table edit) in the editor's edit live
 * region, read after the caret lands and only when bytes landed. That region hears nothing else, so a
 * refused, failed or discarded commit says nothing there.
 */
export type CommitAnnouncement = () => string;

/**
 * A content write in flight, resolving to whether bytes landed. `admitted` is known the moment the
 * call returns: false means the write was turned away before it touched anything (reading mode, or
 * a list with no text of its own to write). Only an admitted write has a caret: the landing offset
 * in the bytes as stored, with `storedOffset` mapping any other offset the same way.
 */
export type ContentWrite = Promise<boolean> & (RefusedContentWrite | AdmittedContentWrite);

export interface RefusedContentWrite {
	readonly admitted: false;
}

export interface AdmittedContentWrite {
	readonly admitted: true;
	readonly caret: number;
	storedOffset(offset: number): number;
	/** False when the write places the caret itself (a new kind, a merge, a changed container),
	 *  so the block must not put its own caret back. */
	readonly keepsCaret: boolean;
	/** The open lines after a final hard break the write dropped under its caret, which the block
	 *  keeps open as the pending break. */
	readonly openLines?: number;
}

/** Where the caret goes after an edit to one block, relative to it: `path` walks its children
 *  (`[]` is the block itself) and `offset` is a byte there or an edge value (`CURSOR_END`). */
export interface BlockCaret {
	path: number[];
	offset: number;
}

// ── Action sub-interfaces ──────────────────────────────────────────────────

/** Every edit a block asks of its list. Each resolves to whether bytes landed; a focus move
 *  that writes nothing resolves false. */
export interface BlockEditActions {
	/** A split after a selection's removal (`run.afterRemoval`) never takes an empty line's exit. */
	splitBlock(blockIndex: number, offset: number, run?: CommandRun): Promise<boolean>;
	/**
	 * Focus the block after `blockIndex` in this list, creating an empty paragraph when it is
	 * the last child. If the next block is not mounted the caret stays put, key consumed.
	 */
	descendToBody(blockIndex: number): Promise<boolean>;
	/** @internal Create a paragraph holding `text` at a boundary of this list, caret after the
	 *  text; `boundaryIndex === children.length` appends. */
	insertParagraph(boundaryIndex: number, text: string): Promise<boolean>;
	mergeWithPrevious(blockIndex: number): Promise<boolean>;
	mergeWithNext(blockIndex: number): Promise<boolean>;
	/** Remove the block whole through the range-edit core; the caret lands once, where the core puts
	 *  it on the side `gesture` points, and the caller places none. */
	deleteBlock(blockIndex: number, gesture: RemovalGesture): Promise<boolean>;
	/** Write `text` as the block's bytes, through its kind's and this list's write rules, in the undo
	 *  entry `history` names (undo rewinds to `preEditOffset`), over the `selection` it replaced or cut. */
	updateBlockContent(
		blockIndex: number,
		text: string,
		mode: WriteMode,
		history: UndoGrouping,
		preEditOffset: number,
		postEditFocusOffset?: number,
		selection?: { start: number; end: number; cut?: true }
	): ContentWrite;
	/** Write the space that finishes the container's marker in front of the block (`>abc` becomes
	 *  `> abc`) as one write of the container's line; false where its kind or bytes take none. */
	completeMarker(blockIndex: number): Promise<boolean>;
	/** Write typed `text` as what an on-type completer makes of its line (a typed `$$`), in place of
	 *  the content write; refused, writing nothing, when no completer takes the line at `caret`. */
	completeLineOnType(
		blockIndex: number,
		text: string,
		caret: number,
		preEditOffset: number
	): ContentWrite;
	/** Shallow-merges metadata a container's rebuild writes into its bytes (a checkbox toggle). A
	 *  leaf's metadata comes from its bytes, so a leaf refuses it and writes nothing. */
	updateBlockMetadata(
		blockIndex: number,
		metadata: Record<string, unknown>,
		options?: { caret?: BlockCaret }
	): Promise<boolean>;
	/** Rewrite the block's bytes (the document's line ending, this list's write rules) as its own
	 *  undo entry; `caret`, an offset in the bytes before the write, stays on the text it was on. */
	replaceRaw(blockIndex: number, raw: string, caret?: number): Promise<boolean>;
	/** Replace the block with zero or more blocks (none is `deleteBlock`). `focus.path` addresses a
	 *  caret inside the replacement; `snapshotOffset` is the undo entry's caret. */
	replaceBlock(
		blockIndex: number,
		replacement: CstNode[],
		focus: { replacementIndex: number; offset: number; path?: number[] } | undefined,
		options: { snapshotOffset: number }
	): Promise<boolean>;
}

export interface MoveFocusOptions {
	/** False stops a move past the document end from appending a trailing paragraph; sibling moves
	 *  and upward delegation are unaffected. Defaults to true, which Enter's split relies on. */
	append?: boolean;
	/** @internal Set by a move that leaves a between-blocks caret, so the boundary it just
	 *  left cannot capture it again. */
	skipGapStop?: boolean;
}

export interface FocusActions {
	moveFocus(
		blockIndex: number,
		position: FocusPosition,
		options?: MoveFocusOptions
	): void | Promise<void>;
	/** @internal Put the caret at a between-blocks boundary that allows one. Required: a container
	 *  that fails to forward it makes every such caret below it vanish. */
	tryGapStop(parentPath: number[], boundaryIndex: number): boolean;
	/** @internal An arrow move ended on the block at `path`: one focused whole comes into view.
	 *  Forwarded to the root like `tryGapStop`. */
	followArrival(path: number[]): void;
}

export interface HistoryActions {
	requestUndo(): void | Promise<void>;
	requestRedo(): void | Promise<void>;
}

/**
 * The copy a container or multi-list commit hands its `mutate`: `node` is the unshared copy
 * already spliced into the live tree. Never write through references captured before the
 * commit; they may be the originals an undo snapshot still shares.
 */
export interface ContainerScope {
	node: CstNode;
	children: CstNode[];
	/** Where `node` stands among its siblings, read before the mutation; null at the document. A list
	 *  reads its numbering there, since a loose list counts across the runs beside it. */
	readonly place: ListPlace | null;
	sharing: SharingState;
	/** The document's line ending, which every line the mutation writes takes. */
	lineEnding: LineEnding;
	/** `children` as the body the tree operations write; at the document root it has no owner. */
	readonly body: BodyParent;
	/** Rebuilds `node`'s raw as the commit does, for a node the commit won't rebuild whose bytes
	 *  the mutation reads before it returns; never the scope, which the commit rebuilds once. */
	rebuild(node: CstNode): void;
	/** Tells the commit's fix-up what the mutation did beyond its splice (a move, a removal); the
	 *  reader returns the fix-up's result for this list once the commit has run. */
	describeEdit(edit: EditKind): () => FixedUpEdit | null;
	/** Copies the path `rel` below `node` and returns its nodes, `node`'s child first. Once the
	 *  mutation returns, the commit fixes up the last one's list and rebuilds every container on it. */
	own(rel: readonly number[]): CstNode[];
	/** Writes the leaf at `rel` below `node` and fixes up the list holding it; owns its path. */
	writeLeaf(rel: readonly number[], write: string | LegalWrite): FixedUpWrite;
	/** Splices the list at `rel` below `node` and fixes up its blank lines, copying the path but
	 *  rebuilding nothing; a caller that needs the containers above rebuilt owns them. */
	splice(rel: readonly number[], at: number, count: number, add: CstNode[]): void;
}

/** What an op handed a commit scope needs to write below it. */
export type ScopeWrites = Pick<ContainerScope, 'sharing' | 'own' | 'splice' | 'writeLeaf'>;

// ── Multi-scope commit ──────────────────────────────────────────────────────
// Single-sourced here so the commit/undo and paste layers share one definition.

export interface MultiScopeTarget {
	/** Which block list this is; a view is enough, since the commit copies the ancestor chain
	 *  and makes its own mutable copy. */
	node: NodeView;
	/** The `BlockListState` fields the commit writes: ids by assignment, refs only in place,
	 *  because the array identity is the list's and replacing it strands its teardowns. */
	state: {
		innerBlockIds: readonly string[];
		readonly innerBlockRefs: (BlockComponent | undefined)[];
	};
	/** Document-absolute path of `node`; the commit copies its ancestor chain before writing. */
	path: number[];
}

export interface CommitMultiScopeArgs<
	S extends readonly MultiScopeTarget[] = readonly MultiScopeTarget[]
> {
	/** `scopes[0]` is the outermost: an inner block's raw must be current before an outer
	 *  one rebuilds. */
	scopes: S;
	snapshot: CommitSnapshotArg;
	/** The write's own changes, in the bytes before it, where it knows them; asked only while
	 *  something reads what the write changed. */
	exact?(): readonly Change[] | null;
	/** One view in, one `StructuralChange` out per list, same order; checked as a tuple. */
	mutate: (scopeViews: { [K in keyof S]: ContainerScope }) => {
		readonly [K in keyof S]: StructuralChange;
	};
	op?: ScopedOpDescriptor;
	/** Overridden when an ancestor collapsed: the collapse recreated the blocks it names. */
	landing?: CommitLanding;
	/** How far the landing moves the viewport; `'into-view'` when absent. */
	reveal?: RevealPolicy;
	announce?: CommitAnnouncement;
	discardIfNoop?: DiscardIfNoop;
	history?: UndoGrouping;
	/** Caret positions each list's fix-up updates in place, parallel to `scopes`, since a collapsing
	 *  container moves the bytes under them; the landing reads them back off the same objects. */
	trackCaret?: readonly (TrackedPosition | undefined)[];
}

export interface CommitStructuralArgs {
	snapshot: CommitSnapshotArg;
	/** The write's own changes, in the bytes before it, where it knows them; asked only while
	 *  something reads what the write changed. */
	exact?(): readonly Change[] | null;
	mutate: (children: CstNode[], scope: ContainerScope) => StructuralChange;
	op?: ScopedOpDescriptor;
	landing?: CommitLanding;
	reveal?: RevealPolicy;
	announce?: CommitAnnouncement;
	discardIfNoop?: DiscardIfNoop;
	history?: UndoGrouping;
	/** A caret position the document's fix-up updates in place; the landing reads it back. */
	trackCaret?: TrackedPosition;
}

export interface CommitContainerStructuralArgs {
	/** Which container this is; a view is enough, since the commit copies the ancestor chain
	 *  and makes its own mutable copy. */
	containerNode: NodeView;
	/** Document-absolute path of `containerNode`: the ancestor chain the commit copies and
	 *  rebuilds. */
	path: number[];
	state: {
		innerBlockIds: readonly string[];
		readonly innerBlockRefs: (BlockComponent | undefined)[];
	};
	snapshot: CommitSnapshotArg;
	/** The write's own changes, in the bytes before it, where it knows them; asked only while
	 *  something reads what the write changed. */
	exact?(): readonly Change[] | null;
	mutate: (scope: ContainerScope) => StructuralChange;
	op?: ScopedOpDescriptor;
	landing?: CommitLanding;
	reveal?: RevealPolicy;
	announce?: CommitAnnouncement;
	discardIfNoop?: DiscardIfNoop;
	history?: UndoGrouping;
	/** A caret position the container's fix-up updates in place; the landing reads it back. */
	trackCaret?: TrackedPosition;
}

/**
 * The commit calls with no selection types in them, so `selection/` can depend on this
 * without pulling in `EditorSelection` or `UndoEntry`. `UndoController`
 * (editor-actions/deps) adds the two selection-typed members.
 */
export interface CommitController {
	/** A keystroke's undo entry (the burst of the leaf whose id is `batchKey`, or its own), then
	 *  `work`, whose commit before its first await joins that entry. `work` gets the typed run. */
	typingKeystroke<T>(
		leafPath: DocPath,
		preEditOffset: number,
		batchKey: string,
		history: UndoGrouping,
		work: (run: TypedRunWrites) => Promise<T>
	): Promise<T>;
	/** Each commit resolves to whether bytes landed: false when declined, rolled back or a no-op
	 *  it discarded. */
	commitStructural(args: CommitStructuralArgs): Promise<boolean>;
	commitContainerStructural(args: CommitContainerStructuralArgs): Promise<boolean>;
	commitMultiScope<const S extends readonly MultiScopeTarget[]>(
		args: CommitMultiScopeArgs<S>
	): Promise<boolean>;
	/** The document's bytes changed as given and the blocks they reach read again; no fix-up runs,
	 *  since the bytes are final (`docs/design/commit-and-undo.md` § The byte splice). */
	commitSource(splice: SourceSplice): Promise<boolean>;
	/** The document root as a `MultiScopeTarget`, so a multi-scope commit can include root-level
	 *  changes (a cross-block delete whose common ancestor is the root). */
	getDocScope(): MultiScopeTarget;
	/** End the keystroke batch and its pause timer, so the next keystroke opens its own undo
	 *  entry. */
	flushDebouncedCheckpoint(): void;
	/** Make every write made while `run` is pending one undo entry, restoring the selection the step
	 *  opened with (`seed` when unfocused). Ends when `run` settles or at the author's next input. */
	undoStep(seed: CommitSnapshotArg, run: () => Promise<unknown>): Promise<void>;
	/** `undoStep` restoring a caret at `at` whatever the selection, for a gesture that knows where its
	 *  edit began: text over a range inside one block undoes to the range's start. */
	undoStepFrom(at: CommitSnapshotArg, run: () => Promise<unknown>): Promise<void>;
	/** Called on the author's own input: every later write opens its own entry, even while a
	 *  step's run is still pending. */
	endUndoStep(): void;
	/** Runs `run` with each commit's caret kept rather than put down, and resolves to `run`'s
	 *  result and the last caret kept, so a gesture of several commits places one. */
	holdLandings<T>(run: () => Promise<T>): Promise<[result: T, landing: HeldLanding | null]>;
	/** The next typing write joins the last commit's entry while it is the newest, until
	 *  `endContinuedBurst`: a composition's text joins the removal its start made. */
	continueTypingBurst(): void;
	/** Ends what `continueTypingBurst` armed, written to or not; called at compositionend. */
	endContinuedBurst(): void;
	/** Whether a burst is open now: keystrokes joining one undo entry, or a peer's writes, until a
	 *  pause or another write ends it. */
	typingBurstOpen(): boolean;
	/** Calls `listener` each time a typing burst may have ended; returns the unsubscribe. */
	onTypingBurstEnd(listener: () => void): () => void;
	/** Whether a gesture may write now: not in reading mode (a dev warning names a non-null `op`),
	 *  for a swapped-out document, or while another write is open, which `error` hears. */
	admitsGesture(op: string | null): boolean;
	/** The write that keeps its leaf's kind, in place through the commit frame: a keystroke, or the
	 *  edit `op` names. `relanding` is null when the browser's caret stays where it is. */
	typeLeaf(leafPath: DocPath, write: LegalWrite, caret: number, op?: OpDescriptor): InPlaceResult;
}

/** What a key typed in a block: where it starts, the text in front of the caret, what it wrote
 *  behind the caret (an auto-pair's closer), and how many bytes it wrote over. */
export interface TypedText {
	at: number;
	typed: string;
	paired: string;
	over: number;
}

/** A keystroke's text where a marker it finishes moves the caret past it (`typed-run-write.ts`). */
export interface TypedRunWrites {
	/** Writes `key` at the end of the text typed so far; null when the caret stands there itself. */
	goOn(key: () => TypedText | null): Promise<boolean> | null;
	/** Makes `write`, which can land the caret off the end of `key`, the text it writes. */
	start(key: TypedText | null, write: () => Promise<boolean>): Promise<boolean>;
}

/** A text block's write from `before` to `after` (its bytes), the caret in `after` and the caret the
 *  input began at, for one that meets peer changes waiting on it. */
export interface WaitedWrite {
	path: DocPath;
	before: string;
	after: string;
	caret: number;
	began: number;
}

/** What a container reaches the editor root for, forwarded unchanged through nested containers.
 *  A keystroke runs `typingKeystroke`, then a commit or `typeLeaf`. */
export interface ContainerEditActions {
	/** The document's line ending, which every line a write below the root creates takes. */
	lineEnding(): LineEnding;
	/** Whether a blank line or the document's end stands under the container at `path`, so its own
	 *  trailing blank line is not what keeps the block after it from reading on. */
	partedBelow(path: readonly number[]): boolean;
	/** Change a container's structure as one undo entry. `mutate` receives the copied container
	 *  with its working children attached; write through it, never through a captured node. */
	commitContainer(args: CommitContainerStructuralArgs): Promise<boolean>;
	/** The controller's `typingKeystroke`, for a leaf below the root. */
	typingKeystroke: CommitController['typingKeystroke'];
	/** The keystroke's write in place, through the commit frame, for a write that keeps the
	 *  leaf's kind. */
	typeLeaf: CommitController['typeLeaf'];
	/** Put the caret at a document position through the editor's caret landing, for an edit that
	 *  moves the caret without a commit. */
	land(pos: CaretPosition): Promise<LandingOutcome>;
	/** Removes the block at `path` whole through the range-edit core, in one commit; the caret lands
	 *  where the core puts it on the side `gesture` points. */
	removeWhole(
		path: DocPath,
		gesture: RemovalGesture,
		commit: Pick<SourceSplice, 'op' | 'snapshot' | 'history'>
	): Promise<boolean>;
	/** Where Backspace at the start of the block at `path` (`dir` -1), or Delete at its end (1),
	 *  lands when it joins nothing, as the range-edit core places a removal's caret there. */
	beside(path: DocPath, dir: -1 | 1): Landing | GapCaretSelection | null;
	/** Report a write refused before its commit to the editor's `error` event. */
	reportCommitError(error: unknown, op: OperationKind, path: DocPath): void;
	/** A write made while peer changes wait, written past them once they land; null when none wait. */
	overWaiting(write: WaitedWrite, op?: OpDescriptor): Promise<boolean> | null;
	/** Whether peer changes wait on the next write, which then writes its text and completes nothing. */
	peersWaiting(): boolean;
}

export type InPlaceResult =
	| { readonly wrote: false }
	| {
			readonly wrote: true;
			/** Where the caret goes when the write took it out of the leaf's element (a merge, an
			 *  ancestor that changed kind or collapsed); null when the leaf's element keeps it. */
			readonly relanding: Relanding | null;
	  };

/** A caret to put back after a write, and the blocks the write left where it wrote: focus already
 *  outside them means a blur committed the write, and the caret stays where it went. */
export interface Relanding {
	readonly caret: CaretPosition;
	readonly window: { readonly list: DocPath; readonly at: number; readonly count: number };
}

/** What a commit writing new text into one leaf resolves to. */
export type LeafWriteResult = { readonly wrote: false } | LeafWriteLanded;

/** `caret` is where the caret goes after the write and its list's fix-up, and `window` the
 *  written block's replacement run; a collapsed ancestor places the caret itself afterwards. */
export interface LeafWriteLanded extends Relanding {
	readonly wrote: true;
	/** Whether the write put new blocks in the position rather than rewriting the leaf. */
	readonly replaced: boolean;
}

/** A leaf write by document path: `caret` is an offset into the text as written, `snapshotOffset`
 *  one into the leaf's current bytes, where undo puts the caret back when nothing is focused. */
export interface LeafTextOptions {
	caret: number;
	snapshotOffset: number;
	/** Where the caret goes, from where the write left it; a collapsed ancestor overrides it. */
	landing?: (landed: LeafWriteLanded) => Landing | null;
}

// ── Replace ─────────────────────────────────────────────────────────────────

/** Which replacement block the caret lands in, at `offset` (`CURSOR_END` for its end) or at
 *  `path` below it. */
export interface ReplaceFocus {
	replacementIndex: number;
	offset: number;
	path?: number[];
}

export interface ReplaceOptions {
	/** Where undo puts the caret back when nothing is focused: where the gesture began. */
	snapshotOffset: number;
	/** A clipboard's own trailing blank line, landed as the document's when nothing follows. */
	trailingBlank?: boolean;
	/** The route a drop or text typed over a block names in the edit event, in place of the block
	 *  count. */
	source?: ReplaceSource;
	/** How many blocks a paste landed: the edit event is then `paste` with that count. */
	pasted?: number;
}

export type ReplaceSource = Extract<
	OperationDetailMap['replaceBlock'],
	{ source: unknown }
>['source'];

// ── List context ───────────────────────────────────────────────────────────

/** A list's item edits; each resolves to whether bytes landed. */
export interface ListContext {
	insertItemAfter(itemIndex: number, newItem?: CstNode): Promise<boolean>;
	exitListAtItem(itemIndex: number): Promise<boolean>;
	indentItem(itemIndex: number): Promise<boolean>;
	unindentItem(itemIndex: number): Promise<boolean>;
	/**
	 * Split the item mid-content: first half stays, second half moves into a
	 * new sibling item. Emits exactly one undo snapshot and one edit event.
	 */
	splitItemAtOffset(itemIndex: number, innerIndex: number, offset: number): Promise<boolean>;
	/** Promote a nested list item to this parent list's level; `nestedListNode` is a live-tree
	 *  reference, and writes go through the commit. */
	promoteNestedItem(
		parentItemIndex: number,
		nestedListNode: NodeView,
		nestedItemIndex: number
	): Promise<boolean>;
	/** Returns this list's index in its enclosing list (for nested-list promotion). */
	getContainingItemIndex(): number;
}

// ── Table context ──────────────────────────────────────────────────────────

export type CellPosition = 'start' | 'end' | number;

export interface TableContext {
	/** A key's move to another cell; the cell comes into view as any arrow arrival does. */
	focusCell(rowIdx: number, colIdx: number, position: CellPosition): void;
	/** Scroll the grid sideways so the cell's column is inside the table's own box. */
	revealColumn(rowIdx: number, colIdx: number): void;

	exitUpward(stickyX: number): void;
	exitDownward(stickyX: number): void;

	/** The cell action menu, opened from the keyboard under the cell. */
	openCellMenu(rowIdx: number, colIdx: number): void;
	notifyCellFocused(rowIdx: number, colIdx: number): void;
	notifyCellBlurred(): void;

	insertRowAbove(rowIdx: number): Promise<void>;
	insertRowBelow(rowIdx: number): Promise<void>;
	insertColumnLeft(colIdx: number): Promise<void>;
	insertColumnRight(colIdx: number): Promise<void>;
	deleteRow(rowIdx: number): Promise<void>;
	deleteColumn(colIdx: number): Promise<void>;
	/** Move a body row up/down among body rows. The header row is fixed (no-op on it). */
	moveRowUp(rowIdx: number): Promise<void>;
	moveRowDown(rowIdx: number): Promise<void>;
	/** Move a body row to an arbitrary target index (drag reorder); no-op if from === to. */
	reorderRowTo(from: number, to: number): Promise<void>;
	/** Move a column to an arbitrary target index (drag reorder); no-op if from === to. */
	reorderColumnTo(from: number, to: number): Promise<void>;
	/** Move a column left/right; no-op at the first/last column boundary. */
	moveColumnLeft(colIdx: number): Promise<void>;
	moveColumnRight(colIdx: number): Promise<void>;
	cycleAlignment(colIdx: number): Promise<void>;
	/** Set a column's alignment directly, as opposed to cycling it. */
	setColumnAlignment(colIdx: number, alignment: TableAlignment): Promise<void>;
}

/**
 * The `TableContext` mutations addressed by a single row or column index, the names both the
 * hover menu and the cell's table commands dispatch through. Derived from the interface
 * rather than listed beside it, so a member with any other signature cannot be named.
 */
export type TableAxisAction = {
	[K in keyof TableContext]: TableContext[K] extends (index: number) => Promise<void> ? K : never;
}[keyof TableContext];
