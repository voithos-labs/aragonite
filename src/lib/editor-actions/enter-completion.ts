/**
 * Enter completion: a lone typed line a registered completer recognises becomes the structure
 * it opens instead of splitting. `withEnterCompletion` is the one place a plan is applied: on
 * Enter, and in place of a keystroke's write for the completers that answer as you type. That
 * comes before the content write's own closer for an opener (`content-write.ts`), since a
 * completer also puts the caret in the body.
 */

import {
	displayLength,
	displayLines,
	isBlankText,
	splitLines,
	trailingLineEnding,
	type LineEnding
} from '../core/lines';
import type { BlockEditActions } from '../action-contracts';
import type { CommandRun } from '../schema/block-commands';
import type { CstNode } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { getBlockKindDescriptor } from '../schema/block-kind-descriptor';
import { readAsOpened } from '../schema/opened-reading';
import {
	unfinishedReadings,
	waitingAboveClosedBy,
	type GrammarView
} from '../schema/block-openers';
import { followsTaskMarker } from '../tree-operations/list/task-paragraph';
import { refusedWrite, withStoredCaret } from './stored-caret';
import {
	completeLineOnType,
	completeTypedLine,
	type CompletionResult
} from '../schema/block-completions';

export interface EnterCompletion {
	replacement: CstNode[];
	replacementIndex: number;
	caret: { path: number[]; offset: number };
}

/** Adds the completer check to a composed `splitBlock`, and the on-type completion, above the
 *  container overrides so a container replacing `splitBlock` keeps the completion for its subtree. */
export function withEnterCompletion(
	blockEdit: Omit<BlockEditActions, 'completeLineOnType'>,
	childAt: (index: number) => NodeView | undefined,
	grammar: GrammarView,
	getLineEnding: () => LineEnding,
	peersWaiting: () => boolean,
	getOwner?: () => NodeView | undefined
): BlockEditActions {
	/** `snapshotOffset` is where undo puts the caret back: the line's end on Enter, where the
	 *  keystroke began on type. */
	const complete = (index: number, completion: EnterCompletion, snapshotOffset: number) =>
		blockEdit.replaceBlock(
			index,
			completion.replacement,
			{ replacementIndex: completion.replacementIndex, ...completion.caret },
			{ snapshotOffset }
		);
	return {
		...blockEdit,
		async splitBlock(index: number, offset: number, run?: CommandRun): Promise<boolean> {
			// A line a selection's removal left isn't one the user finished: the break only breaks.
			const completion = run?.afterRemoval
				? null
				: planEnterCompletion(childAt(index), offset, grammar, getLineEnding());
			if (!completion) return blockEdit.splitBlock(index, offset, run);
			return complete(index, completion, offset);
		},
		completeLineOnType(index, text, caret, preEditOffset) {
			// Written as its text, past the waiting changes, by `updateBlockContent`.
			if (peersWaiting()) return refusedWrite();
			const node = childAt(index);
			const typed = node && { ...node, raw: text };
			const completion = planTypedCompletion(typed, caret, grammar, getLineEnding());
			if (!completion) return refusedWrite();
			const opensDivider = completion.replacement[0].kind === 'thematicBreak';
			if (opensDivider && followsTaskMarker(getOwner?.(), index)) return refusedWrite();
			// A line that closes an opener waiting above finishes that block and opens none.
			const lines = displayLines(text).map((line) => line.text);
			const above = (i: number) => childAt(i)!;
			if (waitingAboveClosedBy(lines, above, index, unfinishedReadings(grammar)) >= 0) {
				return refusedWrite();
			}
			return withStoredCaret(complete(index, completion, preEditOffset), caret, undefined, false);
		}
	};
}

/** The completion Enter at `offset` produces, or null when the block or the caret rules it out. */
export function planEnterCompletion(
	node: NodeView | undefined,
	offset: number,
	grammar: GrammarView,
	lineEnding: LineEnding
): EnterCompletion | null {
	return planCompletion(node, offset, grammar, lineEnding, (line) =>
		completeTypedLine(line, grammar)
	);
}

/** The completion a keystroke produces, asking only the completers that answer on type. */
export function planTypedCompletion(
	node: NodeView | undefined,
	offset: number,
	grammar: GrammarView,
	lineEnding: LineEnding
): EnterCompletion | null {
	return planCompletion(node, offset, grammar, lineEnding, (line) =>
		completeLineOnType(line, grammar)
	);
}

/** `ending` is the document's, for a typed line that has none of its own. */
function planCompletion(
	node: NodeView | undefined,
	offset: number,
	grammar: GrammarView,
	ending: LineEnding,
	consult: (line: string) => CompletionResult | null
): EnterCompletion | null {
	if (!node) return null;
	const line = wholeTypedLine(node);
	if (line === null || offset !== displayLength(node.raw)) return null;
	const claim = consult(line);
	if (!claim) return null;

	// Through the parser in the editor's grammar rather than a hand-built node, so the new blocks
	// are exactly what a reload of those bytes produces.
	const lineEnding = trailingLineEnding(node.raw, ending);
	const raw = claim.lines.map((text) => text + lineEnding).join('');
	const replacement = readAsOpened(raw, { grammar, scope: 'fragment' }).children;
	// A completion of only blank lines would replace the typed line with a delete; the check is per
	// node because blank lines parse back as empty paragraphs.
	if (replacement.every((node) => isBlankText(node.raw))) return null;
	const replacementIndex = claim.caret.block ?? 0;
	const caret = resolveCaret(replacement[replacementIndex], claim.caret);
	return { replacement, replacementIndex, caret };
}

/** The completer's line and column as a byte offset inside the node its path addresses. Resolved
 *  here because the line ending the count depends on is chosen here, not by the completer. */
function resolveCaret(minted: CstNode, caret: CompletionResult['caret']) {
	let target: CstNode | undefined = minted;
	for (const index of caret.path) target = target?.children?.[index];
	const lines = target ? splitLines(target.raw) : [];
	return { path: caret.path, offset: (lines[caret.line]?.start ?? 0) + caret.column };
}

/** The one line this block's raw is, or null when it is not a single line of prose whose every
 *  byte is content: a completer must never read a kind's own markers as typed text. */
function wholeTypedLine(node: NodeView): string | null {
	const descriptor = getBlockKindDescriptor(node.kind);
	if (descriptor.mergeRole !== 'prose') return null;
	const lines = splitLines(node.raw);
	if (lines.length !== 1) return null;
	const content = descriptor.getContentRange?.(node);
	if (content && (content.start !== 0 || content.end !== displayLength(node.raw))) return null;
	return lines[0].text;
}
