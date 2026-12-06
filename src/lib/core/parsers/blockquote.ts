/** The blockquote's line shape and opener; the marked-container reader parses it, lazy
 *  continuation lines included. */

import type { MarkedLines } from '../strip-lines';
import type { BlockOpener } from '../../schema/block-openers';
import { stripOpener } from './strip-container';

export function matchBlockquote(text: string): boolean {
	return /^ {0,3}>/.test(text);
}

const QUOTE_PREFIX = /^ {0,3}>[ \t]?/;

/** The quote's lines: `>` after up to three spaces, then one optional space or tab. */
export const QUOTE_LINES: MarkedLines = {
	shape: 'marked',
	first: '> ',
	rest: '> ',
	reads: QUOTE_PREFIX,
	lazy: true
};

/** The quote's opener: its lines read as any marked container's are. */
export function quoteOpener(priority: number): BlockOpener {
	// Made at the first read: this module sits on the parser's import cycle.
	let reader: BlockOpener | undefined;
	return {
		priority,
		interruptsParagraph: matchBlockquote,
		tryOpen(ctx) {
			reader ??= stripOpener('blockquote', QUOTE_LINES, priority, true);
			return reader.tryOpen(ctx);
		}
	};
}
