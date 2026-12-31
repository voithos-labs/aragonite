/**
 * What copying a rectangle of table cells writes: a GFM sub-table for plain text and an HTML
 * table for spreadsheets. The cell's copy and the editor root's copy both write it.
 */

import type { DocumentView } from '../core/node-views';
import { wrapCopy } from '../schema/inline-construct-policy';
import type { Reading } from '../schema/reading';
import { isBlockNode, nodeAt } from '../tree-operations/node-primitives';
import { copyRectangleAsSubTable } from '../tree-operations/sub-table-copy';
import { gridToHtmlTable, rectangleGrid } from '../tree-operations/table-grid-clipboard';
import type { GridCoverage } from './range-coverage';

export interface GridClipboard {
	text: string;
	html: string;
}

/** Null for a single cell, whose copy is its own text. */
export function gridClipboard(
	doc: DocumentView,
	grid: GridCoverage,
	reading: Reading
): GridClipboard | null {
	const { top, left, rows, cols } = grid.rect;
	if (rows * cols === 1) return null;
	const table = nodeAt(doc, grid.path);
	if (!table || !isBlockNode(table)) return null;
	const from = { rowIdx: top, colIdx: left };
	const to = { rowIdx: top + rows - 1, colIdx: left + cols - 1 };
	const text = copyRectangleAsSubTable(table, from, to);
	const cells = rectangleGrid(table, from, to);
	const copy = reading.mode() === 'source' ? undefined : wrapCopy();
	if (!copy) return { text, html: gridToHtmlTable(cells) };
	// A cell is a line of text, which read as a document of its own could be another block.
	const words = (cell: string) => copy.words(cell, reading);
	return {
		text: copy.block(text, reading).text,
		html: gridToHtmlTable(cells.map((row) => row.map(words)))
	};
}
