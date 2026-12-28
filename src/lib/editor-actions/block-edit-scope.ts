/**
 * What the shared block-edit core needs of one block list, the document root or a container.
 * The factories here are the only place the commit's document-absolute paths (`DocPath`) are
 * made; the core hands over local indices only, and a dev-mode check covers JS callers.
 */

import type { OpDescriptor, OperationKind } from '../schema/operations';
import { emitCommitError } from '../editor-events';
import type {
	CommitLanding,
	ContainerEditActions,
	ContainerScope,
	InPlaceResult,
	MultiScopeTarget,
	TypedRunWrites,
	UndoGrouping,
	WaitedWrite
} from '../action-contracts';
import { blockNodeAt, type BodyParent } from '../tree-operations/node-primitives';
import type { NodeView } from '../core/node-views';
import type { StructuralChange } from '../tree-operations/structural-change';
import type { SharingState } from '../tree-operations/sharing';
import type { TrackedPosition } from '../tree-operations/fix-up/apply';
import type { LegalWrite, WriteTarget } from '../tree-operations/content-write';
import type { Reading } from '../schema/reading';
import type { DocumentStamps } from './commit/document-stamp';
import type { CaretMemory } from '../caret/caret-memory';
import { containerScopeState } from '../tree-operations/parent-scope';
import { asDocPath, type DocPath, docPathFrom, extendDocPath } from '../core/coordinate-spaces';
import type { CaretPosition, Landing } from '../selection/primitives';
import type { GapCaretSelection } from '../selection/gap-caret';
import type { LandingOutcome, RevealPolicy } from '../selection/caret-landing';
import type { RemovalGesture } from '../selection/caret-target';
import { removeWholeBlock } from '../selection/cross-block/range-removal';
import { writeOverWaiting } from './commit/remote-write';
import { getStateForNode } from '../block-lists/state-registry';
import type { EditorActionsDeps, EditorRoot, UndoController } from './deps';
import type { NestedActionsDeps } from './nested/nested-actions';
import type { BlockListState } from '../block-lists/block-list-state.svelte';
import { createContainerEditActions, landingBeside } from './container-edit';

/** The copied children the core's `mutate` writes through, the same shape at both levels. */
export interface MutationView {
	/** The children this mutation writes and the container they belong to. */
	readonly body: BodyParent;
	readonly sharing: SharingState;
	/** The editor's reading, for mutations that re-parse and joins that clean up after themselves. */
	readonly reading: Reading;
	/** Tells the commit's fix-up what the mutation did beyond its splice; see `ContainerScope`. */
	describeEdit: ContainerScope['describeEdit'];
	own: ContainerScope['own'];
	writeLeaf: ContainerScope['writeLeaf'];
}

export interface ScopeCommitArgs {
	/** Where undo puts the caret back, as a local index in this list, when nothing is focused. */
	snapshot: { index: number; offset: number };
	/** Local index the edit event targets; the factory prefixes the scope's absolute path. */
	eventTarget: number;
	op: OpDescriptor;
	mutate: (view: MutationView) => StructuralChange;
	/** Where the caret goes, read after the commit; built with the scope's `at`. */
	landing?: CommitLanding;
	/** How far the landing moves the viewport; `'into-view'` when absent. */
	reveal?: RevealPolicy;
	/** A structural edit that can change nothing, so the commit discards its snapshot. Never on
	 *  content or metadata commits, whose `noop` still carries a byte change (`DiscardIfNoop`). */
	discardIfNoop?: boolean;
	/** `join-typing` for a keystroke's own commit, which joins the entry its `typeIn` pushed. */
	history?: UndoGrouping;
	/** A local position the list's fix-up updates in place, read back by the landing. */
	trackCaret?: TrackedPosition;
}

export interface CommitScope {
	/** This list's document path: empty at the root. */
	readonly path: DocPath;
	/** How the editor reads its bytes: the reading-mode check and the reparse grammar. */
	readonly reading: Reading;
	/** Which document the write being made was stamped with, for the write gate. */
	readonly stamps: DocumentStamps;
	/** How the caret arrived; a keystroke's write forgets it. */
	readonly caretMemory: Pick<CaretMemory, 'forget'>;
	/** Read only; mutation goes through the commit's copied view, never this. */
	children(): readonly NodeView[];
	/** The list as a write target before any write: its container and line ending, and at the
	 *  root the document with its trailing blank line. What the write rule and the trial read. */
	target(): WriteTarget;
	/** The id the typing batch keys on for child `i`. */
	idAt(i: number): string;
	/** Removes child `i` whole through the range-edit core, in one commit that names its snapshot
	 *  and edit event as `commit` does; the caret lands on the side `gesture` points. */
	removeWhole(
		i: number,
		gesture: RemovalGesture,
		args: Pick<ScopeCommitArgs, 'snapshot' | 'op' | 'history'>
	): Promise<boolean>;
	/** An empty replaceBlock emits `delete` (container) or `replaceBlock{count:0}` (top-level). */
	collapseEmptyReplaceToDelete: boolean;
	/** Whether a blank line or the document's end stands under this list's container. */
	partedBelow(): boolean;
	/** Resolves to whether bytes landed. */
	commit(args: ScopeCommitArgs): Promise<boolean>;
	/** One keystroke into child `i`: its undo entry (`history` says whose) is pushed before `work`
	 *  starts, and what `work` commits before its first await joins it. */
	typeIn<T>(
		i: number,
		preEditOffset: number,
		history: UndoGrouping,
		work: (run: TypedRunWrites) => Promise<T>
	): Promise<T>;
	/** The keystroke's in-place write, for a write the trial reparse keeps in its block. */
	typeLeaf(i: number, write: LegalWrite, caret: number, op?: OpDescriptor): InPlaceResult;
	/** Whether peer changes wait on the next write: one length check. */
	peersWaiting(): boolean;
	/** Child `i`'s write past peer changes waiting on it; null when none wait. */
	overWaiting(
		i: number,
		write: Omit<WaitedWrite, 'path'>,
		op?: OpDescriptor
	): Promise<boolean> | null;
	/** A position below child `i`. */
	at(i: number, subPath: readonly number[], offset: number): CaretPosition;
	/** Put the caret at `pos` through the editor's caret landing, for an edit with no commit. */
	land(pos: CaretPosition): Promise<LandingOutcome>;
	/** Where Backspace at child `i`'s start (`dir` -1), or Delete at its end (1), lands when it joins
	 *  nothing, read when asked (`ContainerEditActions.beside`). */
	beside(i: number, dir: -1 | 1): Landing | GapCaretSelection | null;
	/** Report a write to child `i` that was refused before its commit to the `error` event. */
	reportCommitError(error: unknown, op: OperationKind, i: number): void;
}

// ── Top-level adapter ────────────────────────────────────────────────────────

export function createTopLevelScope(
	deps: EditorActionsDeps,
	controller: UndoController
): CommitScope {
	return {
		path: asDocPath([]),
		get reading() {
			return deps.reading;
		},
		stamps: deps.stamps,
		caretMemory: deps.caretMemory,
		children: () => deps.doc.children,
		target: () => deps.doc,
		idAt: (i) => deps.blockIds[i],
		removeWhole: (i, gesture, { snapshot, op, history }) =>
			removeWholeBlock({ bytes: deps.bytes, reading: deps.reading, controller }, [i], gesture, {
				snapshot: { path: asDocPath([snapshot.index]), offset: snapshot.offset },
				op: { ...op, eventPath: asDocPath([i]) },
				history
			}),
		collapseEmptyReplaceToDelete: false,
		partedBelow: () => true,
		commit({
			snapshot,
			eventTarget,
			op,
			mutate,
			landing,
			reveal,
			discardIfNoop,
			history,
			trackCaret
		}): Promise<boolean> {
			return controller.commitStructural({
				snapshot: { path: asDocPath([snapshot.index]), offset: snapshot.offset },
				mutate: (_, docScope) =>
					mutate({
						body: docScope.body,
						sharing: deps.sharing,
						reading: deps.reading,
						describeEdit: docScope.describeEdit,
						own: docScope.own,
						writeLeaf: docScope.writeLeaf
					}),
				op: { ...op, eventPath: asDocPath([eventTarget]) },
				landing,
				reveal,
				discardIfNoop,
				history,
				trackCaret
			});
		},
		typeIn: (i, preEditOffset, history, work) =>
			controller.typingKeystroke(docPathFrom([i]), preEditOffset, deps.blockIds[i], history, work),
		typeLeaf: (i, write, caret, op) => controller.typeLeaf(docPathFrom([i]), write, caret, op),
		peersWaiting: () => deps.holds.waiting().length > 0,
		overWaiting: (i, write, op) =>
			writeOverWaiting(
				{ holds: deps.holds, bytes: deps.bytes, controller },
				{ ...write, path: docPathFrom([i]) },
				op
			),
		at: (i, subPath, offset) => ({ path: docPathFrom([i, ...subPath]), offset }),
		land: (pos) => deps.caretLanding.land(pos),
		beside: (i, dir) => landingBeside(deps, [i], dir),
		reportCommitError: (error, op, i) => emitCommitError(deps.events, { error, op, path: [i] })
	};
}

// ── Container adapter ────────────────────────────────────────────────────────

/** What a container's scope reads, from a mounted container or from a path. */
interface ContainerParts {
	/** Live: a commit replaces the node and can move it. */
	node(): NodeView;
	path(): number[];
	state: MultiScopeTarget['state'];
	reading(): Reading;
	stamps: DocumentStamps;
	caretMemory: Pick<CaretMemory, 'forget'>;
	containerEdit: ContainerEditActions;
}

export function createContainerScope(state: BlockListState, deps: NestedActionsDeps): CommitScope {
	return containerScope({
		node: () => deps.node,
		path: () => deps.path,
		state,
		reading: () => deps.reading,
		stamps: deps.stamps,
		caretMemory: deps.caretMemory,
		containerEdit: deps.parent.containerEdit
	});
}

/** The list at `parentPath` (the root's at `[]`), null where no container stands; build it after a
 *  gesture's earlier commit. */
export function createPathScope(root: EditorRoot, parentPath: DocPath): CommitScope | null {
	const { deps, controller } = root;
	if (parentPath.length === 0) return createTopLevelScope(deps, controller);
	const node = blockNodeAt(deps.doc, parentPath);
	if (!node?.children) return null;
	return containerScope({
		node: () => blockNodeAt(deps.doc, parentPath) ?? node,
		path: () => parentPath,
		state: containerScopeState({ resolveState: getStateForNode }, node),
		reading: () => deps.reading,
		stamps: deps.stamps,
		caretMemory: deps.caretMemory,
		containerEdit: createContainerEditActions(deps, controller)
	});
}

function containerScope(parts: ContainerParts): CommitScope {
	return {
		get path() {
			return docPathFrom(parts.path());
		},
		get reading() {
			return parts.reading();
		},
		stamps: parts.stamps,
		caretMemory: parts.caretMemory,
		// A collapse at this container's own index detaches it (`tree-operations/chain-rebuild.ts`),
		// so a post-commit read can find the container gone rather than merely empty.
		children: () => parts.node()?.children ?? [],
		target: () => ({
			children: parts.node()?.children ?? [],
			owner: parts.node(),
			lineEnding: parts.containerEdit.lineEnding()
		}),
		idAt: (i) => parts.state.innerBlockIds[i],
		removeWhole: (i, gesture, { snapshot, op, history }) =>
			parts.containerEdit.removeWhole(extendDocPath(parts.path(), i), gesture, {
				snapshot: { path: extendDocPath(parts.path(), snapshot.index), offset: snapshot.offset },
				op: { ...op, eventPath: extendDocPath(parts.path(), i) },
				history
			}),
		collapseEmptyReplaceToDelete: true,
		partedBelow: () => parts.containerEdit.partedBelow(parts.path()),
		commit({
			snapshot,
			eventTarget,
			op,
			mutate,
			landing,
			reveal,
			discardIfNoop,
			history,
			trackCaret
		}): Promise<boolean> {
			return parts.containerEdit.commitContainer({
				containerNode: parts.node(),
				path: parts.path(),
				state: parts.state,
				snapshot: { path: extendDocPath(parts.path(), snapshot.index), offset: snapshot.offset },
				mutate: (view) =>
					mutate({
						body: view.body,
						sharing: view.sharing,
						reading: parts.reading(),
						describeEdit: view.describeEdit,
						own: view.own,
						writeLeaf: view.writeLeaf
					}),
				op: { ...op, eventPath: extendDocPath(parts.path(), eventTarget) },
				landing,
				reveal,
				discardIfNoop,
				history,
				trackCaret
			});
		},
		typeIn: (i, preEditOffset, history, work) =>
			parts.containerEdit.typingKeystroke(
				extendDocPath(parts.path(), i),
				preEditOffset,
				parts.state.innerBlockIds[i],
				history,
				work
			),
		typeLeaf: (i, write, caret, op) =>
			parts.containerEdit.typeLeaf(extendDocPath(parts.path(), i), write, caret, op),
		peersWaiting: () => parts.containerEdit.peersWaiting(),
		overWaiting: (i, write, op) =>
			parts.containerEdit.overWaiting({ ...write, path: extendDocPath(parts.path(), i) }, op),
		at: (i, subPath, offset) => ({ path: docPathFrom([...parts.path(), i, ...subPath]), offset }),
		// Through the editor root rather than this list's refs: a write that changed this
		// container's kind replaced its component, and its refs with it.
		land: (pos) => parts.containerEdit.land(pos),
		beside: (i, dir) => parts.containerEdit.beside(extendDocPath(parts.path(), i), dir),
		reportCommitError: (error, op, i) =>
			parts.containerEdit.reportCommitError(error, op, extendDocPath(parts.path(), i))
	};
}
