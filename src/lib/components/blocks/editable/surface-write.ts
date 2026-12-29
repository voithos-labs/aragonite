/**
 * The one write a block's editable element makes to its own text: the text block, a table cell,
 * the code block and an editable leaf. The caller hands over the new displayed text and where the
 * caret goes; the write picks the undo caret, adds the block's line ending and puts the caret back.
 * A repair or a command from a block whose node is not the tree's at its path writes nothing.
 */

import type { BlockEditActions, ContentWrite, UndoGrouping } from '../../../action-contracts';
import type { NodeView } from '../../../core/node-views';
import type { WriteMode } from '../../../schema/block-kind-descriptor';
import { deleteSpanInLeaf, replaceDrawnRange } from '../../../tree-operations/leaf-range';
import type { LeafRangeEdit } from '../../../schema/leaf-range-edit';
import type { StoredAs } from '../../../schema/stored-as';
import type { KindCue } from '../../kind-cue.svelte';
import type { BlockAutoPairs } from '../text/auto-pair-record';
import type { HeldInsertion, TextEdit } from '../../../caret/next-insertion';
import { shownKind } from '../../../core/parsers/heading';
import { ownTrailingLineEnding, trimTrailingLineEnding } from '../../../core/lines';
import { writtenSpan } from '../../../core/written-span';
import { mayHoldReference, spellReferenceLabels } from '../../../core/inline/link-source-bytes';
import type { Reading } from '../../../schema/reading';
import type { DocumentGetter } from '../../../editor-keys';
import { typedTitleGap } from '../../../schema/reserved-chrome';
import { blockNodeAt } from '../../../tree-operations/node-primitives';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { refusedWrite } from '../../../editor-actions/stored-caret';
import { checkStaleCommand } from '../../../invariants/stale-block-write';

/** `typed` is a keystroke's own edit, which can name a new block kind and complete its line;
 *  `command` is a chord, a menu row, a clipboard edit or a shown source's commit, and `repair`
 *  the editor's own fix-up with no key behind it, neither of which does either. */
export type WriteIntent = 'typed' | 'command' | 'repair';

export interface TextWrite {
	/** The block's displayed text after the edit, without its trailing line ending. */
	text: string;
	/** Where the caret goes, counted in `text`. */
	caretAfter: number;
	intent: WriteIntent;
	/** `entry` for a command that is its own undo step; `join-typing` for typing, and for the
	 *  removal a key typed over a selection makes, which the key then joins. */
	history: UndoGrouping;
	mode: WriteMode;
	/** The gesture, for the interaction trace. */
	source: string;
	/** Undo's caret while the caret is outside the block's text (a selected widget, the code
	 *  block's language field); every other write takes the one recorded as the input began. */
	sessionAnchor?: number;
	/** Leave the caret alone: a widget's own key keeps the widget selected, and a key that leaves
	 *  the block puts the caret in the next one. */
	leavesCaret?: true;
	/** The write already put its bytes on the side of a hidden edge the caret means (the auto-pair),
	 *  so an insertion in it is not moved again. */
	inPlace?: true;
	/** The stretch of the block's text a delete at a caret removed as a selection would (a line
	 *  delete), handed on as the selection the write replaced. */
	removes?: { start: number; end: number };
	/** What the caret memory kept for the block, taken by a route before it forgot or reset the
	 *  caret's side (a composition, the input read back); spent here instead of a new hold. */
	held?: HeldInsertion;
}

export interface SurfaceWriteDeps {
	getNode(): NodeView;
	getIndex(): number;
	getPath(): number[];
	/** The document, where the write finds the container the block stands in. */
	getDoc: DocumentGetter;
	blockEdit: BlockEditActions;
	kindCue: KindCue;
	getPreEditOffset(): number;
	/** Puts the caret at `at` once the write's render lands, while the block still has focus. */
	requestCaret(at: number, opts: { source: string }): void;
	/** A prose block's view of the pair the auto-pair wrote, which every write keeps in step. */
	ownPairs?: BlockAutoPairs;
	/** Takes what the caret memory keeps for this block's next insertion (pending marks, a pending
	 *  break), with what the block does to an insertion. */
	holdInsertion(): HeldInsertion;
	/** True while a widget's source is shown, where a typed write completes no line. */
	showsSource?: () => boolean;
	reading: Reading;
}

/** Whether the tree still holds `block`'s node at its path; a block a write tore down writes nothing. */
export function standsInTree(
	block: Pick<SurfaceWriteDeps, 'getNode' | 'getPath' | 'getDoc'>
): boolean {
	return blockNodeAt(block.getDoc(), block.getPath()) === block.getNode();
}

export function createSurfaceWrite(deps: SurfaceWriteDeps): (write: TextWrite) => ContentWrite {
	return function writeText(write) {
		const node = deps.getNode();
		const index = deps.getIndex();
		const typed = write.intent === 'typed';
		// A block torn down by an earlier write still blurs, with the node and index of its old place;
		// a key reaches only a live block, so a keystroke reads nothing of the tree here.
		if (!typed && !standsInTree(deps)) {
			assertInvariant('stale-block-write', () => checkStaleCommand(write, deps.getPath()));
			return refusedWrite();
		}
		const before = shownKind(node);
		// Held through every write: a typed one spends it, a write that changes nothing leaves it
		// waiting, and any other write ends it.
		const held = write.held ?? deps.holdInsertion();
		const display = trimTrailingLineEnding(node.raw);
		const changed = write.text !== display;
		// The caret the input began at: undo puts it back, and the browser can have put the text
		// across a hidden run from it.
		const began = write.sessionAnchor ?? deps.getPreEditOffset();
		const own = typed && changed ? startingTitle(write, display, index) : write;
		const spend = (text: string): TextEdit =>
			own.inPlace ? held.spendInPlace(text, own) : held.spend(text, own, began);
		const spent = typed && changed ? spend(display) : write;
		const edit = changed ? keepingReferenceLabels(node, display, spent, deps.reading) : spent;
		// The block's own ending only: a last line saved without one stays that way.
		const bytes = withOwnEnding(node, edit.text);
		// A typed line an on-type completer takes is written as its completion, never as the line.
		const completion =
			typed && !deps.showsSource?.()
				? deps.blockEdit.completeLineOnType(index, bytes, edit.caretAfter, began)
				: null;
		const written = completion?.admitted
			? completion
			: deps.blockEdit.updateBlockContent(
					index,
					bytes,
					write.mode,
					write.history,
					began,
					edit.caretAfter,
					write.removes
				);
		held.finish(changed);
		if (!written.admitted) return written;
		// Ends the auto-pair's record when the pair it wrote isn't standing in the new bytes.
		deps.ownPairs?.consult(edit.text, edit.caretAfter);
		// A write that lands its own caret can leave this block's bytes as they were (a marker took
		// the typed space), and only a requested caret repaints over what the browser typed.
		if ((written.keepsCaret || (typed && !completion?.admitted)) && !write.leavesCaret) {
			deps.requestCaret(written.caret, { source: write.source });
		}
		if (typed) void deps.kindCue.afterTypedWrite(written, deps.getPath(), before);
		return written;
	};

	/** `write` with the space in front of text typed at a title row's `:::name` end that would
	 *  lengthen the name, so the text starts the title (`schema/reserved-chrome.ts`). */
	function startingTitle(write: TextWrite, display: string, index: number): TextWrite {
		const owner = () => blockNodeAt(deps.getDoc(), deps.getPath().slice(0, -1)) ?? undefined;
		const gap = typedTitleGap(deps.getNode(), index, write.text, owner, deps.reading.grammar);
		if (!gap) return write;
		const text = display + gap + write.text.slice(display.length);
		return { ...write, text, caretAfter: write.caretAfter + gap.length };
	}
}

/** `edit` with the label of each reference whose text it changed spelled out, since a caret's
 *  keystroke reaches the text without a range edit (`spellReferenceLabels`). */
export function keepingReferenceLabels<E extends TextEdit>(
	node: NodeView,
	display: string,
	edit: E,
	reading: Reading
): E {
	if (!reading.hidesDelimitersAtCaret() || !mayHoldReference(display, reading)) return edit;
	const span = writtenSpan(display, edit.text);
	const written = edit.text.slice(span.start, span.end);
	// Brackets written with the text are a rewrite of the link itself, which spells its own label.
	if (/[[\]]/.test(written)) return edit;
	const range = { start: span.start, end: span.removedEnd };
	const spelled = spellReferenceLabels(node, range, reading);
	if (!spelled) return edit;
	const bytes = trimTrailingLineEnding(spelled.raw);
	const grew = edit.text.length - display.length;
	const text =
		bytes.slice(0, spelled.map(range.start)) + written + bytes.slice(spelled.map(range.end));
	const past = edit.caretAfter > span.end;
	return {
		...edit,
		text,
		caretAfter: past ? spelled.map(edit.caretAfter - grew) + grew : edit.caretAfter
	};
}

/** `text` as the block's bytes: the rule `writeText` follows, for a write to the block's own
 *  text that does not go through it yet (a command, a clipboard edit, a shown source). */
export function withOwnEnding(node: NodeView, text: string): string {
	return text + ownTrailingLineEnding(node.raw);
}

/** A range edit of `node` as the text a surface write takes: its bytes, less the ending the write
 *  adds back, which is `node`'s own, so a last line saved without one keeps a break the edit ends on. */
export function rangeWrite(
	node: NodeView,
	edit: Pick<LeafRangeEdit, 'raw' | 'caret'>
): Pick<TextWrite, 'text' | 'caretAfter'> {
	const ending = ownTrailingLineEnding(node.raw);
	const text = ending && edit.raw.endsWith(ending) ? edit.raw.slice(0, -ending.length) : edit.raw;
	return { text, caretAfter: edit.caret };
}

/** A selection the user drew in `node`, typed over or deleted, as the text a surface write takes. */
export function drawnRangeWrite(
	node: NodeView,
	range: { start: number; end: number },
	typed: string,
	store: StoredAs
): Pick<TextWrite, 'text' | 'caretAfter'> {
	return rangeWrite(node, replaceDrawnRange(node, range, typed, store));
}

/** What a word or line delete at a caret takes, as the text a surface write takes. */
export function deleteSpanWrite(
	node: NodeView,
	range: { start: number; end: number },
	store: StoredAs
): Pick<TextWrite, 'text' | 'caretAfter'> {
	return rangeWrite(node, deleteSpanInLeaf(node, range, store));
}

/** The block's removal of a selection for a cut or a break key over it, written once a shown
 *  source is, since until then the selected text lives in the DOM only. */
export function selectionRemover(deps: {
	getNode(): NodeView;
	storedAs: () => StoredAs;
	afterSourceCommit(run: () => void): void;
	showsSource(): boolean;
	writeText(write: TextWrite): ContentWrite;
}): (range: { start: number; end: number }) => Promise<ContentWrite> {
	return (range) =>
		new Promise((written) =>
			deps.afterSourceCommit(() => {
				assertInvariant('reveal-transition', () =>
					deps.showsSource()
						? {
								code: 'command-during-reveal',
								message: 'a selection was removed with a source shown'
							}
						: null
				);
				written(deps.writeText(selectionRemoval(deps.getNode(), range, deps.storedAs())));
			})
		);
}

/** A selection removed as a command, a write the key or command after it then joins in undo. */
function selectionRemoval(
	node: NodeView,
	range: { start: number; end: number },
	store: StoredAs
): TextWrite {
	return {
		...drawnRangeWrite(node, range, '', store),
		intent: 'command',
		history: 'join-typing',
		mode: 'authored',
		source: 'selection-removal'
	};
}
