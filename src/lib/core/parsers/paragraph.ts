/**
 * Paragraph fallback. Owns setext-heading and table detection too: both emerge from
 * paragraph continuation (next-line lookahead), not from their own top-level matchers.
 */

import { OPTIONAL_LINE_ENDING, type ParsedLine } from '../lines';
import { joinRaw, isBlankLine } from '../parser';
import type { BlockOpenerResult, GrammarView } from '../../schema/block-openers';
import { tableOpensAt, parseTable } from './table';
import { matchThematicBreak } from './thematic-break';

export function parseParagraph(
	lines: ParsedLine[],
	startIndex: number,
	endIndex: number,
	leadingTrivia: string,
	grammar: GrammarView
): BlockOpenerResult {
	const delimiter = tableOpensAt(lines, startIndex, endIndex, grammar);
	if (delimiter) return parseTable(lines, startIndex, endIndex, leadingTrivia, delimiter, grammar);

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
		if (tableOpensAt(lines, i, endIndex, grammar)) break;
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
