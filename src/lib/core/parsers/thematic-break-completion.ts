import type { CompletionResult } from '../../schema/block-completions';
import { matchThematicBreak } from './thematic-break';

export function tryCompleteThematicBreak(line: string): CompletionResult | null {
	if (!matchThematicBreak(line)) return null;
	return { lines: [line, '', ''], caret: { block: 1, path: [], line: 0, column: 0 } };
}
