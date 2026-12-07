/**
 * Paragraph fallback. Owns setext-heading and table detection too: both emerge from
 * paragraph continuation (next-line lookahead), not from their own top-level matchers.
 */

import { OPTIONAL_LINE_ENDING, type ParsedLine } from '../lines';
import { joinRaw, isBlankLine } from '../parser';
import type { BlockOpenerResult, GrammarView } from '../../schema/block-openers';
import { delimiterRowUnder, parseTable } from './table';
import { matchThematicBreak } from './thematic-break';

export function parseParagraph(
	lines: ParsedLine[],
	startIndex: number,
	endIndex: number,
	leadingTrivia: string,
	grammar: GrammarView
): BlockOpenerResult {
	const first = delimiterRowUnder(lines, startIndex, endIndex, grammar);
	if (first?.opens)
		return parseTable(lines, startIndex, endIndex, leadingTrivia, first.row, grammar);
	// GitHub stops trying a paragraph for a table once a delimiter row in it made none.
	let triesTable = !first;

	let i = startIndex + 1;

	while (
		i < endIndex &&
		!isBlankLine(lines[i].text) &&
		!grammar.interruptsParagraph(lines[i].text)
	) {
		const setext = matchSetextUnderline(lines[i].text);
		// With setext headings off, `---` is the thematic break GFM reads once setext is out.
		if (setext && !grammar.setextHeading) {
			if (matchThematicBreak(lines[i].text)) break;
		} else if (setext) {
			const raw = joinRaw(lines, startIndex, i + 1);
			return {
				node: { kind: 'setextHeading', leadingTrivia, raw, metadata: { level: setext.level } },
				consumed: i + 1 - startIndex
			};
		}
		// GFM lets a table interrupt a paragraph: its header line ends the text above.
		if (triesTable) {
			const under = delimiterRowUnder(lines, i, endIndex, grammar);
			if (under?.opens) break;
			triesTable = !under;
		}
		i++;
	}

	const raw = joinRaw(lines, startIndex, i);
	return {
		node: { kind: 'paragraph', leadingTrivia, raw },
		consumed: i - startIndex
	};
}

const SETEXT_1 = new RegExp(`^ {0,3}=+[ \\t]*${OPTIONAL_LINE_ENDING}$`);
const SETEXT_2 = new RegExp(`^ {0,3}-+[ \\t]*${OPTIONAL_LINE_ENDING}$`);

export function matchSetextUnderline(text: string): { level: 1 | 2 } | null {
	if (SETEXT_1.test(text)) return { level: 1 };
	if (SETEXT_2.test(text)) return { level: 2 };
	return null;
}
