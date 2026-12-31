/**
 * The pastes a table cell answers itself, ahead of the range-edit core: a grid (spreadsheet tabs or
 * a GFM table) fills cells, and a clipboard of blocks slices the table at the cell's row and lands
 * between the halves. Any other paste is text on the cell's one line, which the core writes.
 */

import { CURSOR_END } from '../../../block-component';
import type { CstNode } from '../../../core/nodes';
import { blockNodeAt } from '../../../tree-operations/node-primitives';
import { sliceTableAtRow } from '../../../tree-operations/paste/table-slice';
import { focusIndexBeforeResidue } from '../../../editor-actions/focus-target';
import { landClipboardBlocks, landedAfter } from '../../../tree-operations/paste/paste-replacement';
import { documentLineEnding, trimWhitespace, withLineEnding } from '../../../core/lines';
import type { ClipPasteInput, PasteSurface } from '../../../tree-operations/paste-surfaces';
import { isBlankParagraph, readBlocks } from '../../../core/parser';
import { wrapCopy } from '../../../schema/inline-construct-policy';
import type { Reading } from '../../../schema/reading';
import { pasteTableGrid } from '../../../editor-actions/table-context';
import { normalizeClipboardForBody } from '../../../tree-operations/paste/body-write';
import { escapeMarkdownLiteral } from '../../../tree-operations/paste/markdown-literal';
import { rewrittenClip } from '../../../selection/cross-block/range-paste';
import { parseClipboardGrid, tileGridTo } from '../../../tree-operations/table-grid-clipboard';

// ── Public API ─────────────────────────────────────────────────────────────

export const tableCellPasteSurface: PasteSurface = {
	kind: 'tableCell',
	onClipPaste: async (input) => (await pasteGridInto(input)) || pasteBlocksAround(input),
	pastedText: (text, reading) => trimWhitespace(cellWords(text, reading))
};

// ── A grid, then blocks ────────────────────────────────────────────────────

/** A grid fills cells from the held rectangle's top-left, tiled to it, or from the cell, growing
 *  the table. Plain text is escaped first, as the cell's own text would be. */
async function pasteGridInto(input: ClipPasteInput): Promise<boolean> {
	const { targetPath, clip, cells } = input;
	const text = clip.plain ? escapeMarkdownLiteral(clip.text) : clip.text;
	const grid = parseClipboardGrid(cellWords(text, input.reading));
	const tablePath = targetPath.slice(0, -2);
	const table = blockNodeAt(input.doc, tablePath);
	const rowsState = table && input.controller.resolveState(table);
	if (!grid || !table || !rowsState) return false;
	const [rowIdx, colIdx] = targetPath.slice(-2);
	const origin = cells ? { rowIdx: cells.top, colIdx: cells.left } : { rowIdx, colIdx };
	const fitted = cells ? tileGridTo(grid, cells.rows, cells.cols) : grid;
	await pasteTableGrid({ node: table, myPath: tablePath, rowsState, ...input }, origin, fitted);
	return true;
}

/** The slice is picked on the clipboard as it came: anything but one paragraph is blocks, which
 *  take the paste's rewrites. */
async function pasteBlocksAround(input: ClipPasteInput): Promise<boolean> {
	const { doc, targetPath, clip, reading } = input;
	const ending = documentLineEnding(doc);
	const read = (text: string) =>
		contentBlocks(
			readBlocks(withLineEnding(normalizeClipboardForBody(doc, targetPath, text), ending), {
				grammar: reading.grammar,
				scope: 'fragment'
			}).children
		);
	const raw = clip.plain ? escapeMarkdownLiteral(clip.text) : clip.text;
	if (isText(read(raw))) return false;
	const { grammar } = reading;
	const clipboard = () => readBlocks(raw, { grammar, scope: 'fragment' });
	const text = rewrittenClip(reading, input.activePlugins, { ...clip, text: raw }, clipboard);
	const blocks = text === raw ? read(raw) : read(text);
	// Blocks the rewrites left nothing of land nothing: never their own lines as the cell's text.
	if (blocks.length === 0) return true;
	return (await sliceTableForBlocks(input, blocks)) !== null;
}

/** The clipboard's blocks less a blank block at either edge, the copy's packaging, which a cell
 *  skips over. */
function contentBlocks(blocks: readonly CstNode[]): readonly CstNode[] {
	let start = 0;
	let end = blocks.length;
	while (start < end && isBlankParagraph(blocks[start])) start++;
	while (end > start && isBlankParagraph(blocks[end - 1])) end--;
	return blocks.slice(start, end);
}

/** `text` as a cell takes it: a wrap that hands other apps its content comes in as that. */
const cellWords = (text: string, reading: Reading) => wrapCopy()?.words(text, reading) ?? text;

/** One paragraph, or nothing but packaging, is text for the cell's one line. */
const isText = (blocks: readonly CstNode[]): boolean =>
	blocks.length === 0 || (blocks.length === 1 && blocks[0].kind === 'paragraph');

// ── Internal ───────────────────────────────────────────────────────────────

// The cell's blockEdit is the row-level nested bundle (its `replaceBlock` targets the
// row's cells), so the splice goes through the paste coordinator at the table's parent.
async function sliceTableForBlocks(
	input: ClipPasteInput,
	blocks: readonly CstNode[]
): Promise<number | null> {
	const tablePath = input.targetPath.slice(0, -2);
	const rowIdx = input.targetPath[input.targetPath.length - 2];
	const table = blockNodeAt(input.doc, tablePath);
	// Malformed path: drop the paste.
	if (!table || table.kind !== 'table') return null;

	const { firstHalf, secondHalf } = sliceTableAtRow(table, rowIdx, 'first');
	const lineEnding = documentLineEnding(input.doc);
	const replacement: CstNode[] = [];
	if (firstHalf) replacement.push(firstHalf);
	const landed = landClipboardBlocks(firstHalf ?? undefined, blocks, lineEnding);
	// Appended, never spread: a paste can outnumber an argument list (G4.60).
	for (const block of landed) replacement.push(block);
	const last = replacement[replacement.length - 1];
	// The rows below the cell stay a table: with no blank line, the last block would read them.
	if (secondHalf) replacement.push(last ? landedAfter(last, secondHalf, lineEnding) : secondHalf);

	return input.controller.replaceBlock(
		tablePath,
		replacement,
		// The last pasted block, before the second half of the table.
		{
			replacementIndex: focusIndexBeforeResidue(replacement.length, secondHalf !== null),
			offset: CURSOR_END
		},
		// The commit targets the whole table, where no in-cell offset applies; the live read
		// records the cell's caret.
		{ pasted: landed.length, snapshotOffset: 0 }
	);
}
