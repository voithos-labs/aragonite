/**
 * The structural edits shared by the top-level and container BlockEditActions, over a
 * `CommitScope`. Each method is the interior case only: no edge guards, no handing up to
 * the parent, no unwrap dispatch; the factories add those.
 */

import { rendered } from '../rendered';
import { CURSOR_END } from '../block-component';
import type { CstNode } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import {
	displayLength,
	documentLineEnding,
	firstDisplayLine,
	isBlankText,
	ownTrailingLineEnding,
	withLineEnding
} from '../core/lines';
import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';
import type { BodyParent } from '../tree-operations/node-primitives';
import type { OpDescriptor } from '../schema/operations';
import { normalizeReplacementForBody } from '../tree-operations/paste/body-write';
import { landedPastePosition, trackedPasteCaret } from './focus-target';
import {
	splitNode as performSplit,
	type SplitResult,
	mergeWithNext as performMergeNext,
	type MergeResult,
	mergeIntoPrevDeepLeaf,
	normalizeReplacementTrivia,
	emptyParagraph,
	landAtTaskStart,
	writeKeepingTaskMarker
} from '../tree-operations';
import { ensureEditableContainers } from '../schema/opened-reading';
import {
	replacePreservingFirst,
	stampStructuralChange,
	type StructuralChange
} from '../tree-operations/structural-change';
import { spliceMany } from '../tree-operations/splice-many';
import { openParagraph } from '../tree-operations/opened-paragraph';
import type { TrackedPosition } from '../tree-operations/fix-up/apply';
import type { TaskStartLanding } from '../tree-operations/list/reconcile-task';
import { isMergeEligible, isBlockEditable } from '../schema/merge-rules';
import { getBlockKindDescriptor } from '../schema/block-kind-descriptor';
import { rowContentRange, rowIsOpenerLine } from '../schema/reserved-chrome';
import type {
	BlockCaret,
	BlockEditActions,
	LeafTextOptions,
	LeafWriteLanded,
	LeafWriteResult,
	ReplaceFocus,
	ReplaceOptions,
	TypedText,
	UndoGrouping
} from '../action-contracts';
import {
	closeWrittenOpeners,
	legalizeWrite,
	settledCaretPosition,
	type LegalWrite,
	type FixedUpWrite
} from '../tree-operations/content-write';
import { createPathScope, type CommitScope, type ScopeCommitArgs } from './block-edit-scope';
import type { EditorRoot } from './deps';
import { docPathFrom } from '../core/coordinate-spaces';
import { emptiesSlide } from '../schema/slide-picture';
import { previewContentReparse, unlessFocusMoved } from './replacement-focus';
import type { CaretPosition, Landing } from '../selection/primitives';
import type { RevealPolicy } from '../selection/caret-landing';
import type { RemovalGesture } from '../selection/caret-target';
import { admitsWrite } from './commit/reading-write-gate';
import { refusedWrite, withStoredCaret } from './stored-caret';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkCaretInWrittenText } from '../invariants/write-caret';
import { holdOrderedRun } from '../tree-operations/list/ordered-markers';

/** A commit at child `i` that may join it with its neighbour on `dir`'s side: the caret lands where
 *  `joined` says, else beside the neighbour; one that changed nothing leaves no undo entry. */
function commitJoin(
	scope: CommitScope,
	i: number,
	dir: -1 | 1,
	args: Omit<ScopeCommitArgs, 'eventTarget' | 'landing' | 'discardIfNoop'> & {
		joined?: () => CaretPosition | null;
	}
): Promise<boolean> {
	const { joined, ...commit } = args;
	return scope.commit({
		...commit,
		eventTarget: i,
		landing: () => joined?.() ?? scope.beside(i, dir),
		discardIfNoop: true
	});
}

/** What both merge directions do when the neighbour cannot merge; `dir` names its side. */
async function handleIneligibleNeighbor(
	scope: CommitScope,
	i: number,
	dir: -1 | 1
): Promise<boolean> {
	const neighbor = i + dir;
	const neighborKind = scope.children()[neighbor].kind;
	// A neighbour focused as a whole is focused, not deleted: the first keypress highlights
	// it, a second deletes it. First so an editable but not mergeable kind never stops here.
	if (getBlockKindDescriptor(neighborKind).blockFocus === 'whole-block') {
		await scope.land(scope.at(neighbor, [], 0));
		return false;
	}
	// Joins nothing: the commit changes no byte and only lands the caret beside the neighbour.
	if (isBlockEditable(neighborKind))
		return commitJoin(scope, i, dir, {
			snapshot: { index: i, offset: dir < 0 ? 0 : CURSOR_END },
			op: { kind: 'merge', detail: { direction: dir < 0 ? 'prev' : 'next' } },
			mutate: () => ({ op: 'noop' })
		});
	// The caret stays in the block the key was pressed in, on the removed block's far side.
	return scope.removeWhole(neighbor, dir < 0 ? 'Delete' : 'Backspace', {
		snapshot: { index: i, offset: dir < 0 ? 0 : CURSOR_END },
		op: { kind: 'delete' }
	});
}

// ── The keystroke ────────────────────────────────────────────────────────────

/** Every level's `updateBlockContent`: a commit when the trial reparse sees the block change, an
 *  in-place write otherwise, both in `typeIn`'s entry. `op` names a write that is no keystroke. */
export function contentUpdate(
	scope: CommitScope,
	op?: OpDescriptor
): BlockEditActions['updateBlockContent'] {
	return (index, text, mode, history, preEditOffset, postEditFocusOffset, selection) => {
		scope.caretMemory.forget();
		assertInvariant('caret-in-written-text', () =>
			checkCaretInWrittenText(text, postEditFocusOffset ?? preEditOffset)
		);
		const kind = () => scope.children()[index]?.kind;
		if (!admitsWrite(scope, 'updateContent', kind)) return refusedWrite();
		const legal = legalizeWrite(scope.target(), index, text, mode, scope.reading.grammar);
		const write = selection ? { ...legal, selection } : legal;
		const caretAt = postEditFocusOffset ?? preEditOffset;
		const caret = write.storedOffset(caretAt);
		const open = postEditFocusOffset === undefined ? 0 : write.openLinesAt(postEditFocusOffset);
		// Before `typeIn` pushes an entry for it: the block holds these bytes already, so the key
		// resolves as a write that landed and the block puts its caret back without a repaint.
		if (write.unchanged)
			return withStoredCaret(Promise.resolve(true), caret, write.storedOffset, true, open);
		// Peer changes waiting on this write (a composition's) land first, and it's written past them.
		if (scope.peersWaiting()) {
			const before = scope.children()[index]?.raw ?? '';
			const over = scope.overWaiting(
				index,
				{ before, after: write.text, caret, began: preEditOffset },
				op
			);
			if (over) return withStoredCaret(over, caret, write.storedOffset, false, open);
		}
		// Decided before `work` first yields, which `typeIn` runs up to before it returns.
		let keepsCaret = false;
		const key = () =>
			history === 'join-typing' && !op
				? typedText(scope.children()[index].raw, text, preEditOffset, caretAt)
				: null;
		const done = scope.typeIn(index, preEditOffset, history, async (run) => {
			const goingOn = run.goOn(key);
			if (goingOn) return goingOn;
			const trial = previewContentReparse(scope.target(), index, write, scope.reading.grammar);
			// A container above can take typed text in place too: a to-do's box, a line's indent.
			const taken = caret < caretAt || isBlankText(text.slice(0, caretAt));
			// A marker takes no letter or digit after the caret, so one there leaves the caret put.
			const movable = /[^\p{L}\p{N}\r\n]/u.test(text.charAt(caretAt));
			return movable && (trial.op !== 'noop' || taken) ? run.start(key(), writes) : writes();

			async function writes(): Promise<boolean> {
				if (trial.op !== 'noop' || takesSlide(scope, index, write)) {
					const landed = await commitLeafText(scope, index, write, {
						snapshotOffset: preEditOffset,
						caret,
						landing: unlessFocusMoved,
						history: 'join-typing',
						op
					});
					return landed.wrote;
				}
				const written = scope.typeLeaf(index, write, caret, op);
				if (!written.wrote) return false;
				keepsCaret = !written.relanding;
				if (!written.relanding) return true;
				await rendered();
				const relanding = unlessFocusMoved(written.relanding);
				if (relanding) await scope.land(relanding);
				return true;
			}
		});
		return withStoredCaret(done, caret, write.storedOffset, keepsCaret, open);
	};
}

/** What a key typed in front of `caret` to make `before` into `text`; null for a delete, and for
 *  a line break, which takes a container's prefix. */
function typedText(before: string, text: string, began: number, caret: number): TypedText | null {
	const at = sharedPrefixLength(before, text, began);
	const typed = text.slice(at, caret);
	if (caret <= at || typed.includes('\n')) return null;
	const rest = sharedSuffixLength(before, text, Math.min(before.length - at, text.length - caret));
	const paired = text.slice(caret, text.length - rest);
	return { at, typed, paired, over: before.length - rest - at };
}

// ── One leaf's new text through a commit ─────────────────────────────────────

/**
 * Commit new text into child `index`, nothing when it is the child's bytes already. Offsets are
 * stored bytes: `snapshotOffset` is undo's caret when nothing is focused, `caret` the one after.
 */
export async function commitLeafText(
	scope: CommitScope,
	index: number,
	write: LegalWrite,
	opts: {
		snapshotOffset: number;
		caret: number;
		/** Where the caret goes, from where the write left it; a collapsed ancestor overrides it. */
		landing?: (landed: LeafWriteLanded) => Landing | null;
		reveal?: RevealPolicy;
		/** `join-typing` for a keystroke, whose typing push already made the entry. */
		history?: UndoGrouping;
		op?: OpDescriptor;
	}
): Promise<LeafWriteResult> {
	if (write.unchanged) return { wrote: false };
	if (takesSlide(scope, index, write)) return removeSlide(scope, index, write, opts);
	let readSettled = (): FixedUpWrite | null => null;
	let landed: LeafWriteLanded | null = null;
	// Read after the commit: the list's fix-up can move the written block.
	const readLanded = (): LeafWriteLanded => {
		const settled = readSettled() ?? { change: { op: 'noop' }, textStart: 0 };
		const { change } = settled;
		const at = settledCaretPosition(settled, index, opts.caret, scope.children());
		const replaced = change.op === 'replace';
		return {
			wrote: true,
			caret: scope.at(at.index, [], at.offset),
			window: {
				list: scope.path,
				at: replaced ? change.at : index,
				count: replaced ? change.newCount : 1
			},
			replaced: change.op !== 'noop'
		};
	};
	const wrote = await scope.commit({
		snapshot: { index, offset: opts.snapshotOffset },
		eventTarget: index,
		op: opts.op ?? { kind: 'updateContent', detail: { length: write.text.length } },
		mutate: (view) => {
			const settled = view.writeLeaf([index], write);
			readSettled = () => settled;
			stampStructuralChange(view.body.children, settled.change, view.sharing);
			return settled.change;
		},
		landing: () => {
			landed ??= readLanded();
			return opts.landing?.(landed) ?? null;
		},
		reveal: opts.reveal,
		history: opts.history
	});
	// The result comes from the commit, not the landing: a collapsed ancestor's landing replaces
	// this one without calling it.
	if (!wrote) return { wrote: false };
	return landed ?? readLanded();
}

/** Whether `write` takes the picture that is all a carousel's slide holds. */
function takesSlide(scope: CommitScope, index: number, write: LegalWrite): boolean {
	const target = scope.target();
	const holder = 'owner' in target ? target.owner : undefined;
	return emptiesSlide(holder, scope.children()[index], write.text, scope.reading);
}

/** The slide goes with its picture, so no blank frame is left: the next one takes the caret, else
 *  the one before, else the title. */
async function removeSlide(
	scope: CommitScope,
	index: number,
	write: LegalWrite,
	opts: { snapshotOffset: number; history?: UndoGrouping }
): Promise<LeafWriteResult> {
	const last = index === scope.children().length - 1;
	const gesture = write.selection?.cut ? 'cut' : last ? 'Backspace' : 'Delete';
	const wrote = await scope.removeWhole(index, gesture, {
		snapshot: { index, offset: opts.snapshotOffset },
		op: { kind: 'delete' },
		history: opts.history
	});
	if (!wrote) return { wrote };
	const window = { list: scope.path, at: index, count: 0 };
	return { wrote, caret: scope.at(index, [], 0), window, replaced: true };
}

/**
 * {@link commitLeafText} for a caller holding the leaf's document path: `text` as written, made
 * legal against the leaf's parent, with `caret` an offset into it.
 */
export async function commitLeafTextAt(
	root: EditorRoot,
	leafPath: readonly number[],
	text: string,
	opts: LeafTextOptions
): Promise<LeafWriteResult> {
	const scope = createPathScope(root, docPathFrom(leafPath.slice(0, -1)));
	const index = leafPath[leafPath.length - 1];
	if (!scope || !scope.children()[index]) return { wrote: false };
	const write = legalizeWrite(scope.target(), index, text, 'literal', scope.reading.grammar);
	return commitLeafText(scope, index, write, {
		snapshotOffset: opts.snapshotOffset,
		caret: write.storedOffset(opts.caret),
		landing: opts.landing
	});
}

/** Each edit resolves to whether bytes landed. */
export interface BlockEditCore {
	split(i: number, offset: number): Promise<boolean>;
	descendToBody(i: number): Promise<boolean>;
	insertParagraph(i: number, text: string): Promise<boolean>;
	mergeWithPreviousInterior(i: number): Promise<boolean>;
	mergeWithNextInterior(i: number): Promise<boolean>;
	deleteInterior(i: number, gesture: RemovalGesture): Promise<boolean>;
	updateBlockMetadata(
		i: number,
		metadata: Record<string, unknown>,
		options?: { caret?: BlockCaret }
	): Promise<boolean>;
	replaceRaw(i: number, raw: string, caret?: number): Promise<boolean>;
	/** Resolves to how many blocks landed in the position, or null when nothing was written. */
	replaceBlock(
		i: number,
		replacement: CstNode[],
		focus: ReplaceFocus | undefined,
		options: ReplaceOptions
	): Promise<number | null>;
}

/** The edit event a replace names: a paste and the blocks it landed, a drop's or a draft's source,
 *  else how many blocks landed. A container reports an empty replace as the delete it is. */
function replaceOp(scope: CommitScope, count: number, options?: ReplaceOptions): OpDescriptor {
	const { pasted, source } = options ?? {};
	if (pasted !== undefined) return { kind: 'paste', detail: { count: pasted } };
	if (source) return { kind: 'replaceBlock', detail: { source } };
	if (count === 0 && scope.collapseEmptyReplaceToDelete) return { kind: 'delete' };
	return { kind: 'replaceBlock', detail: { count } };
}

/** The clipboard's trailing blank line as the document's own, at its end when none is there yet
 *  and the document already ended in a line break. A container's body has no `suffix`. */
function landTrailingBlank(body: BodyParent, afterIndex: number, endedBefore: boolean): void {
	if (!endedBefore || body.suffix !== '' || afterIndex !== body.children.length) return;
	body.suffix = body.lineEnding;
}

/** The caller's focus in the blocks that land: past the body rule's escapes, and moved with its
 *  bytes when a to-do's first slot reads the blocks as its text. */
function landedFocus(
	focus: ReplaceFocus,
	mapIndex: (index: number) => number,
	atTaskStart: TaskStartLanding | null
): ReplaceFocus {
	const index = mapIndex(focus.replacementIndex);
	if (!atTaskStart) return { ...focus, replacementIndex: index };
	const moved = atTaskStart.caretAt(index, focus.offset);
	return { replacementIndex: moved.index, offset: moved.offset };
}

/** A metadata write that no bytes would carry could not survive a reload: a leaf's metadata is what
 *  its opener reads, and a type may have no spelling for the data. Refused in every build (G1.110). */
function refuseMetadata(scope: CommitScope, i: number, why: string): void {
	const message = `updateBlockMetadata wrote nothing: ${why}. A command rewrites bytes with replaceRaw.`;
	assertInvariant('metadata-without-rebuild', () => ({
		code: 'metadata-without-rebuild',
		message
	}));
	scope.reportCommitError(new Error(`aragonite: ${message}`), 'metadataUpdate', i);
}

// A row that is the opening line spells the data (a `:::` type's name), so the type's writer
// rewrites it; null: no spelling for the data; undefined: the rebuild writes it from metadata.
function spelledRow(
	scope: CommitScope,
	node: NodeView,
	data: Record<string, unknown>
): LegalWrite | null | undefined {
	const row = node.children?.[0];
	if (!row || !rowIsOpenerLine(node.kind)) return undefined;
	const written = getBlockKindDescriptor(node.kind).writeData?.(node, data, scope.reading.grammar);
	if (written === undefined || written === null) return written;
	const target = scope.target();
	const lineEnding = 'lineEnding' in target ? target.lineEnding : documentLineEnding(target);
	const text = firstDisplayLine(written).text + ownTrailingLineEnding(row.raw);
	const parent = { children: node.children, owner: node, lineEnding };
	return legalizeWrite(parent, 0, text, 'literal', scope.reading.grammar);
}

/** Where a caret at `offset` on a title row that held `before` lands on `now`'s: through the row's
 *  rewrite, and never on the marker in front of the title. */
function titleRowOffset(before: string | undefined, now: NodeView | undefined, offset: number) {
	const after = now?.children?.[0];
	if (!now || before === undefined || !after) return offset;
	const kept = offsetThroughRewrite(before, after.raw, offset);
	return Math.max(kept, rowContentRange(now, after).start);
}

/** Where an offset in `before` sits in `after`: on the same text when it is outside the span the
 *  rewrite changed, else at the end of what replaced that span. */
function offsetThroughRewrite(before: string, after: string, offset: number): number {
	const shorter = Math.min(before.length, after.length);
	let head = 0;
	while (head < shorter && before[head] === after[head]) head++;
	let tail = 0;
	while (tail < shorter - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
	if (offset <= head) return offset;
	if (offset >= before.length - tail) return offset + after.length - before.length;
	return after.length - tail;
}

export function createBlockEditCore(scope: CommitScope): BlockEditCore {
	const core: BlockEditCore = {
		async split(i, offset) {
			let split: SplitResult | undefined;
			return scope.commit({
				snapshot: { index: i, offset },
				eventTarget: i,
				op: { kind: 'split', detail: { at: offset } },
				mutate: (view) => {
					split = performSplit(view.body, i, offset, view.sharing, view.reading);
					stampStructuralChange(view.body.children, split.change, view.sharing);
					return split.change;
				},
				// The primitive's index, not `i + 1`: a first half that parses to several blocks
				// pushes the second half further down.
				landing: () =>
					split
						? { ...scope.at(split.secondHalfIndex, [], split.landingOffset), fresh: true }
						: null,
				// A single-line block (a title row) splits to nothing, so discard rather than
				// push a dead undo entry on a rebound Enter.
				discardIfNoop: true
			});
		},

		async descendToBody(i) {
			const children = scope.children();
			// A body child already exists: the caret goes on as Delete at the row's end lands, no undo entry.
			if (i + 1 < children.length)
				return commitJoin(scope, i, 1, {
					snapshot: { index: i, offset: CURSOR_END },
					op: { kind: 'appendBlock' },
					mutate: () => ({ op: 'noop' })
				});
			return scope.commit({
				snapshot: { index: i, offset: 0 },
				eventTarget: i + 1,
				op: { kind: 'appendBlock' },
				mutate: (view) => {
					const body = emptyParagraph('', view.body.lineEnding);
					view.body.children.splice(i + 1, 0, body);
					const change: StructuralChange = { op: 'insert', at: i + 1, count: 1 };
					stampStructuralChange(view.body.children, change, view.sharing);
					return change;
				},
				landing: () => scope.at(i + 1, [], 0)
			});
		},

		/**
		 * The paragraph the between-blocks caret creates (`selection/gap-caret.ts`). `i` is a
		 * boundary index, so `children.length` appends; the caret lands after the given text.
		 */
		async insertParagraph(i, text) {
			return scope.commit({
				snapshot: { index: i, offset: 0 },
				eventTarget: i,
				op: { kind: 'insertBlock' },
				mutate: (view) => openParagraph(view.body, i, text, view.sharing, scope.partedBelow()),
				landing: () => scope.at(i, [], displayLength(text))
			});
		},

		async mergeWithPreviousInterior(i) {
			const children = scope.children();
			const prevKind = children[i - 1].kind;
			const currKind = children[i].kind;

			if (!isMergeEligible(prevKind, currKind)) return handleIneligibleNeighbor(scope, i, -1);

			let mergeResult: ReturnType<typeof mergeIntoPrevDeepLeaf> = null;
			const tracked: TrackedPosition = { index: -1, offset: 0 };
			const joinedAt = (): CaretPosition | null => {
				if (!mergeResult) return null;
				const join = mergeResult.landing(scope.children());
				return scope.at(join.index, join.targetPath, join.joinOffset);
			};
			return commitJoin(scope, i, -1, {
				snapshot: { index: i, offset: 0 },
				op: { kind: 'merge', detail: { direction: 'prev' } },
				mutate: (view) => {
					mergeResult = mergeIntoPrevDeepLeaf(view.body, i, view.sharing, view.reading, tracked);
					if (!mergeResult) return { op: 'noop' };
					view.describeEdit({ removed: true });
					return mergeResult.change;
				},
				trackCaret: tracked,
				// The primitive's answer, since the fix-up after the delete can merge the joined
				// block into the one above it.
				joined: joinedAt
			});
		},

		async mergeWithNextInterior(i) {
			const children = scope.children();
			const currKind = children[i].kind;
			const nextKind = children[i + 1].kind;

			if (!isMergeEligible(currKind, nextKind)) return handleIneligibleNeighbor(scope, i, 1);

			// The caret offset is the primitive's answer, not `displayLength` read beforehand: live
			// mode's clean-up at the join can drop marker runs and move where the two blocks met.
			let merged: MergeResult = { change: { op: 'noop' }, joinOffset: 0 };
			return commitJoin(scope, i, 1, {
				snapshot: { index: i, offset: CURSOR_END },
				op: { kind: 'merge', detail: { direction: 'next' } },
				mutate: (view) => {
					merged = performMergeNext(view.body, i, view.reading, view.sharing);
					stampStructuralChange(view.body.children, merged.change, view.sharing);
					return merged.change;
				},
				// A refused join (the joined bytes read as several blocks) changes nothing.
				joined: () => (merged.change.op !== 'noop' ? scope.at(i, [], merged.joinOffset) : null)
			});
		},

		deleteInterior: (i, gesture) =>
			scope.removeWhole(i, gesture, { snapshot: { index: i, offset: 0 }, op: { kind: 'delete' } }),

		async updateBlockMetadata(i, metadata, options) {
			const children = scope.children();
			if (i < 0 || i >= children.length) return false;
			const fields = Object.keys(metadata);
			if (fields.length === 0) return false;
			const node = children[i];
			if (!getBlockKindDescriptor(node.kind).isContainer) {
				refuseMetadata(scope, i, `'${node.kind}' is a leaf, whose metadata comes from its bytes`);
				return false;
			}
			const row = spelledRow(scope, node, { ...(node.metadata ?? {}), ...metadata });
			if (row === null) {
				refuseMetadata(scope, i, `'${node.kind}' has no spelling for that data`);
				return false;
			}
			if (row?.unchanged) return false;
			const rowBefore = node.children?.[0]?.raw;
			return scope.commit({
				snapshot: { index: i, offset: 0 },
				eventTarget: i,
				op: { kind: 'metadataUpdate', detail: { fields } },
				mutate: (view) => {
					if (row) {
						view.writeLeaf([i, 0], row);
						return { op: 'noop' };
					}
					// Owned, so the commit rebuilds it and re-derives its kind: metadata can rewrite the
					// opener line (an alert's type).
					const [node] = view.own([i]);
					node.metadata = { ...(node.metadata ?? {}), ...metadata } as typeof node.metadata;
					return { op: 'noop' };
				},
				landing: () => {
					const caret = options?.caret;
					if (!caret) return null;
					const onRow = caret.path.length === 1 && caret.path[0] === 0;
					const offset = onRow
						? titleRowOffset(rowBefore, scope.children()[i], caret.offset)
						: caret.offset;
					return scope.at(i, caret.path, offset);
				}
			});
		},

		async replaceRaw(i, raw, caret) {
			const node = scope.children()[i];
			if (!node) return false;
			const target = scope.target();
			const lineEnding = 'lineEnding' in target ? target.lineEnding : documentLineEnding(target);
			const text = withLineEnding(raw, lineEnding);
			const write = legalizeWrite(target, i, text, 'literal', scope.reading.grammar);
			const kept = caret === undefined ? undefined : offsetThroughRewrite(node.raw, text, caret);
			// With no caret to keep, only a block that became new blocks takes one, at its start.
			const landed = await commitLeafText(scope, i, write, {
				snapshotOffset: caret ?? 0,
				caret: kept === undefined ? 0 : write.storedOffset(kept),
				landing: (written) =>
					kept !== undefined || written.replaced ? unlessFocusMoved(written) : null
			});
			return landed.wrote;
		},

		async replaceBlock(i, given, focus, options) {
			const children = scope.children();
			if (i < 0 || i >= children.length) return null;
			// A replacement is built before any content write sees it, so the container's body rule
			// is applied here, to every block in it.
			const target = scope.target();
			const owner = 'owner' in target ? target.owner : undefined;
			const lineEnding = 'lineEnding' in target ? target.lineEnding : documentLineEnding(target);
			const legal = normalizeReplacementForBody(owner, given, lineEnding, scope.reading.grammar);
			const atTaskStart = landAtTaskStart(owner, i, legal.replacement, scope.reading.grammar);
			const replacement = atTaskStart?.nodes ?? legal.replacement;
			const caret = focus && landedFocus(focus, legal.mapIndex, atTaskStart);
			const focusIndex = caret?.replacementIndex ?? 0;
			// The fix-up's merges can move where the caret belongs, so the commit keeps it updated.
			const tracked = caret
				? trackedPasteCaret(replacement, i, focusIndex, caret.offset)
				: undefined;
			const snapshot = { index: i, offset: options.snapshotOffset };
			const op = replaceOp(scope, replacement.length, options);
			if (replacement.length === 0) {
				// None is `deleteBlock`, a delete no key asked for.
				return (await scope.removeWhole(i, 'keyless', { snapshot, op })) ? 0 : null;
			}
			const wrote = await scope.commit({
				snapshot,
				eventTarget: i,
				op,
				trackCaret: tracked,
				mutate: (view) => {
					const old = view.body.children[i];
					const trivia = normalizeReplacementTrivia(old, replacement);
					for (const node of trivia) ensureEditableContainers(node, view.body.lineEnding);
					const normalized = closeWrittenOpeners(
						view.body,
						i,
						old.raw,
						trivia,
						scope.reading.grammar
					);
					const { children, owner } = view.body;
					// An ordered list replaced whole (an item it dissolves) hands its count to the runs after it.
					const carry = holdOrderedRun(view.body, i);
					const change = writeKeepingTaskMarker(owner, children, i, view.sharing, () => {
						spliceMany(children, i, 1, normalized);
						// The first id carries over only to a block of the same kind, whose component
						// the position keeps; another kind mounts a component of its own anyway.
						const replaced: StructuralChange =
							normalized[0].kind === old.kind
								? replacePreservingFirst(i, 1, normalized.length)
								: { op: 'replace', at: i, count: 1, newCount: normalized.length };
						stampStructuralChange(children, replaced, view.sharing);
						return replaced;
					});
					carry?.(true, view.sharing, scope.reading.grammar);
					if (options?.trailingBlank) {
						landTrailingBlank(
							view.body,
							i + normalized.length,
							ownTrailingLineEnding(old.raw) !== ''
						);
					}
					return change;
				},
				landing: () => {
					if (!caret || !tracked) return null;
					if (caret.path) return scope.at(i + focusIndex, caret.path, caret.offset);
					const at = landedPastePosition(scope.children()[tracked.index], tracked, caret.offset);
					return scope.at(tracked.index, at.path, at.offset);
				}
			});
			return wrote ? replacement.length : null;
		}
	};

	return core;
}
