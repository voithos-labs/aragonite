/**
 * Enter completion: a lone typed line that means a block once complete (a header row, a lone
 * `$$`) becomes the canonical lines of that block. The block types an editor's plugins contribute
 * answer first, then the built-in ones: the table's on Enter, the divider's as it is typed.
 */

import type { GrammarView } from './block-openers';
import { tryCompleteTableRow } from '../core/parsers/table-completion';
import { tryCompleteThematicBreak } from '../core/parsers/thematic-break-completion';

/**
 * The replacement, as lines with no line endings: the Enter handler attaches the block's own, else
 * the document's. `caret.block` is which of the new blocks holds the caret, the first when left out;
 * `caret.path` is the child indices inside that block, empty for the block itself,
 * and `line`/`column` are a position inside that node. Line-relative rather than a byte offset
 * because the Enter handler picks the line ending afterwards, so only it can count bytes.
 */
export interface CompletionResult {
	lines: string[];
	caret: { block?: number; path: number[]; line: number; column: number };
}

export interface BlockCompleter {
	/** Attempt to complete `line`; null declines, and so does a result whose lines render nothing. */
	tryComplete(line: string): CompletionResult | null;
	/**
	 * Also tried as the line is typed, for a line that means one thing once complete (a lone `$$`).
	 * Off by default, since a table's header row may be a longer row the user is still typing.
	 */
	onType?: boolean;
	/** Tried when Enter is pressed on the line; on by default. */
	onEnter?: boolean;
}

/** The first completion for `line` when Enter is pressed, or null where none takes it. */
export function completeTypedLine(line: string, grammar: GrammarView): CompletionResult | null {
	for (const completer of grammar.completers?.() ?? []) {
		if (completer.onEnter === false) continue;
		const claim = completer.tryComplete(line);
		if (claim) return claim;
	}
	return tryCompleteTableRow(line);
}

/** The first completion for `line` among the completers that answer as the line is typed. */
export function completeLineOnType(line: string, grammar: GrammarView): CompletionResult | null {
	for (const completer of grammar.completers?.() ?? []) {
		if (!completer.onType) continue;
		const claim = completer.tryComplete(line);
		if (claim) return claim;
	}
	return tryCompleteThematicBreak(line);
}
