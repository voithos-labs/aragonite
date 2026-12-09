import type { CstNode, TableAlignment } from '../nodes';
import { indentColumns, type ParsedLine } from '../lines';
import { joinRaw, isBlankLine } from '../parser';
import {
	lineStartsOuterBlock,
	type BlockOpenerResult,
	type GrammarView,
	type OpenContext
} from '../../schema/block-openers';
import { matchTableDelimiterRow, splitRowCells } from './table-line';

// ── Header row ─────────────────────────────────────────────────────────────

/** The cells a line offers as a header row, or null: the one definition, so the continuation scan
 *  and the Enter completer cannot disagree. Arity against the delimiter is the caller's check. */
export function tableHeaderCells(text: string): string[] | null {
	if (!text.includes('|')) return null;
	return splitRowCells(text);
}

/** The delimiter that makes the two lines open a table, or null: GFM §4.10 needs a delimiter line
 *  with the header's cell count. */
export function matchTableOpening(
	headerText: string,
	delimiterText: string
): ReturnType<typeof matchTableDelimiterRow> {
	const delimiter = matchTableDelimiterRow(delimiterText);
	const header = tableHeaderCells(headerText);
	return delimiter && header && header.length === delimiter.columnCount ? delimiter : null;
}

/** The delimiter row under `lines[index]`, or null: it `opens` a table when that line, opening no
 *  block of its own, has its cell count, and no other block claims the row. */
export function delimiterRowUnder(
	lines: ParsedLine[],
	index: number,
	end: number,
	grammar: GrammarView
): { row: NonNullable<ReturnType<typeof matchTableDelimiterRow>>; opens: boolean } | null {
	if (index + 1 >= end) return null;
	const below = lines[index + 1].text;
	const row = indentColumns(below) < 4 ? matchTableDelimiterRow(below) : null;
	if (!row) return null;
	const opens =
		tableHeaderCells(lines[index].text)?.length === row.columnCount &&
		!grammar.interruptsParagraph(below) &&
		// Read alone, the header must open the table too, or its block reads back as something else.
		!opensOwnBlock(lines, index, end, grammar);
	return { row, opens };
}

function opensOwnBlock(lines: ParsedLine[], index: number, end: number, grammar: GrammarView) {
	const probe: OpenContext = {
		lines,
		index,
		end,
		line: lines[index],
		leadingTrivia: '',
		isDocumentParse: false,
		depth: 0,
		grammar
	};
	return grammar.orderedOpeners().some((opener) => opener.tryOpen(probe) !== null);
}

// ── Block parser ───────────────────────────────────────────────────────────

/** Whether a table takes `lines[index]` as one more row, pipe or none: GFM ends a table only at a
 *  blank line or a block start (spec example 201), judged in the editor's grammar. */
export function tableTakesLine(
	lines: ParsedLine[],
	index: number,
	end: number,
	grammar: GrammarView
): boolean {
	const line = lines[index];
	return (
		!isBlankLine(line.text) &&
		!lineStartsOuterBlock(line, { paragraphOpen: false, grammar, window: { lines, index, end } })
	);
}

export function parseTable(
	lines: ParsedLine[],
	startIndex: number,
	endIndex: number,
	leadingTrivia: string,
	delimiter: { columnCount: number; alignments: TableAlignment[] },
	grammar: GrammarView
): BlockOpenerResult {
	let i = startIndex + 2;
	while (i < endIndex && tableTakesLine(lines, i, endIndex, grammar)) i++;

	const rows: CstNode[] = [];
	// Where each row's line sits in the table's bytes, the delimiter line between the first two.
	const base = lines[startIndex].start;
	const spans = new Uint32Array((i - startIndex - 1) * 2);
	rows.push(buildRow(lines[startIndex], delimiter.columnCount, true));
	spans[1] = lines[startIndex].end - base;
	for (let r = startIndex + 2; r < i; r++) {
		spans[rows.length * 2] = lines[r].start - base;
		spans[rows.length * 2 + 1] = lines[r].end - base;
		rows.push(buildRow(lines[r], delimiter.columnCount, false));
	}

	const raw = joinRaw(lines, startIndex, i);
	return {
		node: {
			kind: 'table',
			leadingTrivia,
			raw,
			metadata: { columnCount: delimiter.columnCount, alignments: delimiter.alignments },
			childSpans: spans,
			children: rows
		},
		consumed: i - startIndex
	};
}

// GFM pads short body rows and renders a long one's first cells, keeping the rest as surplus bytes;
// a header mismatch rejects the whole table at recognition (paragraph.ts).
function buildRow(line: ParsedLine, columnCount: number, isHeader: boolean): CstNode {
	const cellTexts = splitRowCells(line.text);
	while (cellTexts.length < columnCount) cellTexts.push('');
	const surplusCells = cellTexts.splice(columnCount);
	const cells: CstNode[] = cellTexts.map((text) => ({
		kind: 'tableCell',
		leadingTrivia: '',
		raw: text
	}));
	return {
		kind: 'tableRow',
		leadingTrivia: '',
		raw: line.raw,
		metadata: surplusCells.length > 0 ? { isHeader, surplusCells } : { isHeader },
		children: cells
	};
}
